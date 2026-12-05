import { DataSource } from 'typeorm';

export interface DailyBillingReportRow {
  dimension: 'sku' | 'user';
  key: string;
  request_count: number;
  revenue_vnd: number;
  provider_cost_micro_usd: number;
  provider_cost_vnd: number;
  margin_ratio: number | null;
  alert: boolean;
}

/** Daily revenue/cost reconciliation without request content or customer PII. */
export async function dailyBillingReport(
  dataSource: Pick<DataSource, 'query'>,
  day: string,
): Promise<DailyBillingReportRow[]> {
  const rows = (await dataSource.query(
    `WITH events AS (
       SELECT user_id, sku, charged_vnd, provider_cost_micro_usd, usd_vnd_rate
         FROM usage_events
        WHERE created_at >= $1::date AND created_at < ($1::date + interval '1 day')
          AND status IN ('settled', 'expired')
     ), grouped AS (
       SELECT 'sku'::text AS dimension, sku AS key, COUNT(*)::integer AS request_count,
              SUM(charged_vnd)::bigint AS revenue_vnd,
              SUM(provider_cost_micro_usd)::bigint AS provider_cost_micro_usd,
              CEIL(SUM(provider_cost_micro_usd * usd_vnd_rate) / 1000000)::bigint AS provider_cost_vnd
         FROM events GROUP BY sku
       UNION ALL
       SELECT 'user'::text, user_id::text, COUNT(*)::integer,
              SUM(charged_vnd)::bigint, SUM(provider_cost_micro_usd)::bigint,
              CEIL(SUM(provider_cost_micro_usd * usd_vnd_rate) / 1000000)::bigint
         FROM events GROUP BY user_id
     )
     SELECT *, CASE WHEN provider_cost_vnd > 0
                    THEN ROUND(revenue_vnd::numeric / provider_cost_vnd, 3)
                    ELSE NULL END AS margin_ratio
       FROM grouped ORDER BY dimension, key`,
    [day],
  )) as Array<Record<string, string | number | null>>;
  return rows.map((row) => {
    const ratio = row.margin_ratio === null ? null : Number(row.margin_ratio);
    const providerCostVnd = Number(row.provider_cost_vnd ?? 0);
    const dimension = String(row.dimension) as 'sku' | 'user';
    return {
      dimension,
      key: String(row.key),
      request_count: Number(row.request_count),
      revenue_vnd: Number(row.revenue_vnd ?? 0),
      provider_cost_micro_usd: Number(row.provider_cost_micro_usd ?? 0),
      provider_cost_vnd: providerCostVnd,
      margin_ratio: ratio,
      alert:
        (dimension === 'sku' && ratio !== null && ratio < 1.5) ||
        (dimension === 'user' && providerCostVnd >= 100_000),
    };
  });
}
