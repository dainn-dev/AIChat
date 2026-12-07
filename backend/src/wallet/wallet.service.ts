import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { WalletConfig } from '../config/configuration';
import { UsageMetric } from '../usage/usage.constants';
import { InsufficientBalanceException } from './exceptions/insufficient-balance.exception';
import {
  Charge,
  PRICE_BOOK,
  PRICE_BOOK_VERSION,
  PriceRule,
  Sku,
} from './price-book';

export type WalletPriceView = PriceRule;

export interface WalletLedgerView {
  id: string;
  delta_vnd: number;
  balance_after_vnd: number;
  reason: 'topup' | 'charge' | 'refund' | 'admin' | 'migration';
  /** What was billed (price-book SKU); null for top-ups and older rows. */
  sku: Sku | null;
  metric: UsageMetric | null;
  units: number | null;
  order_code: number | null;
  note: string | null;
  created_at: string;
}

/** Atomic VND wallet operations shared by usage metering and PayOS billing. */
@Injectable()
export class WalletService {
  private readonly cfg: WalletConfig;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.cfg = config.getOrThrow<WalletConfig>('wallet');
  }

  get chargingEnabled(): boolean {
    return this.cfg.chargingEnabled;
  }

  get minTopupVnd(): number {
    return this.cfg.minTopupVnd;
  }

  get maxTopupVnd(): number {
    return this.cfg.maxTopupVnd;
  }

  get topupStepVnd(): number {
    return this.cfg.topupStepVnd;
  }

  get priceBookVersion(): string {
    return PRICE_BOOK_VERSION;
  }

  prices(): WalletPriceView[] {
    return PRICE_BOOK.map((rule) => ({ ...rule }));
  }

  async balance(userId: string): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT balance_vnd::text AS balance_vnd FROM wallets WHERE user_id = $1`,
      [userId],
    )) as Array<{ balance_vnd: string }>;
    return Number(rows[0]?.balance_vnd ?? 0);
  }

  async history(userId: string, limit = 50): Promise<WalletLedgerView[]> {
    const rows = (await this.dataSource.query(
      `SELECT l.id, l.delta_vnd::text, l.balance_after_vnd::text, l.reason,
              l.sku, l.metric, l.units, o.order_code::text, l.note, l.created_at
         FROM wallet_ledger l
         LEFT JOIN wallet_topup_orders o ON o.id = l.order_id
        WHERE l.user_id = $1
        ORDER BY l.created_at DESC
        LIMIT $2`,
      [userId, limit],
    )) as Array<{
      id: string;
      delta_vnd: string;
      balance_after_vnd: string;
      reason: WalletLedgerView['reason'];
      sku: Sku | null;
      metric: UsageMetric | null;
      units: number | null;
      order_code: string | null;
      note: string | null;
      created_at: Date;
    }>;
    return rows.map((row) => ({
      ...row,
      delta_vnd: Number(row.delta_vnd),
      balance_after_vnd: Number(row.balance_after_vnd),
      order_code: row.order_code === null ? null : Number(row.order_code),
      created_at: row.created_at.toISOString(),
    }));
  }

  async availableBalance(userId: string): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT (balance_vnd - held_vnd)::text AS available_vnd
         FROM wallets WHERE user_id = $1`,
      [userId],
    )) as Array<{ available_vnd: string }>;
    return Number(rows[0]?.available_vnd ?? 0);
  }

  /** Atomically reserve wallet funds without creating a ledger row. */
  async hold(
    manager: EntityManager,
    userId: string,
    amountVnd: number,
    charge: Pick<Charge, 'metric' | 'units'>,
  ): Promise<number> {
    if (!this.cfg.chargingEnabled) return amountVnd;
    await manager.query(
      `INSERT INTO wallets (user_id, balance_vnd, held_vnd)
       VALUES ($1, 0, 0) ON CONFLICT DO NOTHING`,
      [userId],
    );
    const result = await manager.query(
      `UPDATE wallets
          SET held_vnd = held_vnd + $2, updated_at = now()
        WHERE user_id = $1 AND balance_vnd - held_vnd >= $2
        RETURNING (balance_vnd - held_vnd)::text AS available_vnd`,
      [userId, amountVnd],
    );
    const rows = (Array.isArray(result?.[0]) ? result[0] : result) as Array<{
      available_vnd: string;
    }>;
    if (!rows.length) {
      const balanceResult = await manager.query(
        `SELECT (balance_vnd - held_vnd)::text AS available_vnd
           FROM wallets WHERE user_id = $1`,
        [userId],
      );
      const balanceRows = (
        Array.isArray(balanceResult?.[0]) ? balanceResult[0] : balanceResult
      ) as Array<{ available_vnd: string }>;
      throw new InsufficientBalanceException({
        metric: charge.metric,
        units: charge.units,
        requiredVnd: amountVnd,
        balanceVnd: Number(balanceRows[0]?.available_vnd ?? 0),
      });
    }
    return Number(rows[0].available_vnd);
  }

  /** Release a hold without debiting balance or writing a ledger row. */
  async releaseHold(
    manager: EntityManager,
    userId: string,
    amountVnd: number,
  ): Promise<void> {
    if (!this.cfg.chargingEnabled) return;
    const result = await manager.query(
      `UPDATE wallets
          SET held_vnd = held_vnd - $2, updated_at = now()
        WHERE user_id = $1 AND held_vnd >= $2
        RETURNING held_vnd::text AS held_vnd`,
      [userId, amountVnd],
    );
    const rows = (Array.isArray(result?.[0]) ? result[0] : result) as unknown[];
    if (!rows.length)
      throw new Error(`Wallet hold missing for release (${userId})`);
  }

  /** Settle one held usage event into one final charge ledger row. */
  async settleHold(
    manager: EntityManager,
    userId: string,
    heldVnd: number,
    chargedVnd: number,
    charge: Pick<Charge, 'sku' | 'metric' | 'units' | 'vnd'>,
    usageEventId: string,
    priceVersion = PRICE_BOOK_VERSION,
  ): Promise<number> {
    if (chargedVnd < 0 || chargedVnd > heldVnd) {
      throw new Error('Settled charge must be between zero and held amount');
    }
    if (!this.cfg.chargingEnabled) return chargedVnd;
    const result = await manager.query(
      `UPDATE wallets
          SET balance_vnd = balance_vnd - $3,
              held_vnd = held_vnd - $2,
              updated_at = now()
        WHERE user_id = $1 AND held_vnd >= $2 AND balance_vnd >= $3
        RETURNING balance_vnd::text AS balance_vnd`,
      [userId, heldVnd, chargedVnd],
    );
    const rows = (Array.isArray(result?.[0]) ? result[0] : result) as Array<{
      balance_vnd: string;
    }>;
    if (!rows.length)
      throw new Error(`Wallet hold missing for settlement (${userId})`);
    if (chargedVnd > 0) {
      await manager.query(
        `INSERT INTO wallet_ledger
           (user_id, delta_vnd, balance_after_vnd, reason, sku, metric,
            units, price_version, usage_event_id)
         VALUES ($1, $2, $3, 'charge', $4, $5, $6, $7, $8)`,
        [
          userId,
          -chargedVnd,
          rows[0].balance_vnd,
          charge.sku,
          charge.metric,
          charge.units,
          priceVersion,
          usageEventId,
        ],
      );
    }
    return chargedVnd;
  }

  /** Debit before provider work. Caller owns the surrounding transaction. */
  async charge(
    manager: EntityManager,
    userId: string,
    charge: Charge,
  ): Promise<number> {
    if (!this.cfg.chargingEnabled) return 0;
    const { metric, units, vnd } = charge;
    await manager.query(
      `INSERT INTO wallets (user_id, balance_vnd) VALUES ($1, 0) ON CONFLICT DO NOTHING`,
      [userId],
    );
    const result = await manager.query(
      `UPDATE wallets
          SET balance_vnd = balance_vnd - $2, updated_at = now()
        WHERE user_id = $1 AND balance_vnd >= $2
        RETURNING balance_vnd::text AS balance_vnd`,
      [userId, vnd],
    );
    // TypeORM's Postgres QueryRunner returns UPDATE raw results as [rows, rowCount],
    // while test doubles and other query contexts may return rows directly.
    const rows = (Array.isArray(result?.[0]) ? result[0] : result) as Array<{
      balance_vnd: string;
    }>;
    if (!rows.length) {
      const balanceResult = await manager.query(
        `SELECT balance_vnd::text AS balance_vnd FROM wallets WHERE user_id = $1`,
        [userId],
      );
      const balanceRows = (
        Array.isArray(balanceResult?.[0]) ? balanceResult[0] : balanceResult
      ) as Array<{ balance_vnd: string }>;
      throw new InsufficientBalanceException({
        metric,
        units,
        requiredVnd: vnd,
        balanceVnd: Number(balanceRows[0]?.balance_vnd ?? 0),
      });
    }
    await manager.query(
      `INSERT INTO wallet_ledger
         (user_id, delta_vnd, balance_after_vnd, reason, sku, metric, units, price_version)
       VALUES ($1, $2, $3, 'charge', $4, $5, $6, $7)`,
      [
        userId,
        -vnd,
        rows[0].balance_vnd,
        charge.sku,
        metric,
        units,
        PRICE_BOOK_VERSION,
      ],
    );
    return vnd;
  }

  /** Credit a failed reservation. Caller owns the surrounding transaction. */
  async refund(
    manager: EntityManager,
    userId: string,
    charge: Charge,
  ): Promise<number> {
    if (!this.cfg.chargingEnabled) return 0;
    const { metric, units, vnd } = charge;
    const result = await manager.query(
      `UPDATE wallets
          SET balance_vnd = balance_vnd + $2, updated_at = now()
        WHERE user_id = $1
        RETURNING balance_vnd::text AS balance_vnd`,
      [userId, vnd],
    );
    const rows = (Array.isArray(result?.[0]) ? result[0] : result) as Array<{
      balance_vnd: string;
    }>;
    const row = rows[0];
    if (!row) throw new Error(`Wallet missing for refund (${userId})`);
    await manager.query(
      `INSERT INTO wallet_ledger
         (user_id, delta_vnd, balance_after_vnd, reason, sku, metric, units, price_version)
       VALUES ($1, $2, $3, 'refund', $4, $5, $6, $7)`,
      [
        userId,
        vnd,
        row.balance_vnd,
        charge.sku,
        metric,
        units,
        PRICE_BOOK_VERSION,
      ],
    );
    return vnd;
  }

  /** Apply one confirmed PayOS top-up. Caller locks the order and owns the transaction. */
  async creditTopup(
    manager: EntityManager,
    userId: string,
    amountVnd: number,
    orderId: string,
  ): Promise<number> {
    const [row] = (await manager.query(
      `INSERT INTO wallets (user_id, balance_vnd)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE
         SET balance_vnd = wallets.balance_vnd + EXCLUDED.balance_vnd,
             updated_at = now()
       RETURNING balance_vnd::text AS balance_vnd`,
      [userId, amountVnd],
    )) as Array<{ balance_vnd: string }>;
    await manager.query(
      `INSERT INTO wallet_ledger
         (user_id, delta_vnd, balance_after_vnd, reason, order_id)
       VALUES ($1, $2, $3, 'topup', $4)`,
      [userId, amountVnd, row.balance_vnd, orderId],
    );
    return Number(row.balance_vnd);
  }
}
