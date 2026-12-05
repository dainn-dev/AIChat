import { DataSource } from 'typeorm';
import { shadowUsageReport } from './shadow-report';

describe('shadowUsageReport', () => {
  it('groups metadata by SKU and normalizes database numeric fields', async () => {
    const query = jest.fn().mockResolvedValue([
      {
        sku: 'live.summary',
        request_count: 2,
        average_input_tokens: '1200',
        average_output_tokens: '300',
        provider_cost_micro_usd: '1000',
        charged_vnd: '100',
        shadow_charge_vnd: '240',
        price_variance_vnd: '-140',
        margin_ratio: '9.057',
      },
    ]);
    const result = await shadowUsageReport(
      { query } as unknown as DataSource,
      14,
    );
    expect(query.mock.calls[0][0]).toContain('GROUP BY sku');
    expect(query.mock.calls[0][0]).toContain('price_variance_vnd');
    expect(query.mock.calls[0][0]).not.toContain('request_payload');
    expect(query.mock.calls[0][1]).toEqual([14]);
    expect(result).toEqual([
      {
        sku: 'live.summary',
        request_count: 2,
        average_input_tokens: 1200,
        average_output_tokens: 300,
        provider_cost_micro_usd: 1000,
        charged_vnd: 100,
        shadow_charge_vnd: 240,
        price_variance_vnd: -140,
        margin_ratio: 9.057,
      },
    ]);
  });
});
