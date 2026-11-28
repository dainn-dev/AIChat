import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { UsageMetric } from './usage.constants';

export type CreditGrantReason = 'purchase' | 'admin';

/**
 * Prepaid AI credits (docs/credits-api.md). 1 credit = 1 metered call past the
 * free daily quota. Every change is one atomic statement that also writes the
 * ledger, and `credit_balances.balance >= 0` is a database constraint, so
 * concurrent calls can never spend more than the balance.
 */
@Injectable()
export class CreditsService {
  private readonly logger = new Logger(CreditsService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async balance(userId: string): Promise<number> {
    const rows: Array<{ balance: number }> = await this.dataSource.query(
      `SELECT balance FROM credit_balances WHERE user_id = $1`,
      [userId],
    );
    return rows.length ? Number(rows[0].balance) : 0;
  }

  /** Takes one credit for `metric`; false when the balance is 0. */
  async consume(userId: string, metric: UsageMetric): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `WITH spent AS (
         UPDATE credit_balances
            SET balance = balance - 1, updated_at = now()
          WHERE user_id = $1 AND balance > 0
          RETURNING user_id
       )
       INSERT INTO credit_ledger (user_id, delta, reason, metric)
       SELECT user_id, -1, 'consume', $2 FROM spent
       RETURNING id`,
      [userId, metric],
    );
    return rows.length > 0;
  }

  /**
   * Gives back a credit taken by {@link consume} when the work failed. Never
   * throws: a failed refund must not mask the original error.
   */
  async refund(userId: string, metric: UsageMetric): Promise<void> {
    try {
      await this.add(this.dataSource.manager, userId, 1, 'refund', { metric });
    } catch (err) {
      this.logger.error(
        `Failed to refund a ${metric} credit for user ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  /** Adds `credits` inside the caller's transaction (payments, admin script). */
  grant(
    manager: EntityManager,
    userId: string,
    credits: number,
    reason: CreditGrantReason,
    ref: { orderId?: string; note?: string } = {},
  ): Promise<void> {
    return this.add(manager, userId, credits, reason, ref);
  }

  private async add(
    manager: EntityManager,
    userId: string,
    credits: number,
    reason: CreditGrantReason | 'refund',
    ref: { orderId?: string; note?: string; metric?: string },
  ): Promise<void> {
    if (!Number.isSafeInteger(credits) || credits <= 0) {
      throw new Error(`Invalid credit amount ${credits}`);
    }
    await manager.query(
      `WITH added AS (
         INSERT INTO credit_balances (user_id, balance)
         VALUES ($1, $2)
         ON CONFLICT (user_id)
         DO UPDATE SET balance = credit_balances.balance + EXCLUDED.balance,
                       updated_at = now()
         RETURNING user_id
       )
       INSERT INTO credit_ledger (user_id, delta, reason, metric, order_id, note)
       SELECT user_id, $2, $3, $4, $5, $6 FROM added`,
      [
        userId,
        credits,
        reason,
        ref.metric ?? null,
        ref.orderId ?? null,
        ref.note ?? null,
      ],
    );
  }
}
