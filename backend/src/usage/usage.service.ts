import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Charge, PRICE_BOOK_VERSION, Sku } from '../wallet/price-book';
import { MeterRequest, UsageEventRow } from './meter.types';
import { estimatedInputTokens } from './usage-estimate';
import { UsageContext, UsageContextValue } from './usage-context';
import {
  quoteFromDatabase,
  type ShadowPriceDimensions,
} from './price-calculator';
import {
  SHADOW_MIN_FEE_VND,
  SHADOW_USD_VND_RATE,
  surfaceForSku,
} from './shadow-pricing';
import { WalletService } from '../wallet/wallet.service';
import { UsageSummary } from './dto/usage-summary';
import {
  METRIC_PERIOD,
  Tier,
  UsageMetric,
  UsagePeriod,
} from './usage.constants';

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const response = (error as { response?: { code?: unknown } }).response;
    if (typeof response?.code === 'string') return response.code;
  }
  return error instanceof Error ? error.name : 'UNKNOWN_ERROR';
}

export function utcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function periodKey(period: UsagePeriod, now: Date = new Date()): string {
  const day = utcDateKey(now);
  return period === 'month' ? `${day.slice(0, 7)}-01` : day;
}

export interface MetricUsage {
  used: number;
  limit: null;
  period: UsagePeriod;
}

@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);
  private readonly providerPrices = new Map<
    string,
    { input: number; output: number }
  >();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly wallet: WalletService,
    private readonly usageContext: UsageContext,
  ) {}

  limitFor(): null {
    return null;
  }

  async reserve(
    userId: string,
    _tier: Tier,
    charge: Charge,
    now = new Date(),
  ): Promise<void> {
    const { metric, units } = charge;
    const date = periodKey(METRIC_PERIOD[metric], now);
    await this.dataSource.transaction(async (manager) => {
      await this.wallet.charge(manager, userId, charge);
      await manager.query(
        `INSERT INTO usage_counters (user_id, metric, usage_date, count)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, metric, usage_date)
         DO UPDATE SET count = usage_counters.count + $4, updated_at = now()`,
        [userId, metric, date, units],
      );
    });
  }

  async release(
    userId: string,
    charge: Charge,
    now = new Date(),
  ): Promise<void> {
    const { metric, units } = charge;
    const date = periodKey(METRIC_PERIOD[metric], now);
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.wallet.refund(manager, userId, charge);
        await manager.query(
          `UPDATE usage_counters
              SET count = GREATEST(count - $4, 0), updated_at = now()
            WHERE user_id = $1 AND metric = $2 AND usage_date = $3`,
          [userId, metric, date, units],
        );
      });
    } catch (err) {
      this.logger.error(
        `Failed to refund ${metric} wallet reservation for user ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  /** Reserve a maximum estimate, then settle actual metered cost atomically. */
  async meter<T>(request: MeterRequest<T>): Promise<T> {
    const now = request.now ?? new Date();
    const eventId = randomUUID();
    const inputTokenEstimate = estimatedInputTokens(request.estimate.charsIn);
    const holdTtlMs = request.holdTtlMs ?? 300_000;
    const holdExpiresAt = new Date(now.getTime() + holdTtlMs);
    const snapshot = await this.getPriceSnapshot(request.charge.sku);
    const estimateQuote = await quoteFromDatabase(
      this.dataSource,
      request.charge.sku,
      {
        inputTokens: inputTokenEstimate,
        outputTokens: request.estimate.maxOutputTokens,
        audioSeconds: request.estimate.audioSeconds,
        images: request.estimate.images,
      },
      snapshot.version,
    );
    const holdVnd = Math.max(
      request.charge.units > 0 && request.estimate.audioSeconds
        ? request.charge.units *
            (await this.getPerSecondPrice(request.charge.sku, snapshot.version))
        : (request.charge.vnd ?? 0),
      estimateQuote.chargeVnd,
    );
    const heldCharge: Charge = { ...request.charge, vnd: holdVnd };

    await this.dataSource.transaction(async (manager) => {
      await this.wallet.hold(manager, request.userId, holdVnd, heldCharge);
      await manager.query(
        `INSERT INTO usage_events
           (id, user_id, created_at, sku, metric, units, surface, status,
            held_vnd, charged_vnd, shadow_charge_vnd, price_version,
            usd_vnd_rate, chars_in, images, hold_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'held', $8, 0, $9, $10,
                 $11, $12, $13, $14)`,
        [
          eventId,
          request.userId,
          now,
          request.charge.sku,
          request.charge.metric,
          request.charge.units,
          request.surface,
          holdVnd,
          SHADOW_MIN_FEE_VND,
          snapshot.version,
          snapshot.usdVndRate,
          request.estimate.charsIn,
          request.estimate.images ?? 0,
          holdExpiresAt,
        ],
      );
    });

    try {
      const result = await this.usageContext.run(
        eventId,
        request.work,
        snapshot.version,
      );
      await this.dataSource.transaction(async (manager) => {
        const raw = await manager.query(
          `SELECT id, user_id, sku, metric, units, status, held_vnd,
                  input_tokens, output_tokens, audio_ms, images, price_version,
                  provider_cost_micro_usd, input_tokens_measured
             FROM usage_events WHERE id = $1 FOR UPDATE`,
          [eventId],
        );
        const rows = (Array.isArray(raw?.[0]) ? raw[0] : raw) as Array<
          UsageEventRow & { input_tokens_measured: boolean }
        >;
        const event = rows[0];
        if (!event || event.status !== 'held') {
          throw new Error(`Usage event is no longer held: ${eventId}`);
        }
        const dimensions: ShadowPriceDimensions = {
          // Fall back once per operation, and only if no call reported an input count.
          inputTokens: event.input_tokens_measured
            ? Number(event.input_tokens)
            : inputTokenEstimate,
          outputTokens: Number(event.output_tokens),
          audioSeconds: Number(event.audio_ms) / 1000,
          images: Math.max(Number(event.images), request.estimate.images ?? 0),
        };
        const actual = await quoteFromDatabase(
          manager,
          request.charge.sku,
          dimensions,
          snapshot.version,
        );
        const chargedVnd = Math.min(holdVnd, actual.chargeVnd);
        const settledCharge: Charge = { ...request.charge, vnd: chargedVnd };
        await this.wallet.settleHold(
          manager,
          request.userId,
          holdVnd,
          chargedVnd,
          settledCharge,
          eventId,
          snapshot.version,
        );
        await manager.query(
          `INSERT INTO usage_counters (user_id, metric, usage_date, count)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, metric, usage_date)
           DO UPDATE SET count = usage_counters.count + $4, updated_at = now()`,
          [
            request.userId,
            request.charge.metric,
            periodKey(METRIC_PERIOD[request.charge.metric], now),
            request.charge.units,
          ],
        );
        const settled = await manager.query(
          `UPDATE usage_events
              SET status = 'settled', settled_at = now(), charged_vnd = $2,
                  shadow_charge_vnd = $3, output_tokens = $4,
                  provider_cost_micro_usd = $5::bigint + $6::bigint,
                  provider = COALESCE($7, provider),
                  model = COALESCE($8, model),
                  hold_expires_at = NULL
            WHERE id = $1 AND status = 'held'
            RETURNING id`,
          [
            eventId,
            chargedVnd,
            actual.chargeVnd,
            dimensions.outputTokens,
            event.provider_cost_micro_usd,
            request.audioProvider
              ? Math.round(
                  await this.providerAudioCostMicroUsd(
                    request.audioProvider.provider,
                    request.audioProvider.model,
                    dimensions.audioSeconds ?? 0,
                    snapshot.version,
                  ),
                )
              : 0,
            request.audioProvider?.provider ?? null,
            request.audioProvider?.model ?? null,
          ],
        );
        const settledRows = Array.isArray(settled?.[0]) ? settled[0] : settled;
        if (!Array.isArray(settledRows) || settledRows.length !== 1) {
          throw new Error(`Failed to settle usage event: ${eventId}`);
        }
      });
      return result;
    } catch (err) {
      await this.releaseHeldRequest(
        eventId,
        request.userId,
        holdVnd,
        errorCode(err),
      );
      throw err;
    }
  }

  async getPriceVersion(sku: Sku): Promise<string> {
    return (await this.getPriceSnapshot(sku)).version;
  }

  private async getPriceSnapshotForVersion(
    sku: Sku,
    version: string,
  ): Promise<{ version: string; usdVndRate: number }> {
    const rows = (await this.dataSource.query(
      `SELECT version, usd_vnd_rate FROM price_book WHERE sku = $1 AND version = $2 LIMIT 1`,
      [sku, version],
    )) as Array<{ version: string; usd_vnd_rate: string | number }>;
    if (!rows[0])
      throw new Error(`Price version ${version} missing for ${sku}`);
    return {
      version: rows[0].version,
      usdVndRate: Number(rows[0].usd_vnd_rate),
    };
  }

  private async getPriceSnapshot(
    sku: Sku,
  ): Promise<{ version: string; usdVndRate: number }> {
    const rows = (await this.dataSource.query(
      `SELECT version, usd_vnd_rate FROM price_book WHERE sku = $1 AND active_from <= now() ORDER BY active_from DESC, version DESC LIMIT 1`,
      [sku],
    )) as Array<{ version: string; usd_vnd_rate: string | number }>;
    return {
      version: rows[0]?.version ?? PRICE_BOOK_VERSION,
      usdVndRate: Number(rows[0]?.usd_vnd_rate ?? SHADOW_USD_VND_RATE),
    };
  }

  private async getPerSecondPrice(sku: Sku, version: string): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT vnd_per_second FROM price_book WHERE sku = $1 AND version = $2 LIMIT 1`,
      [sku, version],
    )) as Array<{ vnd_per_second: string | number }>;
    return Number(rows[0]?.vnd_per_second ?? 0);
  }

  private async loadUsageEvent(eventId: string): Promise<UsageEventRow> {
    const rows = (await this.dataSource.query(
      `SELECT id, user_id, sku, metric, units, status, held_vnd,
              input_tokens, output_tokens, audio_ms, images, price_version,
              provider_cost_micro_usd
         FROM usage_events WHERE id = $1`,
      [eventId],
    )) as UsageEventRow[];
    if (!rows[0]) throw new Error(`Usage event not found: ${eventId}`);
    return rows[0];
  }

  private async releaseHeldRequest(
    eventId: string,
    userId: string,
    heldVnd: number,
    code: string,
  ): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        const result = await manager.query(
          `SELECT status FROM usage_events WHERE id = $1 FOR UPDATE`,
          [eventId],
        );
        const rows = (
          Array.isArray(result?.[0]) ? result[0] : result
        ) as Array<{ status: string }>;
        if (!rows[0] || rows[0].status !== 'held') return;
        await this.wallet.releaseHold(manager, userId, heldVnd);
        await manager.query(
          `UPDATE usage_events SET status = 'released', settled_at = now(),
                  charged_vnd = 0, hold_expires_at = NULL, error_code = $2
            WHERE id = $1`,
          [eventId, code],
        );
      });
    } catch (err) {
      this.logger.error(
        `Failed to release usage hold for ${userId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  currentSession(): UsageContextValue['session'] {
    return this.usageContext.current()?.session;
  }

  async runInSession<T>(
    eventId: string,
    userId: string,
    tier: Tier,
    charge: Charge,
    surface: string,
    work: () => Promise<T>,
    priceVersion?: string,
  ): Promise<T> {
    return this.usageContext.runSession(
      {
        usageEventId: eventId,
        priceVersion: priceVersion ?? (await this.getPriceVersion(charge.sku)),
        session: { userId, tier, charge, surface, usageService: this },
      },
      work,
    );
  }

  async createSessionHold(
    userId: string,
    tier: Tier,
    charge: Charge,
    surface: string,
    now = new Date(),
    priceVersion?: string,
  ): Promise<string> {
    const id = randomUUID();
    const snapshot = priceVersion
      ? await this.getPriceSnapshotForVersion(charge.sku, priceVersion)
      : await this.getPriceSnapshot(charge.sku);
    const seconds = Math.max(0, charge.units);
    const initialQuote = await quoteFromDatabase(
      this.dataSource,
      charge.sku,
      { inputTokens: 0, outputTokens: 0, audioSeconds: seconds },
      snapshot.version,
    );
    const holdVnd = Math.max(charge.vnd, initialQuote.chargeVnd);
    const heldCharge: Charge = { ...charge, vnd: holdVnd };
    await this.dataSource.transaction(async (manager) => {
      await this.wallet.hold(manager, userId, holdVnd, heldCharge);
      await manager.query(
        `INSERT INTO usage_events
           (id, user_id, created_at, sku, metric, units, surface, status,
            held_vnd, charged_vnd, shadow_charge_vnd, price_version,
            usd_vnd_rate, hold_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'held', $8, 0, $9, $10, $11, $12)`,
        [
          id,
          userId,
          now,
          charge.sku,
          charge.metric,
          charge.units,
          surface,
          holdVnd,
          SHADOW_MIN_FEE_VND,
          snapshot.version,
          snapshot.usdVndRate,
          new Date(now.getTime() + 120_000),
        ],
      );
    });
    void tier;
    return id;
  }

  async increaseSessionHold(
    eventId: string,
    userId: string,
    tier: Tier,
    charge: Charge,
    now = new Date(),
  ): Promise<void> {
    if (charge.units < 0) return;
    await this.dataSource.transaction(async (manager) => {
      const raw = await manager.query(
        `SELECT id, user_id, sku, units, status, held_vnd, input_tokens,
                output_tokens, audio_ms, images, price_version
           FROM usage_events WHERE id = $1 FOR UPDATE`,
        [eventId],
      );
      const rows = (Array.isArray(raw?.[0]) ? raw[0] : raw) as UsageEventRow[];
      const event = rows[0];
      if (!event || event.status !== 'held' || event.user_id !== userId) {
        throw new Error(`Active usage session not found: ${eventId}`);
      }
      const extraQuote = await quoteFromDatabase(
        manager,
        charge.sku,
        {
          inputTokens: Number(event.input_tokens),
          outputTokens: Number(event.output_tokens),
          audioSeconds:
            Math.max(Number(event.audio_ms) / 1000, Number(event.units)) +
            charge.units,
          images: Number(event.images),
        },
        event.price_version,
      );
      const additionalVnd = Math.max(
        0,
        extraQuote.chargeVnd - Number(event.held_vnd),
      );
      const heldCharge: Charge = { ...charge, vnd: additionalVnd };
      if (additionalVnd > 0) {
        await this.wallet.hold(manager, userId, additionalVnd, heldCharge);
      }
      const updated = await manager.query(
        `UPDATE usage_events
            SET held_vnd = held_vnd + $2,
                units = units + $3,
                hold_expires_at = $4
          WHERE id = $1 AND status = 'held'
          RETURNING id`,
        [
          eventId,
          additionalVnd,
          charge.units,
          new Date(now.getTime() + 120_000),
        ],
      );
      const updatedRows = Array.isArray(updated?.[0]) ? updated[0] : updated;
      if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
        throw new Error(`Failed to extend usage session: ${eventId}`);
      }
    });
    void tier;
  }

  async recordSessionAudio(eventId: string, audioMs: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE usage_events SET audio_ms = GREATEST(audio_ms, $2)
        WHERE id = $1 AND status = 'held'`,
      [eventId, Math.max(0, Math.round(audioMs))],
    );
  }

  async settleSession(
    eventId: string,
    audioProvider?: { provider: string; model: string },
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const raw = await manager.query(
        `SELECT id, user_id, sku, metric, units, status, held_vnd,
                input_tokens, output_tokens, audio_ms, images, price_version,
                provider_cost_micro_usd
           FROM usage_events WHERE id = $1 FOR UPDATE`,
        [eventId],
      );
      const rows = (Array.isArray(raw?.[0]) ? raw[0] : raw) as UsageEventRow[];
      const event = rows[0];
      if (!event || event.status !== 'held') return;
      const heldVnd = Number(event.held_vnd);
      const audioSeconds = Number(event.audio_ms) / 1000;
      if (audioSeconds === 0) {
        await this.wallet.releaseHold(manager, event.user_id, heldVnd);
        await manager.query(
          `UPDATE usage_events SET status = 'released', settled_at = now(),
              units = 0, charged_vnd = 0, shadow_charge_vnd = 0, hold_expires_at = NULL
            WHERE id = $1`,
          [event.id],
        );
        return;
      }
      const quote = await quoteFromDatabase(
        manager,
        event.sku,
        {
          inputTokens: Number(event.input_tokens),
          outputTokens: Number(event.output_tokens),
          audioSeconds,
          images: Number(event.images),
        },
        event.price_version,
      );
      const chargedVnd = Math.min(heldVnd, quote.chargeVnd);
      const audioProviderCost =
        audioProvider && Number(event.provider_cost_micro_usd) === 0
          ? await this.providerAudioCostMicroUsd(
              audioProvider.provider,
              audioProvider.model,
              audioSeconds,
              event.price_version,
            )
          : 0;
      await this.wallet.settleHold(
        manager,
        event.user_id,
        heldVnd,
        chargedVnd,
        {
          sku: event.sku,
          metric: event.metric as UsageMetric,
          units: Math.max(1, Math.ceil(audioSeconds)),
          vnd: chargedVnd,
        },
        event.id,
        event.price_version,
      );
      await manager.query(
        `INSERT INTO usage_counters (user_id, metric, usage_date, count)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, metric, usage_date)
         DO UPDATE SET count = usage_counters.count + $4, updated_at = now()`,
        [
          event.user_id,
          event.metric,
          periodKey(METRIC_PERIOD[event.metric as UsageMetric], new Date()),
          Math.max(1, Math.ceil(audioSeconds)),
        ],
      );
      await manager.query(
        `UPDATE usage_events SET status = 'settled', settled_at = now(),
                  charged_vnd = $2, shadow_charge_vnd = $3,
                units = $7,
                provider_cost_micro_usd = provider_cost_micro_usd + $4,
                provider = COALESCE($5, provider),
                model = COALESCE($6, model),
                hold_expires_at = NULL
            WHERE id = $1 AND status = 'held'`,
        [
          event.id,
          chargedVnd,
          quote.chargeVnd,
          Math.round(audioProviderCost),
          audioProvider?.provider ?? null,
          audioProvider?.model ?? null,
          Math.max(1, Math.ceil(audioSeconds)),
        ],
      );
    });
  }

  /** Shadow-only event wrapper. Existing customer price and wallet behavior are preserved. */
  async runWithCharge<T>(
    userId: string,
    tier: Tier,
    charge: Charge,
    work: () => Promise<T>,
    now: Date = new Date(),
    metadata: {
      surface?: string;
      charsIn?: number;
      images?: number;
      priceVersion?: string;
      usdVndRate?: number;
    } = {},
  ): Promise<T> {
    const eventId = randomUUID();
    let eventCreated = false;
    try {
      await this.createShadowEvent(
        eventId,
        userId,
        charge,
        metadata.surface ?? surfaceForSku(charge.sku),
        Math.max(0, Math.floor(metadata.charsIn ?? 0)),
        Math.max(0, Math.floor(metadata.images ?? 0)),
        now,
      );
      eventCreated = true;
      if (metadata.priceVersion) {
        await this.dataSource.query(
          `UPDATE usage_events SET price_version = $2, usd_vnd_rate = $3 WHERE id = $1`,
          [
            eventId,
            metadata.priceVersion,
            metadata.usdVndRate ?? SHADOW_USD_VND_RATE,
          ],
        );
      }
    } catch (err) {
      this.logShadowFailure('create', userId, err);
    }

    let reserved = false;
    try {
      await this.reserve(userId, tier, charge, now);
      reserved = true;
      const result = await this.usageContext.run(eventId, work);
      if (eventCreated) {
        let dimensions: ShadowPriceDimensions = {
          inputTokens: 0,
          outputTokens: 0,
          images: metadata.images ?? 0,
        };
        try {
          dimensions = await this.shadowDimensions(
            eventId,
            metadata.images ?? 0,
          );
        } catch (err) {
          this.logShadowFailure('load dimensions for', userId, err);
        }
        await this.updateShadowEvent(
          eventId,
          'settled',
          charge.vnd,
          now,
          userId,
          undefined,
          dimensions,
          charge.sku,
        );
      }
      return result;
    } catch (err) {
      if (reserved) await this.release(userId, charge, now);
      if (eventCreated) {
        await this.updateShadowEvent(
          eventId,
          'released',
          0,
          now,
          userId,
          errorCode(err),
        );
      }
      throw err;
    }
  }

  /** Increment aggregate provider metrics within the current operation's event. */
  async recordProviderUsage(input: {
    tokensIn: number | null;
    tokensOut: number;
    costMicroUsd: number;
    provider: string;
    model: string;
    errorCode?: string;
  }): Promise<void> {
    const context = this.usageContext.current();
    const eventId = context?.usageEventId;
    if (!eventId) return;
    try {
      await this.dataSource.query(
        `UPDATE usage_events
            SET input_tokens = input_tokens + COALESCE($2::bigint, 0),
                input_tokens_measured = input_tokens_measured OR $2 IS NOT NULL,
                output_tokens = output_tokens + $3,
                provider_calls = provider_calls + 1,
                provider_cost_micro_usd = provider_cost_micro_usd + $4,
                provider = $5,
                model = $6,
                error_code = COALESCE($7, error_code)
          WHERE id = $1`,
        [
          eventId,
          input.tokensIn === null
            ? null
            : Math.max(0, Math.round(input.tokensIn)),
          Math.max(0, Math.round(input.tokensOut)),
          Math.max(0, Math.round(input.costMicroUsd)),
          input.provider,
          input.model,
          input.errorCode ?? null,
        ],
      );
      if (context.session && (input.tokensIn ?? 0) + input.tokensOut > 0) {
        const event = await this.loadUsageEvent(eventId);
        const quote = await quoteFromDatabase(
          this.dataSource,
          context.session.charge.sku,
          {
            inputTokens: Number(event.input_tokens),
            outputTokens: Number(event.output_tokens),
            audioSeconds: Number(event.audio_ms) / 1000,
            images: Number(event.images),
          },
          event.price_version,
        );
        const extraHold = Math.max(0, quote.chargeVnd - Number(event.held_vnd));
        if (extraHold > 0) {
          await this.increaseSessionHold(
            eventId,
            context.session.userId,
            context.session.tier,
            {
              ...context.session.charge,
              units: 0,
              vnd: 0,
            },
          );
        }
      }
    } catch (err) {
      this.logShadowFailure('record provider usage in', eventId, err);
    }
  }

  private async shadowDimensions(
    eventId: string,
    images: number,
  ): Promise<ShadowPriceDimensions> {
    const rows = (await this.dataSource.query(
      `SELECT input_tokens, output_tokens, audio_ms, images
         FROM usage_events WHERE id = $1`,
      [eventId],
    )) as Array<{
      input_tokens: string | number;
      output_tokens: string | number;
      audio_ms: string | number;
      images: number;
    }>;
    const row = rows[0];
    return {
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      audioSeconds: Number(row?.audio_ms ?? 0) / 1000,
      images: Math.max(images, Number(row?.images ?? 0)),
    };
  }

  private async createShadowEvent(
    id: string,
    userId: string,
    charge: Charge,
    surface: string,
    charsIn: number,
    images: number,
    now: Date,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO usage_events
         (id, user_id, created_at, sku, surface, status, held_vnd,
          charged_vnd, shadow_charge_vnd, price_version, usd_vnd_rate,
          chars_in, images)
       VALUES ($1, $2, $3, $4, $5, 'held', $6, 0, $7, $8, $9, $10, $11)`,
      [
        id,
        userId,
        now,
        charge.sku,
        surface,
        charge.vnd,
        SHADOW_MIN_FEE_VND,
        PRICE_BOOK_VERSION,
        SHADOW_USD_VND_RATE,
        charsIn,
        images,
      ],
    );
  }

  private async updateShadowEvent(
    id: string,
    status: 'settled' | 'released',
    chargedVnd: number,
    now: Date,
    userId: string,
    error?: string,
    dimensions?: ShadowPriceDimensions,
    sku?: Charge['sku'],
  ): Promise<void> {
    try {
      const quote =
        status === 'settled' && dimensions && sku
          ? await quoteFromDatabase(this.dataSource, sku, dimensions)
          : {
              chargeVnd: 0,
              version: PRICE_BOOK_VERSION,
              usdVndRate: SHADOW_USD_VND_RATE,
            };
      await this.dataSource.query(
        `UPDATE usage_events
            SET status = $2, settled_at = $3, charged_vnd = $4,
                shadow_charge_vnd = CASE WHEN $2 = 'settled' THEN $5 ELSE 0 END,
                price_version = CASE WHEN $2 = 'settled' THEN $7 ELSE price_version END,
                usd_vnd_rate = CASE WHEN $2 = 'settled' THEN $8 ELSE usd_vnd_rate END,
                error_code = $6
          WHERE id = $1`,
        [
          id,
          status,
          now,
          chargedVnd,
          quote.chargeVnd,
          error ?? null,
          quote.version,
          quote.usdVndRate,
        ],
      );
    } catch (err) {
      this.logShadowFailure('update', userId, err);
    }
  }

  private logShadowFailure(
    operation: string,
    subject: string,
    err: unknown,
  ): void {
    this.logger.error(
      `Failed to ${operation} shadow usage event for ${subject}`,
      err instanceof Error ? err.stack : String(err),
    );
  }

  async providerAudioCostMicroUsd(
    provider: string,
    model: string,
    audioSeconds: number,
    version?: string,
  ): Promise<number> {
    const params = version ? [version, provider, model] : [provider, model];
    const rows = (await this.dataSource.query(
      version
        ? `SELECT audio_usd_per_hour
             FROM provider_prices
            WHERE version = $1 AND provider = $2 AND model = $3
            LIMIT 1`
        : `SELECT audio_usd_per_hour
             FROM provider_prices
            WHERE provider IN ($1, 'openai-compatible') AND model IN ($2, 'default')
            ORDER BY (provider = $1) DESC, (model = $2) DESC, active_from DESC
            LIMIT 1`,
      params,
    )) as Array<{ audio_usd_per_hour: number | string }>;
    return (
      (Math.max(0, audioSeconds) / 3600) *
      Number(rows[0]?.audio_usd_per_hour ?? 0) *
      1_000_000
    );
  }

  async providerCostMicroUsd(
    provider: string,
    model: string,
    tokensIn: number,
    tokensOut: number,
    version?: string,
  ): Promise<number> {
    const key = `${version ?? 'active'}:${provider}:${model}`;
    const cached = this.providerPrices.get(key);
    if (cached) {
      return (
        Math.max(0, tokensIn) * cached.input +
        Math.max(0, tokensOut) * cached.output
      );
    }
    const rows = (await this.dataSource.query(
      version
        ? `SELECT input_usd_per_million, output_usd_per_million
             FROM provider_prices
            WHERE version = $1 AND provider IN ($2, 'openai-compatible')
              AND model IN ($3, 'default')
            ORDER BY (provider = $2) DESC, (model = $3) DESC
            LIMIT 1`
        : `SELECT input_usd_per_million, output_usd_per_million
             FROM provider_prices
            WHERE provider IN ($1, 'openai-compatible') AND model IN ($2, 'default')
            ORDER BY (provider = $1) DESC, (model = $2) DESC, active_from DESC
            LIMIT 1`,
      version ? [version, provider, model] : [provider, model],
    )) as Array<{
      input_usd_per_million: number | string;
      output_usd_per_million: number | string;
    }>;
    const row = rows[0];
    if (!row) {
      this.providerPrices.set(key, { input: 0, output: 0 });
      return 0;
    }
    const price = {
      input: Number(row.input_usd_per_million),
      output: Number(row.output_usd_per_million),
    };
    this.providerPrices.set(key, price);
    return (
      Math.max(0, tokensIn) * price.input +
      Math.max(0, tokensOut) * price.output
    );
  }

  async recordSpend(
    userId: string,
    microUsd: number,
    now = new Date(),
  ): Promise<void> {
    if (!Number.isFinite(microUsd) || microUsd <= 0) return;
    const amount = Math.round(microUsd);
    const date = utcDateKey(now);
    await this.dataSource.query(
      `INSERT INTO spend_counters (user_id, usage_date, spent_micro_usd)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, usage_date)
       DO UPDATE SET spent_micro_usd = spend_counters.spent_micro_usd + $3,
                     updated_at = now()`,
      [userId, date, amount],
    );
  }

  async getSpentMicroUsd(userId: string, now = new Date()): Promise<number> {
    const date = utcDateKey(now);
    const rows = (await this.dataSource.query(
      `SELECT spent_micro_usd FROM spend_counters
        WHERE user_id = $1 AND usage_date = $2`,
      [userId, date],
    )) as Array<{ spent_micro_usd: string }>;
    return Number(rows[0]?.spent_micro_usd ?? 0);
  }

  async getPublicPriceBook(): Promise<{
    version: string;
    prices: Array<{
      sku: Sku;
      unit: 'request' | 'second';
      base_vnd: number;
      per_block_vnd: number;
      block_chars: number;
      min_fee_vnd: number;
      input_vnd_per_1k: number;
      output_vnd_per_1k: number;
      vnd_per_second: number;
      vnd_per_image: number;
    }>;
  }> {
    const versions = (await this.dataSource.query(
      `SELECT version
         FROM price_book
        WHERE active_from <= now()
        GROUP BY version
        ORDER BY MAX(active_from) DESC, version DESC
        LIMIT 1`,
    )) as Array<{ version: string }>;
    const version = versions[0]?.version ?? PRICE_BOOK_VERSION;
    const rows = (await this.dataSource.query(
      `SELECT sku, base_fee_vnd, min_fee_vnd, in_vnd_per_1k,
              out_vnd_per_1k, vnd_per_second, vnd_per_image
         FROM price_book
        WHERE version = $1
        ORDER BY sku`,
      [version],
    )) as Array<{
      sku: Sku;
      base_fee_vnd: number | string;
      min_fee_vnd: number | string;
      in_vnd_per_1k: number | string;
      out_vnd_per_1k: number | string;
      vnd_per_second: number | string;
      vnd_per_image: number | string;
    }>;
    return {
      version,
      prices: rows.map((row) => ({
        sku: row.sku,
        unit: Number(row.vnd_per_second) > 0 ? 'second' : 'request',
        base_vnd: Number(row.base_fee_vnd),
        per_block_vnd: 0,
        block_chars: 0,
        min_fee_vnd: Number(row.min_fee_vnd),
        input_vnd_per_1k: Number(row.in_vnd_per_1k),
        output_vnd_per_1k: Number(row.out_vnd_per_1k),
        vnd_per_second: Number(row.vnd_per_second),
        vnd_per_image: Number(row.vnd_per_image),
      })),
    };
  }

  async getUsageSummary(
    userId: string,
    _tier: Tier,
    now = new Date(),
  ): Promise<UsageSummary> {
    const day = periodKey('day', now);
    const month = periodKey('month', now);
    const [rows, balanceVnd, latest] = await Promise.all([
      this.dataSource.query(
        `SELECT metric, usage_date::text AS usage_date, count FROM usage_counters
          WHERE user_id = $1 AND usage_date IN ($2, $3)`,
        [userId, day, month],
      ) as Promise<
        Array<{ metric: string; usage_date: string | Date; count: number }>
      >,
      this.wallet.balance(userId),
      this.dataSource.query(
        `SELECT charged_vnd FROM usage_events
          WHERE user_id = $1 AND status = 'settled'
          ORDER BY settled_at DESC LIMIT 1`,
        [userId],
      ) as Promise<Array<{ charged_vnd: number | string }>>,
    ]);
    const dateOf = (value: string | Date | undefined) =>
      value === undefined
        ? undefined
        : typeof value === 'string'
          ? value.slice(0, 10)
          : utcDateKey(value);
    const used = (metric: UsageMetric): number => {
      const key = METRIC_PERIOD[metric] === 'month' ? month : day;
      const row = rows.find(
        (candidate) =>
          candidate.metric === metric &&
          (dateOf(candidate.usage_date) ?? key) === key,
      );
      return Number(row?.count ?? 0);
    };
    const metrics = Object.fromEntries(
      Object.values(UsageMetric).map((metric) => [
        metric,
        { used: used(metric), limit: null, period: METRIC_PERIOD[metric] },
      ]),
    ) as Record<UsageMetric, MetricUsage>;
    return {
      replies_used: used(UsageMetric.Reply),
      replies_limit: null,
      screenshots_used: used(UsageMetric.Screenshot),
      screenshots_limit: null,
      wallet: { currency: 'VND', balance_vnd: balanceVnd },
      last_charge_vnd: latest[0] ? Number(latest[0].charged_vnd) : 0,
      metrics,
    };
  }
}
