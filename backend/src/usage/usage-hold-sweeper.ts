import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { WalletService } from '../wallet/wallet.service';
import { UsageEventRow } from './meter.types';
import { METRIC_PERIOD, UsageMetric } from './usage.constants';
import { periodKey } from './usage.service';
import { quoteFromDatabase } from './price-calculator';

/** Recovers wallet holds left behind when a process dies during provider work. */
@Injectable()
export class UsageHoldSweeper {
  private readonly logger = new Logger(UsageHoldSweeper.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly wallet: WalletService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(now = new Date()): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT id FROM usage_events
        WHERE status = 'held' AND hold_expires_at <= $1
        ORDER BY hold_expires_at
        LIMIT 100`,
      [now],
    )) as Array<{ id: string }>;
    let recovered = 0;
    for (const row of rows) {
      if (await this.recover(row.id, now)) recovered++;
    }
    return recovered;
  }

  private async recover(eventId: string, now: Date): Promise<boolean> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const raw = await manager.query(
          `SELECT id, user_id, sku, metric, units, status, held_vnd,
                  input_tokens, output_tokens, audio_ms, images,
                  provider_cost_micro_usd, price_version, provider, model
             FROM usage_events
            WHERE id = $1 AND status = 'held' AND hold_expires_at <= $2
            FOR UPDATE`,
          [eventId, now],
        );
        const rows = (
          Array.isArray(raw?.[0]) ? raw[0] : raw
        ) as UsageEventRow[];
        const event = rows[0];
        if (!event || event.status !== 'held') return false;
        const heldVnd = Number(event.held_vnd);
        const audioSeconds = Number(event.audio_ms) / 1000;
        if (audioSeconds <= 0) {
          await this.wallet.releaseHold(manager, event.user_id, heldVnd);
          await manager.query(
            `UPDATE usage_events SET status = 'expired', settled_at = now(),
                    charged_vnd = 0, shadow_charge_vnd = 0,
                    hold_expires_at = NULL, error_code = 'HOLD_EXPIRED'
              WHERE id = $1`,
            [event.id],
          );
          return true;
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
        const units = Math.max(1, Math.ceil(audioSeconds));
        const metric = event.metric as UsageMetric;
        const metricPeriod = METRIC_PERIOD[metric];
        const providerCost =
          event.provider && event.model
            ? await this.providerAudioCostMicroUsd(
                event.provider,
                event.model,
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
            units,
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
          [event.user_id, event.metric, periodKey(metricPeriod, now), units],
        );
        await manager.query(
          `UPDATE usage_events SET status = 'expired', settled_at = now(),
                  charged_vnd = $2, shadow_charge_vnd = $3, units = $4,
                  provider_cost_micro_usd = provider_cost_micro_usd + $5,
                  provider = COALESCE($6, provider),
                  model = COALESCE($7, model),
                  hold_expires_at = NULL, error_code = 'HOLD_EXPIRED'
            WHERE id = $1`,
          [
            event.id,
            chargedVnd,
            quote.chargeVnd,
            units,
            Math.round(providerCost),
            event.provider,
            event.model,
          ],
        );
        return true;
      });
    } catch (err) {
      this.logger.error(
        `Failed to recover expired usage hold ${eventId}`,
        err instanceof Error ? err.stack : String(err),
      );
      return false;
    }
  }

  private async providerAudioCostMicroUsd(
    provider: string,
    model: string,
    audioSeconds: number,
    version: string,
  ): Promise<number> {
    const rows = (await this.dataSource.query(
      `SELECT audio_usd_per_hour
         FROM provider_prices
        WHERE version = $1 AND provider = $2 AND model = $3
        LIMIT 1`,
      [version, provider, model],
    )) as Array<{ audio_usd_per_hour: string | number }>;
    return (
      (Math.max(0, audioSeconds) / 3600) *
      Number(rows[0]?.audio_usd_per_hour ?? 0) *
      1_000_000
    );
  }
}
