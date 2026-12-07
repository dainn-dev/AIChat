import { DataSource } from 'typeorm';
import { Sku } from '../wallet/price-book';
import { quoteFromDatabase } from './price-calculator';

describe('quoteFromDatabase', () => {
  it('uses measured tokens, images and audio with whole-VND ceiling', async () => {
    const query = jest.fn().mockResolvedValue([
      {
        version: 'v2',
        usd_vnd_rate: '26500',
        base_fee_vnd: '20',
        min_fee_vnd: '10',
        in_vnd_per_1k: '6.6',
        out_vnd_per_1k: '53',
        vnd_per_second: '2',
        vnd_per_image: '150',
      },
    ]);
    const quote = await quoteFromDatabase(
      { query } as unknown as DataSource,
      Sku.ChatAnalyze,
      { inputTokens: 400, outputTokens: 200, audioSeconds: 2, images: 1 },
    );
    expect(quote).toEqual({ version: 'v2', usdVndRate: 26500, chargeVnd: 188 });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('FROM price_book'),
      [Sku.ChatAnalyze, null],
    );
  });

  it('pins a quote to the usage event price version', async () => {
    const query = jest.fn().mockResolvedValue([
      {
        version: 'v1',
        usd_vnd_rate: 26500,
        base_fee_vnd: 12,
        min_fee_vnd: 10,
        in_vnd_per_1k: 0,
        out_vnd_per_1k: 0,
        vnd_per_second: 0,
        vnd_per_image: 0,
      },
    ]);
    await quoteFromDatabase(
      { query } as unknown as DataSource,
      Sku.ReplySuggest,
      { inputTokens: 0, outputTokens: 0 },
      'v1',
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('version = $2'),
      [Sku.ReplySuggest, 'v1'],
    );
  });

  it('falls back to a capped minimum quote when no SKU row is available', async () => {
    const query = jest.fn().mockResolvedValue([]);
    await expect(
      quoteFromDatabase({ query } as unknown as DataSource, Sku.LiveSummary, {
        inputTokens: 1,
        outputTokens: 1,
      }),
    ).resolves.toEqual({
      version: 'missing',
      usdVndRate: 26500,
      chargeVnd: 10,
    });
  });
});
