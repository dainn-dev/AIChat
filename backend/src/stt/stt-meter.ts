import { Logger } from '@nestjs/common';
import { Tier } from '../common/tiers';
import { InsufficientBalanceException } from '../wallet/exceptions/insufficient-balance.exception';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { Charge, secondPriceVnd, speechCharge } from '../wallet/price-book';
import { BYTES_PER_SECOND } from './upstream/stt-upstream';

const METRIC = UsageMetric.SttSeconds;

export interface SttMeterOptions {
  /** Seconds reserved at a time. */
  blockSeconds?: number;
  /** Reserve the next block this many seconds before the current one ends. */
  prefetchSeconds?: number;
  sessionMeter?: Pick<
    UsageService,
    | 'createSessionHold'
    | 'getPriceVersion'
    | 'increaseSessionHold'
    | 'recordSessionAudio'
    | 'settleSession'
    | 'runInSession'
  >;
  /** Selects the session SKU (transcribe vs translated speech). */
  chargeForSeconds?: (seconds: number) => Charge;
  /** Provider/model whose `provider_prices.audio_usd_per_hour` prices the session's audio cost. */
  audioProvider?: { provider: string; model: string };
  /** Price version pinned when the session object is created. */
  priceVersion?: Promise<string>;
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
  private readonly chargeForSeconds: (seconds: number) => Charge;
  private bytes = 0;
  private reserved = 0;
  /** Each reservation with its time, so refunds use the same accounting period. */
  private readonly blocks: { at: Date; seconds: number }[] = [];
  private pending?: Promise<void>;
  private exhausted = false;
  private unavailable = false;
  private lastBalanceError?: InsufficientBalanceException;
  private settled = false;
  private usageEventId?: string;
  private priceVersion?: string;
  private lastCheckpointSecond = 0;

  constructor(
    private readonly usage: Pick<
      UsageService,
      'reserve' | 'release' | 'getUsageSummary'
    >,
    private readonly userId: string,
    private readonly tier: Tier,
    private readonly options: SttMeterOptions = {},
  ) {
    this.block = options.blockSeconds ?? 15;
    this.prefetch = options.prefetchSeconds ?? 5;
    this.now = options.now ?? (() => new Date());
    this.chargeForSeconds = options.chargeForSeconds ?? speechCharge;
  }

  /** Reserves the first block. Throws HTTP 402 when no second is affordable. */
  async start(): Promise<null> {
    if (this.options.sessionMeter) {
      const initial = this.chargeForSeconds(this.block);
      this.priceVersion = this.options.priceVersion
        ? await this.options.priceVersion
        : await this.options.sessionMeter.getPriceVersion(initial.sku);
      const at = this.now();
      const create = (seconds: number) =>
        this.options.sessionMeter!.createSessionHold(
          this.userId,
          this.tier,
          this.chargeForSeconds(seconds),
          'stt',
          at,
          this.priceVersion,
        );
      try {
        this.usageEventId = await create(this.block);
        this.add_(at, this.block);
      } catch (err) {
        if (!(err instanceof InsufficientBalanceException)) throw err;
        const { details } = err.getResponse() as {
          details: { balance_vnd: number; required_vnd: number };
        };
        const seconds = Math.min(
          this.block - 1,
          Math.floor((this.block * details.balance_vnd) / details.required_vnd),
        );
        if (seconds < 1) throw err;
        this.usageEventId = await create(seconds);
        this.add_(at, seconds);
      }
      return null;
    }
    if (!(await this.reserveNext())) {
      throw (
        this.lastBalanceError ??
        new InsufficientBalanceException({
          metric: METRIC,
          units: 1,
          requiredVnd: secondPriceVnd(this.chargeForSeconds(1).sku),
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

  get eventId(): string | undefined {
    return this.usageEventId;
  }

  /** Runs provider-side work (including Deepgram translations) in this session event. */
  runInSession<T>(work: () => Promise<T>): Promise<T> {
    if (!this.options.sessionMeter || !this.usageEventId) return work();
    return this.options.sessionMeter.runInSession(
      this.usageEventId,
      this.userId,
      this.tier,
      this.chargeForSeconds(1),
      'stt',
      work,
      this.priceVersion,
    );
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
    if (used > this.reserved) return false;
    this.bytes = nextBytes;
    if (this.options.sessionMeter && this.usageEventId) {
      const secondsToReserve = Math.max(
        0,
        Math.ceil(used + this.prefetch) - this.reserved,
      );
      if (!this.pending && !this.exhausted && secondsToReserve > 0) {
        this.pending = this.reserveSessionSeconds(secondsToReserve)
          .catch((err: unknown) => {
            this.exhausted = true;
            if (err instanceof InsufficientBalanceException) return;
            this.unavailable = true;
            this.logger.error(
              `Failed to reserve speech hold for ${this.userId}`,
              err instanceof Error ? err.stack : String(err),
            );
          })
          .finally(() => (this.pending = undefined));
      }
      const wholeSeconds = Math.floor(this.usedSeconds);
      if (wholeSeconds >= this.lastCheckpointSecond + 60) {
        this.lastCheckpointSecond = Math.floor(wholeSeconds / 60) * 60;
        void this.options.sessionMeter
          .recordSessionAudio(
            this.usageEventId,
            this.lastCheckpointSecond * 1000,
          )
          .catch((err: unknown) =>
            this.logger.error(
              `Failed to checkpoint speech audio for ${this.userId}`,
              err instanceof Error ? err.stack : String(err),
            ),
          );
      }
      return true;
    }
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
    if (this.options.sessionMeter && this.usageEventId) {
      await this.options.sessionMeter.recordSessionAudio(
        this.usageEventId,
        Math.ceil(this.usedSeconds * 1000),
      );
      await this.options.sessionMeter.settleSession(
        this.usageEventId,
        this.options.audioProvider,
      );
      return;
    }
    let unused = this.reserved - Math.ceil(this.usedSeconds);
    for (let i = this.blocks.length - 1; i >= 0 && unused > 0; i--) {
      const take = Math.min(unused, this.blocks[i].seconds);
      await this.usage.release(
        this.userId,
        this.chargeForSeconds(take),
        this.blocks[i].at,
      );
      unused -= take;
    }
  }

  private async reserveSessionSeconds(seconds: number): Promise<void> {
    if (!this.options.sessionMeter || !this.usageEventId) return;
    const at = this.now();
    await this.options.sessionMeter.increaseSessionHold(
      this.usageEventId,
      this.userId,
      this.tier,
      this.chargeForSeconds(seconds),
      at,
    );
    this.add_(at, seconds);
  }

  /** Reserves a full block, or a smaller block affordable by the wallet. */
  private async reserveNext(): Promise<boolean> {
    const at = this.now();
    try {
      await this.usage.reserve(
        this.userId,
        this.tier,
        this.chargeForSeconds(this.block),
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
      Math.floor(balanceVnd / secondPriceVnd(this.chargeForSeconds(1).sku)),
    );
    if (affordable <= 0) return false;
    try {
      await this.usage.reserve(
        this.userId,
        this.tier,
        this.chargeForSeconds(affordable),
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
