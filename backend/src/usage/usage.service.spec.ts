import { DataSource } from 'typeorm';
import { Tier, UsageMetric } from './usage.constants';
import { UsageContext } from './usage-context';
import { periodKey, UsageService, utcDateKey } from './usage.service';
import { WalletService } from '../wallet/wallet.service';
import {
  requestCharge,
  PRICE_BOOK_VERSION,
  Sku,
  speechCharge,
} from '../wallet/price-book';

const reply = requestCharge(UsageMetric.Reply, Sku.ReplySuggest, 1500);

describe('usage date keys', () => {
  it('formats UTC daily and monthly keys', () => {
    const now = new Date('2026-06-14T23:30:00Z');
    expect(utcDateKey(now)).toBe('2026-06-14');
    expect(periodKey('day', now)).toBe('2026-06-14');
    expect(periodKey('month', now)).toBe('2026-06-01');
  });
});

describe('UsageService wallet metering', () => {
  let manager: { query: jest.Mock };
  let dataSource: { query: jest.Mock; transaction: jest.Mock };
  let wallet: {
    charge: jest.Mock;
    refund: jest.Mock;
    balance: jest.Mock;
    hold: jest.Mock;
    releaseHold: jest.Mock;
    settleHold: jest.Mock;
  };
  let service: UsageService;

  beforeEach(() => {
    manager = { query: jest.fn().mockResolvedValue([]) };
    dataSource = {
      query: jest.fn().mockResolvedValue([]),
      transaction: jest.fn(async (fn: (value: typeof manager) => unknown) =>
        fn(manager),
      ),
    };
    wallet = {
      charge: jest.fn().mockResolvedValue(50),
      refund: jest.fn().mockResolvedValue(50),
      balance: jest.fn().mockResolvedValue(9_950),
      hold: jest.fn().mockResolvedValue(9_950),
      releaseHold: jest.fn().mockResolvedValue(undefined),
      settleHold: jest.fn().mockResolvedValue(50),
    };
    service = new UsageService(
      dataSource as unknown as DataSource,
      wallet as unknown as WalletService,
      new UsageContext(),
    );
  });

  describe('reserve and release', () => {
    const now = new Date('2026-06-14T10:00:00Z');

    it('atomically charges the wallet and advances the usage counter', async () => {
      await service.reserve('user-1', Tier.Free, reply, now);
      expect(wallet.charge).toHaveBeenCalledWith(manager, 'user-1', reply);
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toContain('INSERT INTO usage_counters');
      expect(sql).toContain('ON CONFLICT');
      expect(params).toEqual(['user-1', 'reply', '2026-06-14', 1]);
    });

    it('counts speech seconds in the monthly counter', async () => {
      await service.reserve('user-1', Tier.Free, speechCharge(1.2), now);
      expect(wallet.charge).toHaveBeenCalledWith(
        manager,
        'user-1',
        speechCharge(2),
      );
      expect(manager.query.mock.calls[0][1]).toEqual([
        'user-1',
        'stt_seconds',
        '2026-06-01',
        2,
      ]);
    });

    it('does not update counters when the wallet charge fails', async () => {
      wallet.charge.mockRejectedValue(new Error('insufficient'));
      await expect(
        service.reserve('user-1', Tier.Free, reply, now),
      ).rejects.toThrow('insufficient');
      expect(manager.query).not.toHaveBeenCalled();
    });

    it('refunds wallet and counter in one transaction', async () => {
      const analyze = requestCharge(UsageMetric.Screenshot, Sku.ChatAnalyze);
      await service.release('user-1', analyze, now);
      expect(wallet.refund).toHaveBeenCalledWith(manager, 'user-1', analyze);
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toContain('GREATEST(count - $4, 0)');
      expect(params).toEqual(['user-1', 'screenshot', '2026-06-14', 1]);
    });

    it('swallows refund failures so the provider error is never masked', async () => {
      wallet.refund.mockRejectedValue(new Error('db down'));
      await expect(
        service.release('user-1', reply, now),
      ).resolves.toBeUndefined();
    });
  });

  describe('runWithCharge shadow event', () => {
    const now = new Date('2026-06-14T10:00:00Z');

    it('holds an estimated maximum, settles actual cost, and leaves no refund ledger pair', async () => {
      dataSource.query
        .mockResolvedValueOnce([{ version: 'v2', usd_vnd_rate: '26500' }]) // snapshot
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: '26500',
            base_fee_vnd: 20,
            min_fee_vnd: 10,
            in_vnd_per_1k: 10,
            out_vnd_per_1k: 20,
            vnd_per_second: 0,
            vnd_per_image: 0,
          },
        ]); // estimate quote
      manager.query.mockImplementation((sql: string) => {
        if (sql.includes('FROM usage_events WHERE id = $1 FOR UPDATE')) {
          return Promise.resolve([
            {
              id: 'event-1',
              user_id: 'user-1',
              sku: Sku.TranslateMessage,
              metric: UsageMetric.Assist,
              units: 1,
              status: 'held',
              held_vnd: 100,
              input_tokens: 100,
              input_tokens_measured: true,
              output_tokens: 50,
              audio_ms: 0,
              images: 0,
              provider_cost_micro_usd: 4,
              price_version: 'v2',
            },
          ]);
        }
        if (sql.includes('FROM price_book')) {
          return Promise.resolve([
            {
              version: 'v2',
              usd_vnd_rate: '26500',
              base_fee_vnd: 20,
              min_fee_vnd: 10,
              in_vnd_per_1k: 10,
              out_vnd_per_1k: 20,
              vnd_per_second: 0,
              vnd_per_image: 0,
            },
          ]);
        }
        if (sql.includes('RETURNING id'))
          return Promise.resolve([{ id: 'event-1' }]);
        return Promise.resolve([]);
      });
      const result = await service.meter({
        userId: 'user-1',
        tier: Tier.Free,
        charge: {
          sku: Sku.TranslateMessage,
          metric: UsageMetric.Assist,
          units: 1,
        },
        estimate: { charsIn: 300, maxOutputTokens: 2_000 },
        surface: 'extension',
        work: async () => 'ok',
        now,
      });
      expect(result).toBe('ok');
      expect(wallet.hold).toHaveBeenCalledTimes(1);
      const heldVnd = wallet.hold.mock.calls[0][2] as number;
      expect(heldVnd).toBeGreaterThanOrEqual(61);
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO usage_counters'),
        ['user-1', UsageMetric.Assist, '2026-06-14', 1],
      );
      expect(wallet.settleHold).toHaveBeenCalledWith(
        manager,
        'user-1',
        heldVnd,
        22,
        expect.objectContaining({ sku: Sku.TranslateMessage }),
        expect.any(String),
        'v2',
      );
      expect(wallet.releaseHold).not.toHaveBeenCalled();
    });

    it('settles a metered event once after successful work', async () => {
      dataSource.query
        .mockResolvedValueOnce([{ version: 'v2', usd_vnd_rate: 26500 }])
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: 26500,
            base_fee_vnd: 50,
            min_fee_vnd: 10,
            in_vnd_per_1k: 0,
            out_vnd_per_1k: 0,
            vnd_per_second: 0,
            vnd_per_image: 0,
          },
        ]);
      manager.query.mockImplementation((sql: string) => {
        if (sql.includes('FROM usage_events WHERE id = $1 FOR UPDATE'))
          return Promise.resolve([
            {
              id: 'event-row',
              user_id: 'user-1',
              sku: Sku.ReplySuggest,
              metric: UsageMetric.Reply,
              units: 1,
              status: 'held',
              held_vnd: 50,
              input_tokens: 0,
              output_tokens: 0,
              audio_ms: 0,
              images: 0,
              provider_cost_micro_usd: 0,
              price_version: 'v2',
            },
          ]);
        if (sql.includes('FROM price_book'))
          return Promise.resolve([
            {
              version: 'v2',
              usd_vnd_rate: 26500,
              base_fee_vnd: 50,
              min_fee_vnd: 10,
              in_vnd_per_1k: 0,
              out_vnd_per_1k: 0,
              vnd_per_second: 0,
              vnd_per_image: 0,
            },
          ]);
        if (sql.includes('RETURNING id'))
          return Promise.resolve([{ id: 'event-row' }]);
        return Promise.resolve([]);
      });
      const result = await service.meter({
        userId: 'user-1',
        tier: Tier.Free,
        charge: { sku: Sku.ReplySuggest, metric: UsageMetric.Reply, units: 1 },
        estimate: { charsIn: 0, maxOutputTokens: 0 },
        surface: 'keyboard',
        work: async () => 'done',
        now,
      });
      expect(result).toBe('done');
      expect(wallet.settleHold).toHaveBeenCalledTimes(1);
      expect(
        manager.query.mock.calls.some(([sql]) =>
          String(sql).includes("status = 'settled'"),
        ),
      ).toBe(true);
    });

    it('extends session holds from cumulative versioned token cost, not a hardcoded rate', async () => {
      dataSource.query
        .mockResolvedValueOnce([
          {
            id: 'session-event',
            user_id: 'user-1',
            sku: Sku.SpeechTranslate,
            metric: UsageMetric.SttSeconds,
            units: 15,
            status: 'held',
            held_vnd: 75,
            input_tokens: 3000,
            output_tokens: 1000,
            audio_ms: 15_000,
            images: 0,
            provider_cost_micro_usd: 0,
            price_version: 'v2',
          },
        ])
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: 26500,
            base_fee_vnd: 0,
            min_fee_vnd: 10,
            in_vnd_per_1k: 10,
            out_vnd_per_1k: 20,
            vnd_per_second: 3,
            vnd_per_image: 0,
          },
        ])
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: 26500,
            base_fee_vnd: 0,
            min_fee_vnd: 10,
            in_vnd_per_1k: 10,
            out_vnd_per_1k: 20,
            vnd_per_second: 3,
            vnd_per_image: 0,
          },
        ]);
      manager.query.mockImplementation((sql: string) => {
        if (sql.includes('FROM usage_events WHERE id = $1 FOR UPDATE')) {
          return Promise.resolve([
            {
              id: 'session-event',
              user_id: 'user-1',
              sku: Sku.SpeechTranslate,
              metric: UsageMetric.SttSeconds,
              units: 15,
              status: 'held',
              held_vnd: 75,
              input_tokens: 3000,
              output_tokens: 1000,
              audio_ms: 15_000,
              images: 0,
              provider_cost_micro_usd: 0,
              price_version: 'v2',
            },
          ]);
        }
        if (sql.includes('FROM price_book')) {
          return Promise.resolve([
            {
              version: 'v2',
              usd_vnd_rate: 26500,
              base_fee_vnd: 0,
              min_fee_vnd: 10,
              in_vnd_per_1k: 10,
              out_vnd_per_1k: 20,
              vnd_per_second: 3,
              vnd_per_image: 0,
            },
          ]);
        }
        if (sql.includes('RETURNING id')) {
          return Promise.resolve([{ id: 'session-event' }]);
        }
        return Promise.resolve([]);
      });

      await service.increaseSessionHold(
        'session-event',
        'user-1',
        Tier.Free,
        {
          sku: Sku.SpeechTranslate,
          metric: UsageMetric.SttSeconds,
          units: 0,
          vnd: 1,
        },
        new Date('2026-12-05T12:00:00Z'),
      );

      expect(wallet.hold).toHaveBeenCalledTimes(1);
      expect(wallet.hold).toHaveBeenCalledWith(
        manager,
        'user-1',
        20,
        expect.objectContaining({ units: 0, vnd: 20 }),
      );
      expect(
        manager.query.mock.calls.find(([sql]) =>
          String(sql).includes('SET held_vnd = held_vnd + $2'),
        )?.[1][1],
      ).toBe(20);
    });

    it('releases the hold without a charge when provider work fails', async () => {
      dataSource.query
        .mockResolvedValueOnce([{ version: 'v2', usd_vnd_rate: 26500 }])
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: 26500,
            base_fee_vnd: 50,
            min_fee_vnd: 10,
            in_vnd_per_1k: 0,
            out_vnd_per_1k: 0,
            vnd_per_second: 0,
            vnd_per_image: 0,
          },
        ]);
      manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            status: 'held',
            user_id: 'user-1',
            metric: UsageMetric.Reply,
            units: 1,
            created_at: now,
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      const failure = new Error('upstream failed');
      await expect(
        service.meter({
          userId: 'user-1',
          tier: Tier.Free,
          charge: {
            sku: Sku.ReplySuggest,
            metric: UsageMetric.Reply,
            units: 1,
          },
          estimate: { charsIn: 10, maxOutputTokens: 100 },
          surface: 'keyboard',
          work: async () => {
            throw failure;
          },
          now,
        }),
      ).rejects.toBe(failure);
      expect(wallet.releaseHold).toHaveBeenCalledWith(manager, 'user-1', 50);
      expect(wallet.settleHold).not.toHaveBeenCalled();
    });

    it('never settles above the held amount', async () => {
      dataSource.query
        .mockResolvedValueOnce([{ version: 'v2', usd_vnd_rate: 26500 }])
        .mockResolvedValueOnce([
          {
            version: 'v2',
            usd_vnd_rate: 26500,
            base_fee_vnd: 10,
            min_fee_vnd: 10,
            in_vnd_per_1k: 0,
            out_vnd_per_1k: 0,
            vnd_per_second: 0,
            vnd_per_image: 0,
          },
        ]);
      manager.query.mockImplementation((sql: string) => {
        if (sql.includes('FROM usage_events WHERE id = $1 FOR UPDATE'))
          return Promise.resolve([
            {
              id: 'e',
              user_id: 'user-1',
              sku: Sku.ReplySuggest,
              metric: UsageMetric.Reply,
              units: 1,
              status: 'held',
              held_vnd: 50,
              input_tokens: 1_000_000,
              input_tokens_measured: true,
              output_tokens: 1_000_000,
              audio_ms: 0,
              images: 0,
              provider_cost_micro_usd: 0,
              price_version: 'v2',
            },
          ]);
        if (sql.includes('FROM price_book'))
          return Promise.resolve([
            {
              version: 'v2',
              usd_vnd_rate: 26500,
              base_fee_vnd: 1000,
              min_fee_vnd: 10,
              in_vnd_per_1k: 100,
              out_vnd_per_1k: 100,
              vnd_per_second: 0,
              vnd_per_image: 0,
            },
          ]);
        if (sql.includes('RETURNING id')) return Promise.resolve([{ id: 'e' }]);
        return Promise.resolve([]);
      });
      await service.meter({
        userId: 'user-1',
        tier: Tier.Free,
        charge: { sku: Sku.ReplySuggest, metric: UsageMetric.Reply, units: 1 },
        estimate: { charsIn: 0, maxOutputTokens: 0 },
        surface: 'keyboard',
        work: async () => undefined,
        now,
      });
      const [, , held, charged] = wallet.settleHold.mock.calls[0];
      expect(charged).toBeLessThanOrEqual(held);
    });

    it('creates one shadow event while retaining the current wallet charge', async () => {
      await service.runWithCharge(
        'user-1',
        Tier.Free,
        reply,
        async () => 'ok',
        now,
        {
          surface: 'extension',
          charsIn: 1500,
        },
      );
      const create = dataSource.query.mock.calls.find(([sql]) =>
        String(sql).includes('INSERT INTO usage_events'),
      );
      expect(create?.[1]).toEqual([
        expect.any(String),
        'user-1',
        now,
        Sku.ReplySuggest,
        'extension',
        reply.vnd,
        10,
        '2026-12-04',
        26500,
        1500,
        0,
      ]);
      const eventId = create?.[1][0];
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('SET status = $2'),
        [eventId, 'settled', now, reply.vnd, 10, null, 'missing', 26500],
      );
      expect(wallet.charge).toHaveBeenCalledTimes(1);
    });

    it('keeps charging when shadow event creation fails', async () => {
      dataSource.query.mockRejectedValueOnce(
        new Error('shadow table unavailable'),
      );
      await expect(
        service.runWithCharge(
          'user-1',
          Tier.Free,
          reply,
          async () => 'ok',
          now,
        ),
      ).resolves.toBe('ok');
      expect(wallet.charge).toHaveBeenCalledWith(manager, 'user-1', reply);
      expect(wallet.refund).not.toHaveBeenCalled();
    });

    it('groups provider calls into one event through async-local context', async () => {
      await service.runWithCharge(
        'user-1',
        Tier.Free,
        reply,
        async () => {
          await service.recordProviderUsage({
            tokensIn: 10,
            tokensOut: 5,
            costMicroUsd: 4,
            provider: 'gateway',
            model: 'm',
          });
          await service.recordProviderUsage({
            tokensIn: 20,
            tokensOut: 8,
            costMicroUsd: 7,
            provider: 'gateway',
            model: 'm',
          });
        },
        now,
      );
      const updates = dataSource.query.mock.calls.filter(([sql]) =>
        String(sql).includes('provider_calls = provider_calls + 1'),
      );
      expect(updates).toHaveLength(2);
      expect(updates[0][1][0]).toBe(updates[1][1][0]);
      expect(updates.map((entry) => entry[1].slice(1, 4))).toEqual([
        [10, 5, 4],
        [20, 8, 7],
      ]);
    });

    it('refunds fixed charges and marks failures released', async () => {
      const failure = new Error('provider down');
      await expect(
        service.runWithCharge(
          'user-1',
          Tier.Free,
          reply,
          async () => {
            throw failure;
          },
          now,
        ),
      ).rejects.toBe(failure);
      expect(wallet.charge).toHaveBeenCalledTimes(1);
      expect(wallet.refund).toHaveBeenCalledWith(manager, 'user-1', reply);
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('SET status = $2'),
        [
          expect.any(String),
          'released',
          now,
          0,
          0,
          'Error',
          PRICE_BOOK_VERSION,
          26500,
        ],
      );
    });

    it('does not change the fixed customer price for a large request', async () => {
      const longRequest = requestCharge(
        UsageMetric.Assist,
        Sku.TranslateMessage,
        8_000,
      );
      await service.runWithCharge(
        'user-1',
        Tier.Free,
        longRequest,
        async () => 'ok',
        now,
        {
          charsIn: 8_000,
        },
      );
      expect(wallet.charge).toHaveBeenCalledWith(
        manager,
        'user-1',
        longRequest,
      );
      const create = dataSource.query.mock.calls.find(([sql]) =>
        String(sql).includes('INSERT INTO usage_events'),
      );
      expect(create?.[1][6]).toBe(10);
    });
  });

  describe('cost accounting and summary', () => {
    const now = new Date('2026-06-14T10:00:00Z');

    it('publishes one complete active price-book version without mixing rows', async () => {
      dataSource.query
        .mockResolvedValueOnce([{ version: 'v3' }])
        .mockResolvedValueOnce([
          {
            sku: Sku.TranslateMessage,
            base_fee_vnd: '20',
            min_fee_vnd: '10',
            in_vnd_per_1k: '70',
            out_vnd_per_1k: '0',
            vnd_per_second: '0',
            vnd_per_image: '0',
          },
        ]);

      await expect(service.getPublicPriceBook()).resolves.toEqual({
        version: 'v3',
        prices: [
          expect.objectContaining({
            sku: Sku.TranslateMessage,
            unit: 'request',
            input_vnd_per_1k: 70,
          }),
        ],
      });
      expect(dataSource.query.mock.calls[1]).toEqual([
        expect.stringContaining('WHERE version = $1'),
        ['v3'],
      ]);
    });

    it('loads provider cost from versioned database prices and caches the rate', async () => {
      dataSource.query.mockResolvedValueOnce([
        {
          input_usd_per_million: '0.25',
          output_usd_per_million: '2',
        },
      ]);
      await expect(
        service.providerCostMicroUsd('openai', 'model-x', 1000, 500),
      ).resolves.toBe(1250);
      await expect(
        service.providerCostMicroUsd('openai', 'model-x', 10, 10),
      ).resolves.toBe(22.5);
      expect(dataSource.query).toHaveBeenCalledTimes(1);
    });

    it('prices provider audio in micro-USD by the pinned version', async () => {
      dataSource.query.mockResolvedValueOnce([{ audio_usd_per_hour: '0.12' }]);
      await expect(
        service.providerAudioCostMicroUsd('soniox', 'stt-rt-v4', 95, 'v2'),
      ).resolves.toBeCloseTo(3166.6667, 4);
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining(
          'version = $1 AND provider = $2 AND model = $3',
        ),
        ['v2', 'soniox', 'stt-rt-v4'],
      );
    });

    it('uses provider prices pinned to the request price-book version', async () => {
      dataSource.query.mockResolvedValueOnce([
        {
          input_usd_per_million: '0.25',
          output_usd_per_million: '2',
        },
      ]);
      await expect(
        service.providerCostMicroUsd('openai', 'model-x', 1000, 500, 'v2'),
      ).resolves.toBe(1250);
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('WHERE version = $1'),
        ['v2', 'openai', 'model-x'],
      );
    });

    it('records internal provider spend without another wallet debit', async () => {
      await service.recordSpend('user-1', 1234.6, now);
      expect(dataSource.query.mock.calls[0][0]).toContain(
        'INSERT INTO spend_counters',
      );
      expect(dataSource.query.mock.calls[0][1]).toEqual([
        'user-1',
        '2026-06-14',
        1235,
      ]);
      expect(wallet.charge).not.toHaveBeenCalled();
    });

    it('returns wallet balance and historical usage without limits', async () => {
      dataSource.query
        .mockResolvedValueOnce([
          { metric: 'reply', usage_date: '2026-06-14', count: 7 },
          { metric: 'stt_seconds', usage_date: '2026-06-01', count: 12 },
        ])
        .mockResolvedValueOnce([{ charged_vnd: '22' }]);
      const summary = await service.getUsageSummary('user-1', Tier.Free, now);
      expect(summary).toMatchObject({
        replies_used: 7,
        replies_limit: null,
        screenshots_used: 0,
        screenshots_limit: null,
        wallet: { currency: 'VND', balance_vnd: 9_950 },
        last_charge_vnd: 22,
      });
      expect(summary.metrics.reply).toEqual({
        used: 7,
        limit: null,
        period: 'day',
      });
      expect(summary.metrics.stt_seconds).toEqual({
        used: 12,
        limit: null,
        period: 'month',
      });
      expect(dataSource.query.mock.calls[0][1]).toEqual([
        'user-1',
        '2026-06-14',
        '2026-06-01',
      ]);
    });

    it('reports null for every legacy tier limit', () => {
      expect(service.limitFor()).toBeNull();
    });
  });
});
