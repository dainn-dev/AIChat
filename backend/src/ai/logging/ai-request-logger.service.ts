import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import * as Sentry from '@sentry/node';
import { Repository } from 'typeorm';
import { LlmConfig } from '../../config/configuration';
import { UsageService } from '../../usage/usage.service';
import { PosthogService } from '../../observability/posthog.service';
import { UsageContext } from '../../usage/usage-context';
import { AiRequest } from '../entities/ai-request.entity';
import { AiRequestType, AiSource } from '../enums/source.enum';

/** One content-free audit entry for a single provider call. */
export interface AiRequestRecord {
  userId?: string;
  conversationId?: string;
  type: AiRequestType;
  source: AiSource;
  provider: string;
  model: string;
  /** Omit when input tokens were not measured (including status-only records). */
  tokensIn?: number;
  tokensOut: number;
  latencyMs: number;
  status: 'ok' | 'error' | 'degraded';
  errorCode?: string;
}

/** Logs provider metadata and cost; never receives request or response content. */
@Injectable()
export class AiRequestLogger {
  private readonly logger = new Logger(AiRequestLogger.name);
  private readonly prices: LlmConfig['prices'];
  private usage?: UsageService | null;

  constructor(
    private readonly posthog: PosthogService,
    @Optional() config?: ConfigService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional()
    @InjectRepository(AiRequest)
    private readonly requests?: Repository<AiRequest>,
    @Optional() private readonly usageContext?: UsageContext,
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

  /** LLM_PRICES uses USD per million tokens, numerically micro-USD per token. */
  costMicroUsd(
    record: Pick<AiRequestRecord, 'model' | 'tokensIn' | 'tokensOut'>,
  ): number {
    const [inPrice, outPrice] = this.prices[record.model] ??
      this.prices.default ?? [0, 0];
    return (record.tokensIn ?? 0) * inPrice + record.tokensOut * outPrice;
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

    const usageForEvent = record.userId ? this.spendRecorder() : null;
    let cost = this.costMicroUsd(record);
    if (usageForEvent) {
      try {
        cost = await usageForEvent.providerCostMicroUsd(
          record.provider,
          record.model,
          record.tokensIn ?? 0,
          record.tokensOut,
          this.usageContext?.current()?.priceVersion,
        );
      } catch (err) {
        this.logger.error(
          `Failed to load provider price for ${record.model}`,
          err instanceof Error ? err.stack : String(err),
        );
      }
    }
    await this.persist(record, cost);

    // Provider accounting is separate from the one customer wallet charge.
    if (usageForEvent) {
      await usageForEvent
        .recordProviderUsage({
          tokensIn: record.tokensIn ?? null,
          tokensOut: record.tokensOut,
          costMicroUsd: cost,
          provider: record.provider,
          model: record.model,
          errorCode: record.errorCode,
        })
        .catch((err: unknown) =>
          this.logger.error(
            `Failed to add provider usage for ${record.userId}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }

    const usage = cost > 0 && record.userId ? usageForEvent : null;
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

  /** Metadata only. Anonymous calls have no user FK and are not persisted. */
  private async persist(
    record: AiRequestRecord,
    costMicroUsd: number,
  ): Promise<void> {
    if (!this.requests || !record.userId) return;
    try {
      await this.requests.insert({
        userId: record.userId,
        usageEventId: this.usageContext?.current()?.usageEventId ?? null,
        conversationId: record.conversationId ?? null,
        type: record.type,
        source: record.source,
        provider: record.provider,
        model: record.model,
        tokensIn: record.tokensIn ?? 0,
        tokensOut: record.tokensOut,
        latencyMs: record.latencyMs,
        status: record.status,
        errorCode: record.errorCode ?? null,
        costMicroUsd: String(Math.round(costMicroUsd)),
      });
    } catch (err) {
      // Audit persistence is best-effort and must never fail provider work.
      this.logger.error(
        `Failed to persist ai_request for ${record.userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
