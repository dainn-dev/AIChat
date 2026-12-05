import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { WalletConfig } from '../config/configuration';
import { UsageMetric } from '../usage/usage.constants';
import { PRICE_BOOK_VERSION, Sku, speechCharge } from './price-book';
import { WalletService } from './wallet.service';

const reply = {
  sku: Sku.ReplySuggest,
  metric: UsageMetric.Reply,
  units: 1,
  vnd: 50,
};

const config = (chargingEnabled = true): WalletConfig => ({
  chargingEnabled,
  minTopupVnd: 10_000,
  maxTopupVnd: 10_000_000,
  topupStepVnd: 1_000,
});

describe('WalletService', () => {
  let dataSource: { query: jest.Mock };
  let manager: { query: jest.Mock };
  let service: WalletService;

  beforeEach(() => {
    dataSource = { query: jest.fn() };
    manager = { query: jest.fn() };
    service = new WalletService(
      dataSource as unknown as DataSource,
      {
        getOrThrow: () => config(),
      } as unknown as ConfigService,
    );
  });

  it('exposes top-up boundaries and the versioned price book', () => {
    expect(service.minTopupVnd).toBe(10_000);
    expect(service.maxTopupVnd).toBe(10_000_000);
    expect(service.topupStepVnd).toBe(1_000);
    expect(service.priceBookVersion).toBe(PRICE_BOOK_VERSION);
    expect(service.prices()).toContainEqual({
      sku: Sku.TranslateMessage,
      unit: 'request',
      base_vnd: 20,
      per_block_vnd: 7,
      block_chars: 100,
    });
  });

  it('returns zero for an account whose wallet row does not exist yet', async () => {
    dataSource.query.mockResolvedValue([]);
    await expect(service.balance('u1')).resolves.toBe(0);
  });

  it('atomically holds wallet balance without creating a ledger charge', async () => {
    manager.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ available_vnd: '950' }]);
    await expect(
      service.hold(manager as unknown as EntityManager, 'u1', 50, reply),
    ).resolves.toBe(950);
    expect(manager.query.mock.calls[1][0]).toContain(
      'balance_vnd - held_vnd >= $2',
    );
    expect(manager.query.mock.calls[1][1]).toEqual(['u1', 50]);
    expect(manager.query).toHaveBeenCalledTimes(2);
  });

  it('rejects a hold exceeding available rather than total balance', async () => {
    manager.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ available_vnd: '25' }]);
    await expect(
      service.hold(manager as unknown as EntityManager, 'u1', 50, reply),
    ).rejects.toMatchObject({
      status: 402,
      response: { details: { required_vnd: 50, balance_vnd: 25 } },
    });
  });

  it('releases an unused hold without changing wallet balance', async () => {
    manager.query.mockResolvedValueOnce([{ held_vnd: '0' }]);
    await expect(
      service.releaseHold(manager as unknown as EntityManager, 'u1', 50),
    ).resolves.toBeUndefined();
    expect(manager.query.mock.calls[0][0]).toContain(
      'held_vnd = held_vnd - $2',
    );
    expect(manager.query).toHaveBeenCalledTimes(1);
  });

  it('settles one hold into one ledger row and releases unused excess', async () => {
    manager.query
      .mockResolvedValueOnce([{ balance_vnd: '950' }])
      .mockResolvedValueOnce([]);
    await expect(
      service.settleHold(
        manager as unknown as EntityManager,
        'u1',
        100,
        50,
        reply,
        '11111111-1111-4111-8111-111111111111',
        'v2',
      ),
    ).resolves.toBe(50);
    expect(manager.query.mock.calls[0][1]).toEqual(['u1', 100, 50]);
    expect(manager.query.mock.calls[1][1]).toEqual([
      'u1',
      -50,
      '950',
      reply.sku,
      reply.metric,
      reply.units,
      'v2',
      '11111111-1111-4111-8111-111111111111',
    ]);
    expect(manager.query.mock.calls[1][0]).toContain("'charge'");
  });

  it('rejects settle amounts greater than the captured hold', async () => {
    await expect(
      service.settleHold(
        manager as unknown as EntityManager,
        'u1',
        50,
        51,
        reply,
        '11111111-1111-4111-8111-111111111111',
      ),
    ).rejects.toThrow('between zero and held amount');
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('atomically debits a sufficient balance and writes a charge ledger row', async () => {
    manager.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ balance_vnd: '950' }])
      .mockResolvedValueOnce([]);

    await expect(
      service.charge(manager as unknown as EntityManager, 'u1', reply),
    ).resolves.toBe(50);
    expect(manager.query.mock.calls[1][0]).toContain('balance_vnd >= $2');
    expect(manager.query.mock.calls[1][1]).toEqual(['u1', 50]);
    expect(manager.query.mock.calls[2][1]).toEqual([
      'u1',
      -50,
      '950',
      Sku.ReplySuggest,
      UsageMetric.Reply,
      1,
      PRICE_BOOK_VERSION,
    ]);
  });

  it('throws HTTP 402 with required and current amounts when funds are low', async () => {
    manager.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ balance_vnd: '49' }]);

    await expect(
      service.charge(manager as unknown as EntityManager, 'u1', reply),
    ).rejects.toMatchObject({
      status: 402,
      response: {
        code: 'INSUFFICIENT_BALANCE',
        details: { required_vnd: 50, balance_vnd: 49 },
      },
    });
    expect(manager.query).toHaveBeenCalledTimes(3);
  });

  it('refunds the exact charge and records the resulting balance', async () => {
    manager.query
      .mockResolvedValueOnce([{ balance_vnd: '100' }])
      .mockResolvedValueOnce([]);
    await expect(
      service.refund(
        manager as unknown as EntityManager,
        'u1',
        speechCharge(15),
      ),
    ).resolves.toBe(45);
    expect(manager.query.mock.calls[0][1]).toEqual(['u1', 45]);
    expect(manager.query.mock.calls[1][1]).toEqual([
      'u1',
      45,
      '100',
      Sku.SpeechTranslate,
      UsageMetric.SttSeconds,
      15,
      PRICE_BOOK_VERSION,
    ]);
  });

  it('credits a top-up and links one ledger entry to its order', async () => {
    manager.query
      .mockResolvedValueOnce([{ balance_vnd: '125000' }])
      .mockResolvedValueOnce([]);
    await expect(
      service.creditTopup(
        manager as unknown as EntityManager,
        'u1',
        100_000,
        'o1',
      ),
    ).resolves.toBe(125_000);
    expect(manager.query.mock.calls[1][1]).toEqual([
      'u1',
      100_000,
      '125000',
      'o1',
    ]);
  });

  it('does not touch money when charging is disabled in local/test config', async () => {
    const disabled = new WalletService(
      dataSource as unknown as DataSource,
      { getOrThrow: () => config(false) } as unknown as ConfigService,
    );
    await expect(
      disabled.charge(manager as unknown as EntityManager, 'u1', reply),
    ).resolves.toBe(0);
    await expect(
      disabled.refund(manager as unknown as EntityManager, 'u1', reply),
    ).resolves.toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('maps ledger bigint/date values into API-safe views', async () => {
    dataSource.query.mockResolvedValue([
      {
        id: 'l1',
        delta_vnd: '-50',
        balance_after_vnd: '950',
        reason: 'charge',
        sku: Sku.ReplySuggest,
        metric: UsageMetric.Reply,
        units: 1,
        order_code: null,
        note: null,
        created_at: new Date('2026-12-04T00:00:00Z'),
      },
    ]);
    await expect(service.history('u1')).resolves.toEqual([
      {
        id: 'l1',
        delta_vnd: -50,
        balance_after_vnd: 950,
        reason: 'charge',
        sku: Sku.ReplySuggest,
        metric: UsageMetric.Reply,
        units: 1,
        order_code: null,
        note: null,
        created_at: '2026-12-04T00:00:00.000Z',
      },
    ]);
  });
});
