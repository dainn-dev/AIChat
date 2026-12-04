import { Tier } from '../common/tiers';
import { QuotaExceededException } from '../usage/exceptions/quota-exceeded.exception';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { SttMeter } from './stt-meter';
import { BYTES_PER_SECOND } from './upstream/stt-upstream';

/** An in-memory monthly counter with the reserve → release contract. */
function fakeUsage(limit: number | null, used = 0) {
  const state = {
    used,
    released: [] as { at: Date; amount: number }[],
    spend: 0,
  };
  const usage = {
    reserve: jest.fn(
      async (
        _u: string,
        _t: Tier,
        metric: UsageMetric,
        _at: Date,
        amount: number,
      ) => {
        if (limit !== null && state.used + amount > limit)
          throw new QuotaExceededException(metric, limit);
        state.used += amount;
      },
    ),
    release: jest.fn(
      async (_u: string, _m: UsageMetric, at: Date, amount: number) => {
        state.used -= amount;
        state.released.push({ at, amount });
      },
    ),
    getUsageSummary: jest.fn(async () => ({
      metrics: {
        [UsageMetric.SttSeconds]: { used: state.used, limit, period: 'month' },
      },
    })),
    recordSpend: jest.fn(async (_u: string, micro: number) => {
      state.spend += micro;
    }),
  };
  return { usage: usage as unknown as UsageService, state, mock: usage };
}

const seconds = (n: number) => n * BYTES_PER_SECOND;
const flush = () => new Promise((r) => setImmediate(r));

describe('SttMeter', () => {
  it('reserves ahead in blocks and refunds what was not streamed', async () => {
    const { usage, state } = fakeUsage(1800);
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });

    expect(await meter.start()).toBe(1800);
    expect(state.used).toBe(15);
    expect(meter.add(seconds(9))).toBe(true);
    await flush();
    expect(state.used).toBe(15);
    meter.add(seconds(2)); // 11 s > 15 - 5 → next block
    await flush();
    expect(state.used).toBe(30);

    await meter.settle();
    expect(state.used).toBe(11);
    await meter.settle();
    expect(state.used).toBe(11);
  });

  it('refuses to start when the month is used up', async () => {
    const { usage } = fakeUsage(1800, 1800);
    await expect(
      new SttMeter(usage, 'u1', Tier.Free).start(),
    ).rejects.toBeInstanceOf(QuotaExceededException);
  });

  it('takes the last seconds of the month, then stops the stream', async () => {
    const { usage, state } = fakeUsage(1800, 1790);
    const meter = new SttMeter(usage, 'u1', Tier.Free, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });
    expect(await meter.start()).toBe(10);
    expect(state.used).toBe(1800);
    expect(meter.add(seconds(6))).toBe(true);
    await flush();
    expect(meter.add(seconds(3))).toBe(true);
    expect(meter.add(seconds(1))).toBe(false);
    await meter.settle();
    expect(state.used).toBe(1800);
  });

  it('refunds into the month each block was reserved in', async () => {
    const { usage, state } = fakeUsage(null);
    let now = new Date('2026-01-31T23:59:50Z');
    const meter = new SttMeter(usage, 'u1', Tier.Pro, {
      blockSeconds: 15,
      prefetchSeconds: 5,
      now: () => now,
    });
    expect(await meter.start()).toBeNull();
    now = new Date('2026-02-01T00:00:05Z');
    meter.add(seconds(12));
    await flush();
    meter.add(seconds(1));
    await meter.settle();
    // 13 s used of 30 reserved: the 17 s are refunded from February's block.
    expect(state.released).toEqual([
      { at: now, amount: 15 },
      { at: new Date('2026-01-31T23:59:50Z'), amount: 2 },
    ]);
  });

  it('records the provider cost of the audio', async () => {
    const { usage, state } = fakeUsage(null);
    const meter = new SttMeter(usage, 'u1', Tier.Pro, {
      pricePerHourMicroUsd: 360_000,
    });
    await meter.start();
    meter.add(seconds(10));
    await meter.settle();
    expect(state.spend).toBeCloseTo(1000);
  });

  it('stops instead of streaming unmetered when a reservation fails', async () => {
    const { usage, mock } = fakeUsage(null);
    const meter = new SttMeter(usage, 'u1', Tier.Pro, {
      blockSeconds: 15,
      prefetchSeconds: 5,
    });
    await meter.start();
    mock.reserve.mockRejectedValueOnce(new Error('db down'));
    meter.add(seconds(11));
    await flush();
    await flush();
    expect(meter.add(seconds(4))).toBe(false);
  });
});
