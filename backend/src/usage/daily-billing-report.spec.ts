import { DataSource } from 'typeorm';
import { dailyBillingReport } from './daily-billing-report';

describe('dailyBillingReport', () => {
  it('maps SKU and user margins and raises documented alerts', async () => {
    const query = jest.fn().mockResolvedValue([
      {
        dimension: 'sku',
        key: 'live.review',
        request_count: 2,
        revenue_vnd: 100,
        provider_cost_micro_usd: 4000,
        provider_cost_vnd: 90,
        margin_ratio: '1.111',
      },
      {
        dimension: 'user',
        key: 'opaque-user-id',
        request_count: 5,
        revenue_vnd: 500000,
        provider_cost_micro_usd: 5000000,
        provider_cost_vnd: 120000,
        margin_ratio: '4.167',
      },
    ]);
    const rows = await dailyBillingReport(
      { query } as unknown as DataSource,
      '2026-12-05',
    );
    expect(rows.map((row) => row.alert)).toEqual([true, true]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("status IN ('settled', 'expired')"),
      ['2026-12-05'],
    );
  });
});
