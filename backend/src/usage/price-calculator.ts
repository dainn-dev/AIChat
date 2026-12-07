import { DataSource } from 'typeorm';
import { Sku } from '../wallet/price-book';

export interface ShadowPriceDimensions {
  inputTokens: number;
  outputTokens: number;
  audioSeconds?: number;
  images?: number;
}

export interface PriceQuote {
  version: string;
  usdVndRate: number;
  chargeVnd: number;
}

/** Evaluate the active versioned VND price formula with dimensions actually metered. */
export async function quoteFromDatabase(
  dataSource: Pick<DataSource, 'query'>,
  sku: Sku,
  dimensions: ShadowPriceDimensions,
  version?: string,
): Promise<PriceQuote> {
  const rows = (await dataSource.query(
    `SELECT version, usd_vnd_rate, base_fee_vnd, min_fee_vnd,
            in_vnd_per_1k, out_vnd_per_1k, vnd_per_second, vnd_per_image
       FROM price_book
      WHERE sku = $1
        AND (($2::text IS NULL AND active_from <= now()) OR version = $2)
      ORDER BY active_from DESC, version DESC
      LIMIT 1`,
    [sku, version ?? null],
  )) as Array<{
    version: string;
    usd_vnd_rate: string | number;
    base_fee_vnd: string | number;
    min_fee_vnd: string | number;
    in_vnd_per_1k: string | number;
    out_vnd_per_1k: string | number;
    vnd_per_second: string | number;
    vnd_per_image: string | number;
  }>;
  const row = rows[0];
  if (!row) return { version: 'missing', usdVndRate: 26500, chargeVnd: 10 };
  const value =
    Number(row.base_fee_vnd) +
    (Math.max(0, dimensions.inputTokens) / 1000) * Number(row.in_vnd_per_1k) +
    (Math.max(0, dimensions.outputTokens) / 1000) * Number(row.out_vnd_per_1k) +
    Math.max(0, dimensions.audioSeconds ?? 0) * Number(row.vnd_per_second) +
    Math.max(0, dimensions.images ?? 0) * Number(row.vnd_per_image);
  return {
    version: row.version,
    usdVndRate: Number(row.usd_vnd_rate),
    chargeVnd: Math.max(Number(row.min_fee_vnd), Math.ceil(value)),
  };
}
