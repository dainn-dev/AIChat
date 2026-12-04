import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Charge } from '../wallet/price-book';
import { WalletService } from '../wallet/wallet.service';
import { UsageSummary } from './dto/usage-summary';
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

/** Daily metrics use today; monthly metrics use the first UTC day of the month. */
export function periodKey(period: UsagePeriod, now: Date = new Date()): string {
  const day = utcDateKey(now);
  return period === 'month' ? `${day.slice(0, 7)}-01` : day;
}

/** Usage history for one metric. Wallet billing has no periodic quota. */
export interface MetricUsage {
  used: number;
  limit: null;
  period: UsagePeriod;
}

/**
 * Pay-as-you-go metering.
 *
 * Reserve is one database transaction: debit the VND wallet, write its ledger,
 * and advance the usage counter. Failed provider work calls release, which
 * refunds the exact same units and rolls the counter back. Row-level wallet
 * updates serialize concurrent requests, so the balance can never go negative.
 */
@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly wallet: WalletService,
  ) {}

  /** Kept for response compatibility: wallet usage has no periodic limit. */
  limitFor(): null {
    return null;
  }

  /** Debits `charge.vnd` and advances its usage counter, atomically. */
  async reserve(
    userId: string,
    _tier: Tier,
    charge: Charge,
    now: Date = new Date(),
  ): Promise<void> {
    const { metric, units } = charge;
    const date = periodKey(METRIC_PERIOD[metric], now);
    await this.dataSource.transaction(async (manager) => {
      await this.wallet.charge(manager, userId, charge);
      await manager.query(
        `INSERT INTO usage_counters (user_id, metric, usage_date, count)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, metric, usage_date)
         DO UPDATE SET count = usage_counters.count + $4, updated_at = now()`,
        [userId, metric, date, units],
      );
    });
  }

  /** Refund a failed reservation. Never masks the provider's original error. */
  async release(
    userId: string,
    charge: Charge,
    now: Date = new Date(),
  ): Promise<void> {
    const { metric, units } = charge;
    const date = periodKey(METRIC_PERIOD[metric], now);
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.wallet.refund(manager, userId, charge);
        await manager.query(
          `UPDATE usage_counters
              SET count = GREATEST(count - $4, 0), updated_at = now()
            WHERE user_id = $1 AND metric = $2 AND usage_date = $3`,
          [userId, metric, date, units],
        );
      });
    } catch (err) {
      this.logger.error(
        `Failed to refund ${metric} wallet reservation for user ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  /** Charges `charge` before `work`; refunds exactly the same charge if it fails. */
  async runWithCharge<T>(
    userId: string,
    tier: Tier,
    charge: Charge,
    work: () => Promise<T>,
    now: Date = new Date(),
  ): Promise<T> {
    await this.reserve(userId, tier, charge, now);
    try {
      return await work();
    } catch (err) {
      await this.release(userId, charge, now);
      throw err;
    }
  }

  /** Internal provider-cost accounting; this does not debit the customer twice. */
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

  async getSpentMicroUsd(
    userId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const date = utcDateKey(now);
    const rows = (await this.dataSource.query(
      `SELECT spent_micro_usd FROM spend_counters
        WHERE user_id = $1 AND usage_date = $2`,
      [userId, date],
    )) as Array<{ spent_micro_usd: string }>;
    return Number(rows[0]?.spent_micro_usd ?? 0);
  }

  async getUsageSummary(
    userId: string,
    _tier: Tier,
    now: Date = new Date(),
  ): Promise<UsageSummary> {
    const day = periodKey('day', now);
    const month = periodKey('month', now);
    const [rows, balanceVnd] = await Promise.all([
      this.dataSource.query(
        `SELECT metric, usage_date::text AS usage_date, count FROM usage_counters
          WHERE user_id = $1 AND usage_date IN ($2, $3)`,
        [userId, day, month],
      ) as Promise<
        Array<{ metric: string; usage_date: string | Date; count: number }>
      >,
      this.wallet.balance(userId),
    ]);

    const dateOf = (value: string | Date | undefined) =>
      value === undefined
        ? undefined
        : typeof value === 'string'
          ? value.slice(0, 10)
          : utcDateKey(value);
    const used = (metric: UsageMetric): number => {
      const key = METRIC_PERIOD[metric] === 'month' ? month : day;
      const row = rows.find(
        (candidate) =>
          candidate.metric === metric &&
          (dateOf(candidate.usage_date) ?? key) === key,
      );
      return Number(row?.count ?? 0);
    };

    const metrics = Object.fromEntries(
      Object.values(UsageMetric).map((metric) => [
        metric,
        {
          used: used(metric),
          limit: null,
          period: METRIC_PERIOD[metric],
        },
      ]),
    ) as Record<UsageMetric, MetricUsage>;

    return {
      replies_used: used(UsageMetric.Reply),
      replies_limit: null,
      screenshots_used: used(UsageMetric.Screenshot),
      screenshots_limit: null,
      wallet: { currency: 'VND', balance_vnd: balanceVnd },
      metrics,
    };
  }
}
