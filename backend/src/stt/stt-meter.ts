import { Logger } from '@nestjs/common';
import { Tier } from '../common/tiers';
import { QuotaExceededException } from '../usage/exceptions/quota-exceeded.exception';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { BYTES_PER_SECOND } from './upstream/stt-upstream';

const METRIC = UsageMetric.SttSeconds;

export interface SttMeterOptions {
  /** Seconds reserved at a time. */
  blockSeconds?: number;
  /** Reserve the next block this many seconds before the current one ends. */
  prefetchSeconds?: number;
  pricePerHourMicroUsd?: number;
  now?: () => Date;
}

/**
 * Meters one audio stream in `stt_seconds` with the usage contract (reserve →
 * release): seconds are reserved in blocks ahead of the audio, so a stream
 * never runs past the plan's monthly limit, and what was reserved but not
 * streamed is refunded when the stream ends. Audio time is counted from the
 * bytes received (16 kHz mono s16le = 32 000 bytes a second), not wall time.
 */
export class SttMeter {
  private readonly logger = new Logger(SttMeter.name);
  private readonly block: number;
  private readonly prefetch: number;
  private readonly now: () => Date;
  private bytes = 0;
  private reserved = 0;
  /** Each reservation with its time, to refund in the right month. */
  private readonly blocks: { at: Date; seconds: number }[] = [];
  private pending?: Promise<void>;
  private exhausted = false;
  private settled = false;

  constructor(
    private readonly usage: Pick<
      UsageService,
      'reserve' | 'release' | 'getUsageSummary' | 'recordSpend'
    >,
    private readonly userId: string,
    private readonly tier: Tier,
    private readonly options: SttMeterOptions = {},
  ) {
    this.block = options.blockSeconds ?? 15;
    this.prefetch = options.prefetchSeconds ?? 5;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Reserves the first block. Returns the seconds left this month after the
   * stream's own use (null = unlimited). Throws {@link QuotaExceededException}
   * when none are left.
   */
  async start(): Promise<number | null> {
    const { used, limit } = await this.remaining();
    if (limit !== null && limit - used <= 0) {
      throw new QuotaExceededException(METRIC, limit);
    }
    if (!(await this.reserveNext())) {
      throw new QuotaExceededException(METRIC, limit ?? 0);
    }
    return limit === null ? null : Math.max(0, limit - used);
  }

  /** Seconds of audio received so far. */
  get usedSeconds(): number {
    return this.bytes / BYTES_PER_SECOND;
  }

  /**
   * Counts `bytes` of audio. Returns false once the monthly limit is reached
   * and the reserved seconds are used up: the caller must stop the stream.
   */
  add(bytes: number): boolean {
    this.bytes += bytes;
    const used = this.usedSeconds;
    if (
      !this.exhausted &&
      !this.pending &&
      used > this.reserved - this.prefetch
    ) {
      this.pending = this.reserveNext()
        .then((ok) => {
          if (!ok) this.exhausted = true;
        })
        .catch((err: unknown) => {
          // No reservation, no audio: stop rather than stream unmetered.
          this.exhausted = true;
          this.logger.error(
            `Failed to reserve speech seconds for ${this.userId}`,
            err instanceof Error ? err.stack : String(err),
          );
        })
        .finally(() => (this.pending = undefined));
    }
    return !(this.exhausted && used >= this.reserved);
  }

  /** Refunds unused seconds and records the cost. Safe to call twice. */
  async settle(): Promise<void> {
    if (this.settled) return;
    this.settled = true;
    await this.pending;
    let unused = this.reserved - Math.ceil(this.usedSeconds);
    for (let i = this.blocks.length - 1; i >= 0 && unused > 0; i--) {
      const take = Math.min(unused, this.blocks[i].seconds);
      await this.usage.release(this.userId, METRIC, this.blocks[i].at, take);
      unused -= take;
    }
    const price = this.options.pricePerHourMicroUsd ?? 0;
    if (price > 0 && this.usedSeconds > 0) {
      await this.usage
        .recordSpend(this.userId, (this.usedSeconds / 3600) * price)
        .catch((err: unknown) =>
          this.logger.error(
            `Failed to record speech spend for ${this.userId}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }
  }

  /** Reserves a block, or what is left of the month when less. */
  private async reserveNext(): Promise<boolean> {
    const at = this.now();
    try {
      await this.usage.reserve(this.userId, this.tier, METRIC, at, this.block);
      this.add_(at, this.block);
      return true;
    } catch (err) {
      if (!(err instanceof QuotaExceededException)) throw err;
    }
    const { used, limit } = await this.remaining();
    const left = limit === null ? 0 : Math.min(this.block, limit - used);
    if (left <= 0) return false;
    try {
      await this.usage.reserve(this.userId, this.tier, METRIC, at, left);
      this.add_(at, left);
      return true;
    } catch (err) {
      if (err instanceof QuotaExceededException) return false;
      throw err;
    }
  }

  private add_(at: Date, seconds: number): void {
    this.reserved += seconds;
    this.blocks.push({ at, seconds });
  }

  private async remaining(): Promise<{ used: number; limit: number | null }> {
    const summary = await this.usage.getUsageSummary(
      this.userId,
      this.tier,
      this.now(),
    );
    const m = summary.metrics?.[METRIC];
    return { used: m?.used ?? 0, limit: m ? m.limit : null };
  }
}
