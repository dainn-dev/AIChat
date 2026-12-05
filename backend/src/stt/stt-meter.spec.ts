import { Tier } from '../common/tiers';
import { InsufficientBalanceException } from '../wallet/exceptions/insufficient-balance.exception';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { Charge } from '../wallet/price-book';
import { SttMeter } from './stt-meter';
import { BYTES_PER_SECOND } from './upstream/stt-upstream';

// speech.translate is priced at 3 VND per second (src/wallet/price-book.ts).

/** In-memory wallet implementing the reserve → release contract. */
function fakeUsage(balanceVnd: number) {
  const state = {
    balanceVnd,
    reservedSeconds: 0,
    released: [] as { at: Date; amount: number }[],
  };
  const usage = {
    reserve: jest.fn(async (_user: string, _tier: Tier, charge: Charge) => {
      if (state.balanceVnd < charge.vnd) {
        throw new InsufficientBalanceException({
          metric: charge.metric,
          units: charge.units,
          requiredVnd: charge.vnd,
          balanceVnd: state.balanceVnd,
        });
      }
      state.balanceVnd -= charge.vnd;
      state.reservedSeconds += charge.units;
    }),
    release: jest.fn(async (_user: string, charge: Charge, at: Date) => {
      state.balanceVnd += charge.vnd;
      state.reservedSeconds -= charge.units;
      state.released.push({ at, amount: charge.units });
    }),
    getUsageSummary: jest.fn(async () => ({
      wallet: { currency: 'VND' as const, balance_vnd: state.balanceVnd },
      metrics: {
        [UsageMetric.SttSeconds]: {
          used: state.reservedSeconds,
          limit: null,
          period: 'month' as const,
        },
      },
    })),
  };
  return { usage: usage as unknown as UsageService, state, mock: usage };
}

const seconds = (value: number) => value * BYTES_PER_SECOND;
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('SttMeter wallet charging', () => {
  it('reserves ahead in blocks and refunds unstreamed seconds', async () => {
    const { usage, state } = fakeUsage(3_600);
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });

    await expect(meter.start()).resolves.toBeNull();
    expect(state.balanceVnd).toBe(3_555); // one 15 s block × 3 VND
    expect(meter.add(seconds(9))).toBe(true);
    await flush();
    expect(state.reservedSeconds).toBe(15);
    meter.add(seconds(2)); // 11 s > 15 - 5 → prefetch another block
    await flush();
    expect(state.reservedSeconds).toBe(30);

    await meter.settle();
    expect(state.reservedSeconds).toBe(11);
    expect(state.balanceVnd).toBe(3_567); // charged exactly 11 × 3 VND
    await meter.settle();
    expect(state.balanceVnd).toBe(3_567);
  });

  it('refuses to start when not even one second is affordable', async () => {
    const { usage } = fakeUsage(2); // less than one second
    await expect(
      new SttMeter(usage, 'u1', Tier.Free).start(),
    ).rejects.toBeInstanceOf(InsufficientBalanceException);
  });

  it('reserves a final short block that uses the remaining wallet balance', async () => {
    const { usage, state } = fakeUsage(30); // 10 seconds
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });
    await expect(meter.start()).resolves.toBeNull();
    expect(state.reservedSeconds).toBe(10);
    expect(state.balanceVnd).toBe(0);

    expect(meter.add(seconds(6))).toBe(true);
    await flush(); // prefetch fails because no balance remains
    expect(meter.add(seconds(3))).toBe(true);
    expect(meter.add(seconds(1))).toBe(true);
    expect(meter.add(seconds(1))).toBe(false);
    await meter.settle();
    expect(state.balanceVnd).toBe(0);
    expect(state.reservedSeconds).toBe(10);
  });

  it('refunds each unused block using its reservation timestamp', async () => {
    const { usage, state } = fakeUsage(1_000);
    let now = new Date('2026-01-31T23:59:50Z');
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
      now: () => now,
    });
    await meter.start();
    now = new Date('2026-02-01T00:00:05Z');
    meter.add(seconds(12));
    await flush();
    meter.add(seconds(1));
    await meter.settle();
    expect(state.released).toEqual([
      { at: now, amount: 15 },
      { at: new Date('2026-01-31T23:59:50Z'), amount: 2 },
    ]);
  });

  it('uses one session event, checkpoints audio, and settles once', async () => {
    const { usage } = fakeUsage(1_000);
    const session = {
      createSessionHold: jest.fn().mockResolvedValue('session-event'),
      getPriceVersion: jest.fn().mockResolvedValue('v2'),
      increaseSessionHold: jest.fn().mockResolvedValue(undefined),
      recordSessionAudio: jest.fn().mockResolvedValue(undefined),
      settleSession: jest.fn().mockResolvedValue(undefined),
    };
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
      sessionMeter: session as unknown as UsageService,
      audioProvider: { provider: 'soniox', model: 'stt-rt-v4' },
    });
    await meter.start();
    expect(session.createSessionHold).toHaveBeenCalledTimes(1);
    expect(meter.add(seconds(15))).toBe(true);
    await flush();
    expect(session.increaseSessionHold).toHaveBeenCalled();
    // Simulate a persisted one-minute checkpoint independently of chunk size.
    await session.recordSessionAudio('session-event', 60_000);
    await meter.settle();
    expect(session.settleSession).toHaveBeenCalledTimes(1);
    expect(session.settleSession).toHaveBeenCalledWith('session-event', {
      provider: 'soniox',
      model: 'stt-rt-v4',
    });
    await meter.settle();
    expect(session.settleSession).toHaveBeenCalledTimes(1);
  });

  it('stops rather than forwarding unmetered audio after a database error', async () => {
    const { usage, mock } = fakeUsage(1_000);
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });
    await meter.start();
    mock.reserve.mockRejectedValueOnce(new Error('db down'));
    meter.add(seconds(11));
    await flush();
    await flush();
    expect(meter.failedUnavailable).toBe(true);
    expect(meter.add(seconds(4))).toBe(false);
  });
});
