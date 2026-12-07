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
import { UsageHoldSweeper } from './usage-hold-sweeper';
import { UsageContext } from './usage-context';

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
  let wallet: WalletService;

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
    wallet = new WalletService(dataSource, config);
    service = new UsageService(dataSource, wallet, new UsageContext());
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

  async function walletState(
    userId: string,
  ): Promise<{ balance: number; held: number }> {
    const rows = (await dataSource.query(
      `SELECT balance_vnd::text, held_vnd::text FROM wallets WHERE user_id = $1`,
      [userId],
    )) as Array<{ balance_vnd: string; held_vnd: string }>;
    return {
      balance: Number(rows[0].balance_vnd),
      held: Number(rows[0].held_vnd),
    };
  }

  it('meters concurrent requests atomically and settles one ledger entry per event', async () => {
    const priceRows = (await dataSource.query(
      `SELECT base_fee_vnd, min_fee_vnd FROM price_book
        WHERE sku = $1 AND version = $2`,
      [Sku.ReplySuggest, PRICE_BOOK_VERSION],
    )) as Array<{ base_fee_vnd: string; min_fee_vnd: string }>;
    const meteredCharge = Math.max(
      Number(priceRows[0].base_fee_vnd),
      Number(priceRows[0].min_fee_vnd),
    );
    const initialBalance = meteredCharge * 20;
    const userId = await fundedUser(initialBalance);
    const request = () =>
      service.meter({
        userId,
        tier: Tier.Free,
        charge: reply,
        estimate: { charsIn: 0, maxOutputTokens: 0 },
        surface: 'test',
        work: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return 'ok';
        },
      });
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, request),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(20);
    expect(
      results.filter(
        (result) =>
          result.status === 'rejected' &&
          result.reason instanceof InsufficientBalanceException,
      ),
    ).toHaveLength(40);
    const state = await walletState(userId);
    expect(state.held).toBe(0);
    const events = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count, SUM(charged_vnd)::integer AS charged
         FROM usage_events WHERE user_id = $1 AND status = 'settled'`,
      [userId],
    )) as Array<{ count: number; charged: number }>;
    expect(events[0].count).toBe(20);
    expect(state.balance).toBe(initialBalance - Number(events[0].charged));
    const ledger = await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM wallet_ledger
        WHERE user_id = $1 AND reason = 'charge' AND usage_event_id IS NOT NULL`,
      [userId],
    );
    expect(Number(ledger[0].count)).toBe(20);
  }, 30_000);

  it.each([
    { name: 'one measured call', counts: [250], measured: 250, debit: 38 },
    {
      name: 'multiple calls',
      counts: [100, 150, null],
      measured: 250,
      debit: 38,
    },
    { name: 'no provider calls', counts: [], measured: 0, debit: 41 },
    { name: 'missing counts', counts: [null, null], measured: 0, debit: 41 },
    { name: 'reported zero', counts: [0, null], measured: 0, debit: 20 },
    { name: 'usage above the hold', counts: [500], measured: 500, debit: 41 },
  ])(
    'settles measured input tokens for $name',
    async ({ counts, measured, debit }) => {
      const openingBalance = 1_000;
      const userId = await fundedUser(openingBalance);
      // Seeded translate price: 20 VND + 70 VND per 1,000 input tokens.
      // 900 chars reserve 300 input tokens (41 VND), independent of measurement.
      await service.meter({
        userId,
        tier: Tier.Free,
        charge: {
          sku: Sku.TranslateMessage,
          metric: UsageMetric.Assist,
          units: 1,
        },
        estimate: { charsIn: 900, maxOutputTokens: 100 },
        surface: 'test',
        work: async () => {
          expect(await walletState(userId)).toEqual({
            balance: openingBalance,
            held: 41,
          });
          for (const tokensIn of counts) {
            await service.recordProviderUsage({
              tokensIn,
              tokensOut: 5,
              costMicroUsd: 0,
              provider: 'test',
              model: 'test',
            });
          }
        },
      });
      expect(await walletState(userId)).toEqual({
        balance: openingBalance - debit,
        held: 0,
      });
      const events: unknown = await dataSource.query(
        `SELECT id, status, input_tokens::integer, input_tokens_measured,
              output_tokens::integer, charged_vnd
         FROM usage_events WHERE user_id = $1`,
        [userId],
      );
      expect(events).toEqual([
        {
          id: expect.any(String),
          status: 'settled',
          input_tokens: measured,
          input_tokens_measured: counts.some((count) => count !== null),
          output_tokens: 5 * counts.length,
          charged_vnd: debit,
        },
      ]);
      const ledger: unknown = await dataSource.query(
        `SELECT delta_vnd::integer, balance_after_vnd::integer, reason,
              usage_event_id
         FROM wallet_ledger WHERE user_id = $1`,
        [userId],
      );
      expect(ledger).toEqual([
        {
          delta_vnd: -debit,
          balance_after_vnd: openingBalance - debit,
          reason: 'charge',
          usage_event_id: (events as Array<{ id: string }>)[0].id,
        },
      ]);
    },
  );

  it('releases a crashed request hold and settles crashed STT from persisted audio once', async () => {
    const ordinaryUser = await fundedUser(1_000);
    const eventId = randomUUID();
    const now = new Date(Date.now() - 10 * 60_000);
    await dataSource.transaction(async (manager) => {
      await wallet.hold(manager, ordinaryUser, 50, reply);
      await manager.query(
        `INSERT INTO usage_events
          (id, user_id, created_at, sku, metric, units, surface, status,
           held_vnd, charged_vnd, price_version, usd_vnd_rate, hold_expires_at)
         VALUES ($1, $2, $3, $4, $5, 1, 'test', 'held', 50, 0, $6, 26500, $7)`,
        [
          eventId,
          ordinaryUser,
          now,
          Sku.ReplySuggest,
          UsageMetric.Reply,
          PRICE_BOOK_VERSION,
          now,
        ],
      );
    });
    const sweeper = new UsageHoldSweeper(dataSource, wallet);
    expect(await sweeper.sweep(new Date())).toBeGreaterThanOrEqual(1);
    expect(await walletState(ordinaryUser)).toEqual({
      balance: 1_000,
      held: 0,
    });
    const released = await dataSource.query(
      `SELECT status FROM usage_events WHERE id = $1`,
      [eventId],
    );
    expect(released[0].status).toBe('expired');

    await dataSource.query(
      `INSERT INTO provider_prices
        (version, provider, model, audio_usd_per_hour)
       VALUES ($1, 'soniox', 'stt-rt-v4', 0.12)
       ON CONFLICT (version, provider, model) DO UPDATE
         SET audio_usd_per_hour = EXCLUDED.audio_usd_per_hour`,
      [PRICE_BOOK_VERSION],
    );
    const sttUser = await fundedUser(1_000);
    const sttEventId = randomUUID();
    await dataSource.transaction(async (manager) => {
      const stt = speechCharge(60);
      await wallet.hold(manager, sttUser, stt.vnd, stt);
      await manager.query(
        `INSERT INTO usage_events
          (id, user_id, created_at, sku, metric, units, surface, status,
           held_vnd, charged_vnd, audio_ms, price_version, usd_vnd_rate,
           provider, model, hold_expires_at)
         VALUES ($1, $2, $3, $4, $5, 60, 'stt', 'held', $6, 0, 32000, $7,
                 26500, 'soniox', 'stt-rt-v4', $8)`,
        [
          sttEventId,
          sttUser,
          now,
          Sku.SpeechTranslate,
          UsageMetric.SttSeconds,
          stt.vnd,
          PRICE_BOOK_VERSION,
          now,
        ],
      );
    });
    await expect(sweeper.sweep(new Date())).resolves.toBeGreaterThanOrEqual(1);
    expect(await walletState(sttUser)).toEqual({ balance: 904, held: 0 });
    const sttLedger = await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM wallet_ledger
        WHERE user_id = $1 AND usage_event_id = $2`,
      [sttUser, sttEventId],
    );
    expect(Number(sttLedger[0].count)).toBe(1);
    const sttEvent = await dataSource.query(
      `SELECT provider_cost_micro_usd::text, units, audio_ms::text
         FROM usage_events WHERE id = $1`,
      [sttEventId],
    );
    expect(sttEvent[0]).toEqual({
      provider_cost_micro_usd: '1067',
      units: 32,
      audio_ms: '32000',
    });
    await sweeper.sweep(new Date());
    expect(Number((await walletState(sttUser)).held)).toBe(0);
  }, 30_000);

  it('allows exactly 20 concurrent holds, then settles to zero held balance', async () => {
    const userId = await fundedUser(1_000);
    const config = {
      getOrThrow: () => WALLET_CONFIG,
    } as unknown as ConfigService;
    const wallet = new WalletService(dataSource, config);
    const managerFactory = () =>
      dataSource.transaction((manager) =>
        wallet.hold(manager, userId, 50, reply),
      );
    const holds = await Promise.allSettled(
      Array.from({ length: 60 }, managerFactory),
    );
    expect(
      holds.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(20);
    expect(
      holds.filter(
        (result) =>
          result.status === 'rejected' &&
          result.reason instanceof InsufficientBalanceException,
      ),
    ).toHaveLength(40);
    expect(await walletState(userId)).toEqual({ balance: 1_000, held: 1_000 });

    await Promise.all(
      Array.from({ length: 20 }, () =>
        dataSource.transaction((manager) =>
          wallet.settleHold(manager, userId, 50, 50, reply, randomUUID()),
        ),
      ),
    );
    expect(await walletState(userId)).toEqual({ balance: 0, held: 0 });
    const ledger = await dataSource.query(
      `SELECT COUNT(*)::integer AS count FROM wallet_ledger
        WHERE user_id = $1 AND reason = 'charge'`,
      [userId],
    );
    expect(Number(ledger[0].count)).toBe(20);
  }, 30_000);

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
