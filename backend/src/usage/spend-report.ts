import { DataSource } from 'typeorm';

/** One UTC day of `ai_requests`, broken down by surface and request type. */
export interface SpendReportRow {
  day: string;
  source: string;
  type: string;
  requests: number;
  errors: number;
  tokensIn: number;
  tokensOut: number;
  costMicroUsd: number;
}

export interface TopSpender {
  userId: string;
  costMicroUsd: number;
}

export interface SpendReport {
  rows: SpendReportRow[];
  /** Highest `spend_counters` totals over the window (user ids only). */
  topSpenders: TopSpender[];
}

/**
 * Reads the spend report for the last `days` UTC days (today included).
 * Metadata only: no message content exists in either table.
 */
export async function loadSpendReport(
  dataSource: DataSource,
  days: number,
  top = 10,
): Promise<SpendReport> {
  const since = `${days - 1} days`;
  const rows: Array<Record<string, string>> = await dataSource.query(
    `SELECT to_char((created_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
            source::text AS source, type::text AS type,
            count(*) AS requests,
            count(*) FILTER (WHERE status = 'error') AS errors,
            coalesce(sum(tokens_in), 0) AS tokens_in,
            coalesce(sum(tokens_out), 0) AS tokens_out,
            coalesce(sum(cost_micro_usd), 0) AS cost
       FROM ai_requests
      WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - $1::interval
      GROUP BY 1, 2, 3
      ORDER BY 1 DESC, 8 DESC`,
    [since],
  );
  const spenders: Array<Record<string, string>> = await dataSource.query(
    `SELECT user_id, sum(spent_micro_usd) AS cost
       FROM spend_counters
      WHERE usage_date >= (now() AT TIME ZONE 'UTC')::date - $1::interval
      GROUP BY user_id
      ORDER BY 2 DESC
      LIMIT $2`,
    [since, top],
  );
  return {
    rows: rows.map((r) => ({
      day: r.day,
      source: r.source,
      type: r.type,
      requests: Number(r.requests),
      errors: Number(r.errors),
      tokensIn: Number(r.tokens_in),
      tokensOut: Number(r.tokens_out),
      costMicroUsd: Number(r.cost),
    })),
    topSpenders: spenders.map((s) => ({
      userId: s.user_id,
      costMicroUsd: Number(s.cost),
    })),
  };
}

const usd = (micro: number): string => `$${(micro / 1_000_000).toFixed(4)}`;

/** Plain-text rendering: per-day totals, then the per-surface breakdown. */
export function formatSpendReport(report: SpendReport, days: number): string {
  const lines: string[] = [`AI spend, last ${days} day(s) (UTC)`, ''];
  if (report.rows.length === 0) {
    lines.push('No AI requests recorded.');
    return lines.join('\n');
  }

  const byDay = new Map<string, SpendReportRow[]>();
  for (const row of report.rows) {
    byDay.set(row.day, [...(byDay.get(row.day) ?? []), row]);
  }

  let total = 0;
  for (const [day, rows] of byDay) {
    const sum = (f: (r: SpendReportRow) => number) =>
      rows.reduce((acc, r) => acc + f(r), 0);
    const cost = sum((r) => r.costMicroUsd);
    total += cost;
    lines.push(
      `${day}  ${usd(cost)}  requests=${sum((r) => r.requests)} ` +
        `errors=${sum((r) => r.errors)} tokens_in=${sum((r) => r.tokensIn)} ` +
        `tokens_out=${sum((r) => r.tokensOut)}`,
    );
    for (const r of rows) {
      lines.push(
        `    ${`${r.source}/${r.type}`.padEnd(20)} ${usd(r.costMicroUsd)}  ` +
          `requests=${r.requests} errors=${r.errors}`,
      );
    }
  }
  lines.push('', `Total: ${usd(total)}`);

  if (report.topSpenders.length > 0) {
    lines.push('', 'Top users by spend:');
    for (const s of report.topSpenders) {
      lines.push(`    ${s.userId}  ${usd(s.costMicroUsd)}`);
    }
  }
  return lines.join('\n');
}
