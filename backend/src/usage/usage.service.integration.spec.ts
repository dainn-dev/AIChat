import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { WalletConfig } from '../config/configuration';
import { buildDataSourceOptions } from '../database/data-source-options';
import { InsufficientBalanceException } from '../wallet/exceptions/insufficient-balance.exception';
import {
  PRICE_BOOK_VERSION,
  requestCharge,
  Sku,
  speechCharge,
} from '../wallet/price-book';
import { WalletService } from '../wallet/wallet.service';
import { Tier, UsageMetric } from './usage.constants';
import { UsageService } from './usage.service';

/**
 * Proves the wallet's non-overspend guarantee in PostgreSQL, where the atomic
 * conditional UPDATE and transaction semantics actually live.
 *
 *   USAGE_DB_TEST=1 npm test -- usage.service.integration
 */
const RUN = process.env.USAGE_DB_TEST === '1';
const describeDb = RUN ? describe : describe.skip;

const WALLET_CONFIG: WalletConfig = {
  chargingEnabled: true,
  minTopupVnd: 10_000,
  maxTopupVnd: 10_000_000,
  topupStepVnd: 1_000,
};

/** A 50 VND reply-suggestion charge (no conversation characters). */
const reply = requestCharge(UsageMetric.Reply, Sku.ReplySuggest, 0);

describeDb('UsageService wallet concurrency (real Postgres)', () => {
  let dataSource: DataSource;
  let service: UsageService;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...buildDataSourceOptions({
        url: process.env.DATABASE_URL,
        host: process.env.DATABASE_HOST ?? 'localhost',
        port: Number(process.env.DATABASE_PORT ?? 5432),
        user: process.env.DATABASE_USER ?? 'aichat',
        password: process.env.DATABASE_PASSWORD ?? 'aichat',
        name: process.env.DATABASE_NAME ?? 'aichat',
        ssl: false,
      }),
    });
    await dataSource.initialize();
    await dataSource.runMigrations();
    const config = {
      getOrThrow: (namespace: string) => {
        if (namespace !== 'wallet') throw new Error(`unexpected ${namespace}`);
        return WALLET_CONFIG;
      },
    } as unknown as ConfigService;
    service = new UsageService(
      dataSource,
      new WalletService(dataSource, config),
    );
  }, 30_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  async function fundedUser(balanceVnd: number): Promise<string> {
    const id = randomUUID();
    await dataSource.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [
      id,
      `${id}@wallet.test`,
    ]);
    await dataSource.query(
      `INSERT INTO wallets (user_id, balance_vnd) VALUES ($1, $2)`,
      [id, balanceVnd],
    );
    return id;
  }

  async function balance(userId: string): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT balance_vnd::text FROM wallets WHERE user_id = $1`,
      [userId],
    )) as Array<{ balance_vnd: string }>;
    return Number(rows[0].balance_vnd);
  }

  async function count(userId: string, metric: UsageMetric): Promise<number> {
    const rows = (await dataSource.query(
      `SELECT COALESCE(SUM(count), 0)::text AS count
         FROM usage_counters WHERE user_id = $1 AND metric = $2`,
      [userId, metric],
    )) as Array<{ count: string }>;
    return Number(rows[0].count);
  }

  it('never overspends or makes balance negative under concurrent debits', async () => {
    const userId = await fundedUser(1_000); // exactly 20 replies at 50 VND
    const now = new Date('2026-06-14T10:00:00Z');
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, () =>
        service.reserve(userId, Tier.Free, reply, now),
      ),
    );

    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result) =>
        result.status === 'rejected' &&
        result.reason instanceof InsufficientBalanceException,
    );
    expect(succeeded).toHaveLength(20);
    expect(rejected).toHaveLength(40);
    expect(await balance(userId)).toBe(0);
    expect(await count(userId, UsageMetric.Reply)).toBe(20);

    const ledger = (await dataSource.query(
      `SELECT COUNT(*)::text AS count, COALESCE(SUM(delta_vnd), 0)::text AS total,
              MIN(sku) AS sku, MIN(price_version) AS price_version
         FROM wallet_ledger WHERE user_id = $1 AND reason = 'charge'`,
      [userId],
    )) as Array<{
      count: string;
      total: string;
      sku: string;
      price_version: string;
    }>;
    expect(Number(ledger[0].count)).toBe(20);
    expect(Number(ledger[0].total)).toBe(-1_000);
    expect(ledger[0].sku).toBe(Sku.ReplySuggest);
    expect(ledger[0].price_version).toBe(PRICE_BOOK_VERSION);
  }, 30_000);

  it('refunds failed provider work in the same units it reserved', async () => {
    const userId = await fundedUser(100);
    const now = new Date('2026-06-14T10:00:00Z');
    const failure = new Error('provider failed');

    await expect(
      service.runWithCharge(
        userId,
        Tier.Free,
        speechCharge(15),
        async () => {
          throw failure;
        },
        now,
      ),
    ).rejects.toBe(failure);

    expect(await balance(userId)).toBe(100);
    expect(await count(userId, UsageMetric.SttSeconds)).toBe(0);
    const reasons = (await dataSource.query(
      `SELECT reason, delta_vnd::text FROM wallet_ledger
        WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    )) as Array<{ reason: string; delta_vnd: string }>;
    expect(reasons).toEqual([
      { reason: 'charge', delta_vnd: '-45' },
      { reason: 'refund', delta_vnd: '45' },
    ]);
  });
});
