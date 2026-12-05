import { DataSource } from 'typeorm';
import { PRICE_BOOK_VERSION } from '../wallet/price-book';
import { SHADOW_USD_VND_RATE } from './shadow-pricing';

export interface ShadowSkuReportRow {
  sku: string;
  request_count: number;
  average_input_tokens: number;
  average_output_tokens: number;
  provider_cost_micro_usd: number;
  charged_vnd: number;
  shadow_charge_vnd: number;
  price_variance_vnd: number;
  margin_ratio: number | null;
}

/** Internal-only shadow aggregation; it never returns user content. */
export async function shadowUsageReport(
  dataSource: Pick<DataSource, 'query'>,
  days = 14,
): Promise<ShadowSkuReportRow[]> {
  const safeDays = Math.min(365, Math.max(1, Math.floor(days)));
  const rows = (await dataSource.query(
    `SELECT sku,
            COUNT(*)::integer AS request_count,
            ROUND(AVG(input_tokens))::integer AS average_input_tokens,
            ROUND(AVG(output_tokens))::integer AS average_output_tokens,
            SUM(provider_cost_micro_usd)::bigint AS provider_cost_micro_usd,
            SUM(charged_vnd)::bigint AS charged_vnd,
            SUM(shadow_charge_vnd)::bigint AS shadow_charge_vnd,
            SUM(charged_vnd - shadow_charge_vnd)::bigint AS price_variance_vnd,
            CASE WHEN SUM(provider_cost_micro_usd) > 0
              THEN ROUND(
                SUM(shadow_charge_vnd)::numeric /
                (SUM(provider_cost_micro_usd)::numeric * MAX(usd_vnd_rate) / 1000000),
                3
              )
              ELSE NULL
            END AS margin_ratio
       FROM usage_events
      WHERE created_at >= now() - ($1::integer * interval '1 day')
      GROUP BY sku
      ORDER BY sku`,
    [safeDays],
  )) as Array<Record<string, string | number | null>>;
  return rows.map((row) => ({
    sku: String(row.sku),
    request_count: Number(row.request_count),
    average_input_tokens: Number(row.average_input_tokens ?? 0),
    average_output_tokens: Number(row.average_output_tokens ?? 0),
    provider_cost_micro_usd: Number(row.provider_cost_micro_usd ?? 0),
    charged_vnd: Number(row.charged_vnd ?? 0),
    shadow_charge_vnd: Number(row.shadow_charge_vnd ?? 0),
    price_variance_vnd: Number(row.price_variance_vnd ?? 0),
    margin_ratio: row.margin_ratio === null ? null : Number(row.margin_ratio),
  }));
}

export async function seedProviderPriceDefaults(
  dataSource: Pick<DataSource, 'query'>,
  llmPrices: Record<string, [number, number]>,
  sttPricePerHourUsd: number,
  priceVersion = PRICE_BOOK_VERSION,
): Promise<void> {
  const pairs = Object.entries(llmPrices);
  for (const [model, prices] of pairs) {
    await dataSource.query(
      `INSERT INTO provider_prices
         (version, provider, model, input_usd_per_million, output_usd_per_million)
       VALUES ($1, 'openai-compatible', $2, $3, $4)
       ON CONFLICT (version, provider, model) DO NOTHING`,
      [priceVersion, model, prices[0], prices[1]],
    );
  }
  if (sttPricePerHourUsd > 0) {
    await dataSource.query(
      `INSERT INTO provider_prices
         (version, provider, model, audio_usd_per_hour)
       VALUES ($1, 'soniox', 'default', $2)
       ON CONFLICT (version, provider, model) DO NOTHING`,
      [priceVersion, sttPricePerHourUsd],
    );
  }
  await dataSource.query(
    `INSERT INTO price_book
       (version, sku, usd_vnd_rate, base_fee_vnd, min_fee_vnd, in_vnd_per_1k,
        out_vnd_per_1k, vnd_per_second, vnd_per_image)
     SELECT $1, pb.sku, pb.usd_vnd_rate, pb.base_fee_vnd, pb.min_fee_vnd,
            pb.in_vnd_per_1k, pb.out_vnd_per_1k, pb.vnd_per_second, pb.vnd_per_image
       FROM price_book pb
      WHERE pb.version = $2
     ON CONFLICT (version, sku) DO NOTHING`,
    [priceVersion, PRICE_BOOK_VERSION],
  );
}

export const SHADOW_DEFAULTS = {
  legacyPriceVersion: PRICE_BOOK_VERSION,
  rate: SHADOW_USD_VND_RATE,
};
