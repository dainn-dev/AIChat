import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import * as Sentry from '@sentry/node';
import { DataSource } from 'typeorm';
import { LlmConfig } from '../../config/configuration';
import { PosthogService } from '../../observability/posthog.service';
import { UsageService } from '../../usage/usage.service';
import { AiRequestType, AiSource } from '../enums/source.enum';
import { costMicroUsd, LlmPricing } from './llm-pricing';

/**
 * One audited pipeline call. Field names mirror the `ai_requests` table columns
 * (DAI-124 §2 / WS-2).
 */
export interface AiRequestRecord {
  userId?: string;
  conversationId?: string;
  type: AiRequestType;
  source: AiSource;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  status: 'ok' | 'error' | 'degraded';
  errorCode?: string;
}

/**
 * Records every pipeline call — provider, latency, token counts, estimated
 * cost, status (DAI-124 §1.2 FR-P7; WS-4 AC "logs provider/latency/tokens to
 * ai_requests and to Sentry/PostHog").
 *
 * Writes the app log, a PostHog event, a Sentry breadcrumb, one `ai_requests`
 * row (metadata only, never message content), and adds the cost to the user's
 * `spend_counters` for today, which `UsageService.assertUnderSpendCap` checks
 * before the next call (DAI-124 §5.10).
 *
 * Bookkeeping is best-effort: a DB failure is logged and swallowed so it can
 * never fail or replace the result of the AI call itself. With no database
 * wired (the DB-less e2e module) the row is skipped.
 */
@Injectable()
export class AiRequestLogger {
  private readonly logger = new Logger(AiRequestLogger.name);
  private readonly pricing: LlmPricing;

  constructor(
    private readonly posthog: PosthogService,
    private readonly usage: UsageService,
    config: ConfigService,
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {
    this.pricing = config.getOrThrow<LlmConfig>('llm').pricing;
  }

  async record(record: AiRequestRecord): Promise<void> {
    const cost = costMicroUsd(
      this.pricing,
      record.provider,
      record.model,
      record.tokensIn,
      record.tokensOut,
    );

    this.logger.log(
      `ai_request type=${record.type} source=${record.source} ` +
        `provider=${record.provider} model=${record.model} ` +
        `tokens_in=${record.tokensIn} tokens_out=${record.tokensOut} ` +
        `cost_micro_usd=${cost} ` +
        `latency_ms=${record.latencyMs} status=${record.status}` +
        (record.errorCode ? ` error=${record.errorCode}` : ''),
    );

    this.posthog.capture(record.userId ?? 'anonymous', 'ai_request', {
      type: record.type,
      source: record.source,
      provider: record.provider,
      model: record.model,
      tokens_in: record.tokensIn,
      tokens_out: record.tokensOut,
      cost_micro_usd: cost,
      latency_ms: record.latencyMs,
      status: record.status,
      ...(record.errorCode ? { error_code: record.errorCode } : {}),
    });

    Sentry.addBreadcrumb({
      category: 'ai',
      type: 'default',
      level: record.status === 'error' ? 'error' : 'info',
      message: `ai_request:${record.type}`,
      data: { ...record, costMicroUsd: cost },
    });

    // `ai_requests.user_id` is NOT NULL and spend is per user: an anonymous
    // call (none today; every route is authenticated) is logged above only.
    if (!record.userId) return;
    await Promise.all([
      this.persist(record, cost),
      this.addSpend(record.userId, cost),
    ]);
  }

  private async persist(record: AiRequestRecord, cost: number): Promise<void> {
    if (!this.dataSource) return;
    try {
      // The conversation is resolved by sub-select so a conversation erased
      // mid-call stores NULL instead of failing the row on the FK.
      await this.dataSource.query(
        `INSERT INTO ai_requests
           (user_id, conversation_id, type, source, provider, model,
            tokens_in, tokens_out, latency_ms, status, error_code, cost_micro_usd)
         VALUES ($1, (SELECT id FROM conversations WHERE id = $2), $3, $4, $5,
                 $6, $7, $8, $9, $10, $11, $12)`,
        [
          record.userId,
          record.conversationId ?? null,
          record.type,
          record.source,
          record.provider,
          record.model,
          record.tokensIn,
          record.tokensOut,
          record.latencyMs,
          record.status,
          record.errorCode ?? null,
          cost,
        ],
      );
    } catch (err) {
      this.logger.error(
        `Failed to persist ai_request (type=${record.type})`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async addSpend(userId: string, cost: number): Promise<void> {
    if (cost <= 0) return;
    try {
      await this.usage.recordSpend(userId, cost);
    } catch (err) {
      this.logger.error(
        `Failed to record spend for user ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
