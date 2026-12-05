import { DataSource, EntityManager } from 'typeorm';
import { WalletService } from '../wallet/wallet.service';
import { Sku } from '../wallet/price-book';
import { UsageMetric } from './usage.constants';
import { UsageHoldSweeper } from './usage-hold-sweeper';

describe('UsageHoldSweeper', () => {
  const event = {
    id: 'e1',
    user_id: 'u1',
    sku: Sku.SpeechTranslate,
    metric: UsageMetric.SttSeconds,
    units: 60,
    status: 'held',
    held_vnd: '180',
    input_tokens: '0',
    output_tokens: '0',
    audio_ms: '95000',
    images: 0,
    provider_cost_micro_usd: '0',
    price_version: 'v2',
    provider: 'soniox',
    model: 'stt-rt-v4',
  };

  function build(
    eventRows: unknown[],
    priceRows: unknown[] = [],
    providerRows: unknown[] = [{ audio_usd_per_hour: '0.12' }],
  ) {
    const manager = { query: jest.fn() };
    manager.query
      .mockResolvedValueOnce(eventRows)
      .mockResolvedValueOnce(priceRows)
      .mockResolvedValue([]);
    const dataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'e1' }])
        .mockResolvedValueOnce(providerRows),
      transaction: jest.fn(async (fn: (manager: EntityManager) => unknown) =>
        fn(manager as unknown as EntityManager),
      ),
    };
    const wallet = {
      settleHold: jest.fn().mockResolvedValue(180),
      releaseHold: jest.fn().mockResolvedValue(undefined),
    };
    return {
      sweeper: new UsageHoldSweeper(
        dataSource as unknown as DataSource,
        wallet as unknown as WalletService,
      ),
      dataSource,
      manager,
      wallet,
    };
  }

  it('settles expired STT holds from persisted audio duration', async () => {
    const { sweeper, wallet, manager } = build(
      [event],
      [
        {
          version: 'v2',
          usd_vnd_rate: 26500,
          base_fee_vnd: 0,
          min_fee_vnd: 10,
          in_vnd_per_1k: 0,
          out_vnd_per_1k: 0,
          vnd_per_second: 3,
          vnd_per_image: 0,
        },
      ],
    );
    await expect(sweeper.sweep(new Date())).resolves.toBe(1);
    expect(wallet.settleHold).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      180,
      180,
      expect.objectContaining({ sku: Sku.SpeechTranslate }),
      'e1',
      'v2',
    );
    expect(wallet.releaseHold).not.toHaveBeenCalled();
    const counterCall = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO usage_counters'),
    );
    expect(counterCall?.[1]).toEqual([
      'u1',
      UsageMetric.SttSeconds,
      expect.any(String),
      95,
    ]);
    expect(manager.query.mock.calls.at(-1)?.[0]).toContain(
      "status = 'expired'",
    );
    expect(manager.query.mock.calls.at(-1)?.[1][4]).toBeCloseTo(3166.67, 1);
  });

  it('releases an expired ordinary request without charging', async () => {
    const normal = { ...event, sku: Sku.ReplySuggest, audio_ms: '0' };
    const { sweeper, wallet } = build([normal]);
    await expect(sweeper.sweep(new Date())).resolves.toBe(1);
    expect(wallet.releaseHold).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      180,
    );
    expect(wallet.settleHold).not.toHaveBeenCalled();
  });

  it('ignores an event already resolved by another process', async () => {
    const { sweeper, wallet } = build([{ ...event, status: 'settled' }]);
    await expect(sweeper.sweep(new Date())).resolves.toBe(0);
    expect(wallet.releaseHold).not.toHaveBeenCalled();
    expect(wallet.settleHold).not.toHaveBeenCalled();
  });
});
