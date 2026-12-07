import { QueryRunner } from 'typeorm';
import { WalletLedgerSku1720300000000 } from './1720300000000-WalletLedgerSku';

describe('WalletLedgerSku1720300000000', () => {
  it('adds nullable sku and price_version columns idempotently', async () => {
    const sql: string[] = [];
    const runner = {
      query: jest.fn(async (statement: string) => {
        sql.push(statement);
        return [];
      }),
    } as unknown as QueryRunner;

    await new WalletLedgerSku1720300000000().up(runner);

    expect(sql).toEqual([
      expect.stringContaining('ADD COLUMN IF NOT EXISTS "sku" text'),
      expect.stringContaining('ADD COLUMN IF NOT EXISTS "price_version" text'),
    ]);
  });
});
