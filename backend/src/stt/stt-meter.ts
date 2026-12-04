import { Logger } from '@nestjs/common';
import { Tier } from '../common/tiers';
import { InsufficientBalanceException } from '../wallet/exceptions/insufficient-balance.exception';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { secondPriceVnd, Sku, speechCharge } from '../wallet/price-book';
import { BYTES_PER_SECOND } from './upstream/stt-upstream';

const METRIC = UsageMetric.SttSeconds;
/** Live speech with translation (Soniox translates in the same stream). */
const PRICE_PER_SECOND = secondPriceVnd(Sku.SpeechTranslate);

export interface SttMeterOptions {
  /** Seconds reserved at a time. */
  blockSeconds?: number;
  /** Reserve the next block this many seconds before the current one ends. */
  prefetchSeconds?: number;
  pricePerHourMicroUsd?: number;
  now?: () => Date;
}

/**
 * Wallet-meters one audio stream with reserve → release. Seconds are charged in
 * small blocks before audio is forwarded. A final short block uses every
 * affordable second, and unused reserved seconds are refunded on close.
 */
export class SttMeter {
  private readonly logger = new Logger(SttMeter.name);
  private readonly block: number;
  private readonly prefetch: number;
  private readonly now: () => Date;
  private bytes = 0;
  private reserved = 0;
  /** Each reservation with its time, so refunds use the same accounting period. */
  private readonly blocks: { at: Date; seconds: number }[] = [];
  private pending?: Promise<void>;
  private exhausted = false;
  private unavailable = false;
  private lastBalanceError?: InsufficientBalanceException;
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

  /** Reserves the first block. Throws HTTP 402 when no second is affordable. */
  async start(): Promise<null> {
    if (!(await this.reserveNext())) {
      throw (
        this.lastBalanceError ??
        new InsufficientBalanceException({
          metric: METRIC,
          units: 1,
          requiredVnd: PRICE_PER_SECOND,
          balanceVnd: 0,
        })
      );
    }
    // Kept null for wire compatibility: wallet billing has no monthly limit.
    return null;
  }

  /** Seconds of audio received so far. */
  get usedSeconds(): number {
    return this.bytes / BYTES_PER_SECOND;
  }

  /** True when metering failed for a reason other than insufficient funds. */
  get failedUnavailable(): boolean {
    return this.unavailable;
  }

  /**
   * Counts audio bytes. False means no further charged second is available; the
   * caller must stop before forwarding this chunk to the provider.
   */
  add(bytes: number): boolean {
    // A metering database failure is different from an exhausted wallet: stop immediately rather than continue a
    // stream whose next reservation cannot be recorded. Wallet exhaustion may still use the exact paid boundary.
    if (this.unavailable) return false;
    const nextBytes = this.bytes + Math.max(0, bytes);
    const used = nextBytes / BYTES_PER_SECOND;
    // Never account or forward bytes beyond an already exhausted reservation.
    if ((this.exhausted || this.pending) && used > this.reserved) return false;
    this.bytes = nextBytes;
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
          this.unavailable = true;
          this.logger.error(
            `Failed to reserve speech seconds for ${this.userId}`,
            err instanceof Error ? err.stack : String(err),
          );
        })
        .finally(() => (this.pending = undefined));
    }
    return true;
  }

  /** Refunds unused seconds and records provider cost. Safe to call twice. */
  async settle(): Promise<void> {
    if (this.settled) return;
    this.settled = true;
    await this.pending;
    let unused = this.reserved - Math.ceil(this.usedSeconds);
    for (let i = this.blocks.length - 1; i >= 0 && unused > 0; i--) {
      const take = Math.min(unused, this.blocks[i].seconds);
      await this.usage.release(
        this.userId,
        speechCharge(take),
        this.blocks[i].at,
      );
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

  /** Reserves a full block, or a smaller block affordable by the wallet. */
  private async reserveNext(): Promise<boolean> {
    const at = this.now();
    try {
      await this.usage.reserve(
        this.userId,
        this.tier,
        speechCharge(this.block),
        at,
      );
      this.add_(at, this.block);
      return true;
    } catch (err) {
      if (!(err instanceof InsufficientBalanceException)) throw err;
      this.lastBalanceError = err;
    }

    const balanceVnd = await this.walletBalance();
    const affordable = Math.min(
      this.block,
      Math.floor(balanceVnd / PRICE_PER_SECOND),
    );
    if (affordable <= 0) return false;
    try {
      await this.usage.reserve(
        this.userId,
        this.tier,
        speechCharge(affordable),
        at,
      );
      this.add_(at, affordable);
      return true;
    } catch (err) {
      if (err instanceof InsufficientBalanceException) {
        this.lastBalanceError = err;
        return false;
      }
      throw err;
    }
  }

  private add_(at: Date, seconds: number): void {
    this.reserved += seconds;
    this.blocks.push({ at, seconds });
  }

  private async walletBalance(): Promise<number> {
    const summary = await this.usage.getUsageSummary(
      this.userId,
      this.tier,
      this.now(),
    );
    return summary.wallet?.balance_vnd ?? 0;
  }
}
