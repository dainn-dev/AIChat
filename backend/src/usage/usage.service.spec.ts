import { DataSource } from 'typeorm';
import { Tier, UsageMetric } from './usage.constants';
import { periodKey, UsageService, utcDateKey } from './usage.service';
import { WalletService } from '../wallet/wallet.service';
import { requestCharge, Sku, speechCharge } from '../wallet/price-book';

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
    };
    service = new UsageService(
      dataSource as unknown as DataSource,
      wallet as unknown as WalletService,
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

  describe('runWithCharge', () => {
    const now = new Date('2026-06-14T10:00:00Z');

    it('keeps the charge after successful work', async () => {
      const work = jest.fn().mockResolvedValue('reply!');
      await expect(
        service.runWithCharge('user-1', Tier.Free, reply, work, now),
      ).resolves.toBe('reply!');
      expect(work).toHaveBeenCalledTimes(1);
      expect(wallet.refund).not.toHaveBeenCalled();
    });

    it('refunds and rethrows when provider work fails', async () => {
      const failure = new Error('upstream 502');
      const work = jest.fn().mockRejectedValue(failure);
      await expect(
        service.runWithCharge('user-1', Tier.Free, reply, work, now),
      ).rejects.toBe(failure);
      expect(wallet.refund).toHaveBeenCalledWith(manager, 'user-1', reply);
    });
  });

  describe('cost accounting and summary', () => {
    const now = new Date('2026-06-14T10:00:00Z');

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
      dataSource.query.mockResolvedValueOnce([
        { metric: 'reply', usage_date: '2026-06-14', count: 7 },
        { metric: 'stt_seconds', usage_date: '2026-06-01', count: 12 },
      ]);

      const summary = await service.getUsageSummary('user-1', Tier.Free, now);
      expect(summary).toMatchObject({
        replies_used: 7,
        replies_limit: null,
        screenshots_used: 0,
        screenshots_limit: null,
        wallet: { currency: 'VND', balance_vnd: 9_950 },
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
