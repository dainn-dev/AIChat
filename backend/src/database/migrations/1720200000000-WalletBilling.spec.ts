import { QueryRunner } from 'typeorm';
import { WalletBilling1720200000000 } from './1720200000000-WalletBilling';

describe('WalletBilling1720200000000', () => {
  it('creates non-negative wallets, top-up orders and an auditable ledger', async () => {
    const sql: string[] = [];
    const runner = {
      hasTable: jest.fn().mockResolvedValue(false),
      query: jest.fn(async (statement: string) => {
        sql.push(statement);
        return [];
      }),
    } as unknown as QueryRunner;

    await new WalletBilling1720200000000().up(runner);

    const joined = sql.join('\n');
    expect(joined).toContain('CREATE TABLE "wallets"');
    expect(joined).toContain('"balance_vnd" bigint');
    expect(joined).toContain('"wallets_balance_non_negative"');
    expect(joined).toContain('CREATE TABLE "wallet_topup_orders"');
    expect(joined).toContain('CREATE TABLE "wallet_ledger"');
    expect(joined).toContain('"reason" = \'topup\'');
    expect(joined).toContain("setval('wallet_topup_order_code_seq'::regclass");
  });

  it('converts legacy credits and advances order codes past all histories', async () => {
    const query = jest.fn(
      async (statement: string, ...rest: unknown[]): Promise<unknown[]> => {
        void rest;
        if (statement.includes('FROM "payment_orders"'))
          return [{ floor: '700000' }];
        if (statement.includes('FROM "credit_payment_orders"'))
          return [{ floor: '900000' }];
        return [];
      },
    );
    const runner = {
      hasTable: jest.fn().mockResolvedValue(true),
      query,
    } as unknown as QueryRunner;

    await new WalletBilling1720200000000().up(runner);

    const calls = query.mock.calls;
    const joined = calls.map((call) => call[0] as string).join('\n');
    expect(joined).toContain('Converted legacy credits at 100 VND per credit');
    expect(joined).toContain('FROM "payment_orders"');
    expect(joined).toContain('FROM "credit_payment_orders"');
    expect(calls.at(-1)?.[1]).toEqual([900000]);
  });

  it('refuses rollback rather than deleting monetary records or migration history', async () => {
    await expect(new WalletBilling1720200000000().down()).rejects.toThrow(
      'is irreversible',
    );
  });
});
