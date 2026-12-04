import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/node';
import { LlmConfig } from '../../config/configuration';
import { UsageService } from '../../usage/usage.service';
import { PosthogService } from '../../observability/posthog.service';
import { AiRequestType, AiSource } from '../enums/source.enum';

/**
 * One audited pipeline call. Field names mirror the `ai_requests` table columns
 * (DAI-124 §2 / WS-2) so DB persistence drops in without reshaping callers.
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
 * Records every pipeline call to the observability stack — provider, latency,
 * token counts, status (DAI-124 §1.2 FR-P7; WS-4 AC "logs provider/latency/
 * tokens to ai_requests and to Sentry/PostHog").
 *
 * Today it writes to the app log, PostHog (product analytics), and a Sentry
 * breadcrumb. Durable persistence to the `ai_requests` table is intentionally
 * a one-line addition once WS-2 ships that entity — the record shape already
 * matches the columns. See the `persist` seam below.
 */
@Injectable()
export class AiRequestLogger {
  private readonly logger = new Logger(AiRequestLogger.name);

  private readonly prices: LlmConfig['prices'];
  private usage?: UsageService | null;

  /**
   * `UsageService` is looked up at run time, not injected: importing
   * `UsageModule` here would make every `AiModule` host (and the DB-less
   * `ai.e2e-spec`) need a database. Without it, spend is not recorded.
   */
  constructor(
    private readonly posthog: PosthogService,
    @Optional() config?: ConfigService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    this.prices = config?.get<LlmConfig>('llm')?.prices ?? {};
  }

  private spendRecorder(): UsageService | null {
    if (this.usage === undefined) {
      try {
        this.usage =
          this.moduleRef?.get(UsageService, { strict: false }) ?? null;
      } catch {
        this.usage = null;
      }
    }
    return this.usage;
  }

  /**
   * Cost of a call in micro-USD from `LLM_PRICES` (USD per million tokens,
   * which is exactly micro-USD per token). 0 when the model has no price.
   */
  costMicroUsd(
    record: Pick<AiRequestRecord, 'model' | 'tokensIn' | 'tokensOut'>,
  ): number {
    const [inPrice, outPrice] = this.prices[record.model] ??
      this.prices.default ?? [0, 0];
    return record.tokensIn * inPrice + record.tokensOut * outPrice;
  }

  async record(record: AiRequestRecord): Promise<void> {
    this.logger.log(
      `ai_request type=${record.type} source=${record.source} ` +
        `provider=${record.provider} model=${record.model} ` +
        `tokens_in=${record.tokensIn} tokens_out=${record.tokensOut} ` +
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
      latency_ms: record.latencyMs,
      status: record.status,
      ...(record.errorCode ? { error_code: record.errorCode } : {}),
    });

    Sentry.addBreadcrumb({
      category: 'ai',
      type: 'default',
      level: record.status === 'error' ? 'error' : 'info',
      message: `ai_request:${record.type}`,
      data: { ...record },
    });

    await this.persist(record);

    // Internal provider-cost accounting only; the customer is charged by the
    // wallet at reservation time (`UsageService.runWithCharge`).
    const cost = this.costMicroUsd(record);
    const usage = cost > 0 && record.userId ? this.spendRecorder() : null;
    if (usage && record.userId) {
      await usage
        .recordSpend(record.userId, cost)
        .catch((err: unknown) =>
          this.logger.error(
            `Failed to record spend for ${record.userId}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }
  }

  /**
   * Seam for durable `ai_requests` rows. No-op until WS-2 lands the entity;
   * then inject the repository here and insert `record`.
   */
  private async persist(record: AiRequestRecord): Promise<void> {
    // TODO(WS-2): insert into `ai_requests` once the entity exists.
    void record;
  }
}
