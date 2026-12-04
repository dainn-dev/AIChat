import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TierLimits, UsageConfig } from '../config/configuration';
import { UsageSummary } from './dto/usage-summary';
import { QuotaExceededException } from './exceptions/quota-exceeded.exception';
import { SpendCapExceededException } from './exceptions/spend-cap-exceeded.exception';
import {
  METRIC_PERIOD,
  Tier,
  UsageMetric,
  UsagePeriod,
} from './usage.constants';

/** Returns today's date as a UTC `YYYY-MM-DD` string used to key counters. */
export function utcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * The `usage_date` a counter is kept under: the UTC day, or the 1st of the
 * UTC month for monthly metrics (one row per month, same table).
 */
export function periodKey(period: UsagePeriod, now: Date = new Date()): string {
  const day = utcDateKey(now);
  return period === 'month' ? `${day.slice(0, 7)}-01` : day;
}

const LIMIT_FIELD: Record<
  UsageMetric,
  Exclude<keyof TierLimits, 'dailySpendCapMicroUsd'>
> = {
  [UsageMetric.Reply]: 'repliesPerDay',
  [UsageMetric.Screenshot]: 'screenshotsPerDay',
  [UsageMetric.Assist]: 'assistPerDay',
  [UsageMetric.Copilot]: 'copilotPerDay',
  [UsageMetric.Vision]: 'visionPerDay',
  [UsageMetric.SttSeconds]: 'sttSecondsPerMonth',
  [UsageMetric.TtsChars]: 'ttsCharsPerMonth',
};

/** Used and limit (`null` = unlimited) of one metric in its current period. */
export interface MetricUsage {
  used: number;
  limit: number | null;
  period: UsagePeriod;
}

/**
 * Enforces per-tier daily quotas and the per-user spend cap.
 *
 * ## The concurrency contract (DAI-130 AC, DAI-124 §6)
 *
 * Two requirements pull against each other: limits must be enforced *before*
 * the LLM/OCR call, yet a counter must only advance on *success*. A naive
 * "check, then call, then increment" lets N concurrent requests all pass the
 * check and overshoot the limit. We resolve this with reserve → release:
 *
 *  1. `reserve()` atomically claims a slot via a single
 *     `INSERT ... ON CONFLICT DO UPDATE ... WHERE count < limit`. The row lock
 *     taken by `ON CONFLICT` serializes concurrent claims, so the limit can
 *     never be exceeded — the (limit+1)-th claim updates zero rows and is
 *     rejected. Enforcement happens before the work runs.
 *  2. On success the reservation simply stands (net: incremented on success).
 *  3. On failure `release()` atomically decrements, refunding the slot.
 *
 * `runWithQuota()` wraps that lifecycle so callers (WS-4 reply, WS-5 OCR) get
 * the guarantee for free.
 */
@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  private limitsFor(tier: Tier): TierLimits {
    const usage = this.config.getOrThrow<UsageConfig>('usage');
    // An unknown tier (bad row, old token) gets the most restrictive limits.
    return usage[tier] ?? usage.free;
  }

  /** The tier's limit for `metric`: `null` unlimited, `0` not included. */
  limitFor(tier: Tier, metric: UsageMetric): number | null {
    return this.limitsFor(tier)[LIMIT_FIELD[metric]] ?? null;
  }

  /**
   * Atomically claim `amount` units of `metric` in its current period
   * (day or month), enforcing the tier limit. Throws
   * {@link QuotaExceededException} if they do not fit. Unlimited tiers still
   * advance the count, for reporting.
   */
  async reserve(
    userId: string,
    tier: Tier,
    metric: UsageMetric,
    now: Date = new Date(),
    amount = 1,
  ): Promise<void> {
    const limit = this.limitFor(tier, metric);
    const date = periodKey(METRIC_PERIOD[metric], now);
    const units = Math.max(1, Math.ceil(amount));

    // A non-positive limit means the action is disabled entirely; a single
    // claim bigger than the whole limit can never fit.
    if (limit !== null && (limit <= 0 || units > limit)) {
      throw new QuotaExceededException(metric, limit);
    }

    // Conditional atomic increment. In a fresh period the INSERT seeds the
    // count; otherwise DO UPDATE bumps the existing row, but only while the
    // claim still fits under the limit. A claim that does not fit updates
    // nothing and RETURNING yields no row.
    const guard = limit === null ? '' : 'WHERE usage_counters.count + $4 <= $5';
    const params: unknown[] = [userId, metric, date, units];
    if (limit !== null) params.push(limit);

    const rows: Array<{ count: number }> = await this.dataSource.query(
      `INSERT INTO usage_counters (user_id, metric, usage_date, count)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, metric, usage_date)
       DO UPDATE SET count = usage_counters.count + $4, updated_at = now()
       ${guard}
       RETURNING count`,
      params,
    );

    if (rows.length === 0) {
      // limit is finite here (unlimited path always returns a row).
      throw new QuotaExceededException(metric, limit as number);
    }
  }

  /**
   * Refund a previously reserved unit (call when the downstream LLM/OCR work
   * failed). Floors at zero and never throws on its own — a failed release must
   * not mask the original error.
   */
  async release(
    userId: string,
    metric: UsageMetric,
    now: Date = new Date(),
    amount = 1,
  ): Promise<void> {
    const date = periodKey(METRIC_PERIOD[metric], now);
    const units = Math.max(1, Math.ceil(amount));
    try {
      await this.dataSource.query(
        `UPDATE usage_counters
            SET count = GREATEST(count - $4, 0), updated_at = now()
          WHERE user_id = $1 AND metric = $2 AND usage_date = $3`,
        [userId, metric, date, units],
      );
    } catch (err) {
      this.logger.error(
        `Failed to release ${metric} reservation for user ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  /**
   * Check the spend cap, reserve a slot, run `work`, and keep the reservation
   * only if it succeeds. This is the integration point for the AI pipeline:
   * limits are enforced before `work` runs and the counter nets to
   * "incremented on success". The actual spend is recorded per provider call
   * (`AiRequestLogger` → {@link recordSpend}).
   */
  async runWithQuota<T>(
    userId: string,
    tier: Tier,
    metric: UsageMetric,
    work: () => Promise<T>,
    now: Date = new Date(),
    amount = 1,
  ): Promise<T> {
    await this.assertUnderSpendCap(userId, tier, now);
    await this.reserve(userId, tier, metric, now, amount);
    try {
      return await work();
    } catch (err) {
      await this.release(userId, metric, now, amount);
      throw err;
    }
  }

  /**
   * Reject before doing paid work if the user has already reached their daily
   * spend cap. Best-effort pre-check (exact cost is unknown until the call
   * returns); the hard accounting happens in {@link recordSpend}. No-op when
   * the tier has no cap configured.
   */
  async assertUnderSpendCap(
    userId: string,
    tier: Tier,
    now: Date = new Date(),
  ): Promise<void> {
    const cap = this.limitsFor(tier).dailySpendCapMicroUsd;
    if (cap === null) return;

    const spent = await this.getSpentMicroUsd(userId, now);
    if (spent >= cap) {
      throw new SpendCapExceededException(cap);
    }
  }

  /** Atomically add actual spend (micro-USD) for today. Call on success. */
  async recordSpend(
    userId: string,
    microUsd: number,
    now: Date = new Date(),
  ): Promise<void> {
    if (!Number.isFinite(microUsd) || microUsd <= 0) return;
    const amount = Math.round(microUsd);
    const date = utcDateKey(now);
    await this.dataSource.query(
      `INSERT INTO spend_counters (user_id, usage_date, spent_micro_usd)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, usage_date)
       DO UPDATE SET spent_micro_usd = spend_counters.spent_micro_usd + $3,
                     updated_at = now()`,
      [userId, date, amount],
    );
  }

  /** Current accumulated spend (micro-USD) for the user today. */
  async getSpentMicroUsd(
    userId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const date = utcDateKey(now);
    const rows: Array<{ spent_micro_usd: string }> =
      await this.dataSource.query(
        `SELECT spent_micro_usd FROM spend_counters
          WHERE user_id = $1 AND usage_date = $2`,
        [userId, date],
      );
    return rows.length ? Number(rows[0].spent_micro_usd) : 0;
  }

  /**
   * Build the usage block for `GET /me` / AI responses: today's used counts
   * against each tier limit (`null` limit = unlimited).
   */
  async getUsageSummary(
    userId: string,
    tier: Tier,
    now: Date = new Date(),
  ): Promise<UsageSummary> {
    const day = periodKey('day', now);
    const month = periodKey('month', now);
    const rows: Array<{
      metric: string;
      usage_date: string | Date;
      count: number;
    }> = await this.dataSource.query(
      // As text: pg would parse a `date` as local midnight, which is the
      // previous UTC day on servers east of UTC.
      `SELECT metric, usage_date::text AS usage_date, count FROM usage_counters
          WHERE user_id = $1 AND usage_date IN ($2, $3)`,
      [userId, day, month],
    );

    // pg returns `date` as a string (or Date with custom parsers); tolerate both.
    const dateOf = (v: string | Date | undefined) =>
      v === undefined
        ? undefined
        : typeof v === 'string'
          ? v.slice(0, 10)
          : utcDateKey(v);
    const used = (metric: UsageMetric): number => {
      const key = METRIC_PERIOD[metric] === 'month' ? month : day;
      const row = rows.find(
        (r) => r.metric === metric && (dateOf(r.usage_date) ?? key) === key,
      );
      return Number(row?.count ?? 0);
    };

    const limits = this.limitsFor(tier);
    const metrics = Object.fromEntries(
      Object.values(UsageMetric).map((m) => [
        m,
        {
          used: used(m),
          limit: this.limitFor(tier, m),
          period: METRIC_PERIOD[m],
        },
      ]),
    ) as Record<UsageMetric, MetricUsage>;
    return {
      replies_used: used(UsageMetric.Reply),
      replies_limit: limits.repliesPerDay,
      screenshots_used: used(UsageMetric.Screenshot),
      screenshots_limit: limits.screenshotsPerDay,
      metrics,
    };
  }
}
