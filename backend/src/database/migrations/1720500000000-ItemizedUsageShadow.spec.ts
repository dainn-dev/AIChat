import { QueryRunner } from 'typeorm';
import { ItemizedUsageShadow1720500000000 } from './1720500000000-ItemizedUsageShadow';

describe('ItemizedUsageShadow1720500000000', () => {
  it('creates shadow event and immutable pricing tables, then seeds every SKU', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new ItemizedUsageShadow1720500000000().up({
      query,
    } as unknown as QueryRunner);

    expect(query).toHaveBeenCalledTimes(2);
    const schema = query.mock.calls[0][0] as string;
    expect(schema).toContain('CREATE TABLE IF NOT EXISTS "usage_events"');
    expect(schema).toContain('CREATE TABLE IF NOT EXISTS "provider_prices"');
    expect(schema).toContain('CREATE TABLE IF NOT EXISTS "price_book"');
    expect(schema).toContain('ADD COLUMN IF NOT EXISTS "usage_event_id" uuid');
    expect(schema).toContain('idx_ai_requests_usage_event');
    expect(schema).toContain('"shadow_charge_vnd" integer');
    const seed = query.mock.calls[1][0] as string;
    expect(seed).toContain("'translate.message'");
    expect(seed).toContain("'speech.translate'");
    expect(seed).toContain("'gpt-5-mini'");
    expect(seed).toContain("'stt-rt-v6'");
    expect(seed).toContain('ON CONFLICT ("version", "sku") DO NOTHING');
  });

  it('does not erase audit data during rollback', async () => {
    await expect(
      new ItemizedUsageShadow1720500000000().down(),
    ).resolves.toBeUndefined();
  });
});
