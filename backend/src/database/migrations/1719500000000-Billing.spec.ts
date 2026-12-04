import { QueryRunner } from 'typeorm';
import { Billing1719500000000 } from './1719500000000-Billing';

describe('Billing1719500000000', () => {
  const record = async (direction: 'up' | 'down'): Promise<string> => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve();
      }),
    } as unknown as QueryRunner;
    await new Billing1719500000000()[direction](queryRunner);
    return queries.join('\n');
  };

  it('keeps payment records when the account is deleted', async () => {
    const q = await record('up');
    expect(q).toContain('ADD COLUMN "tier_expires_at" timestamptz');
    expect(q).toMatch(/REFERENCES "users" \("id"\) ON DELETE SET NULL/);
    expect(q).toContain(`DEFAULT nextval('payment_order_code_seq')`);
    expect(q).toContain(
      `CHECK ("status" IN ('pending', 'paid', 'cancelled', 'expired'))`,
    );
    expect(q).toContain('UNIQUE ("order_code")');
  });

  it('down drops the table before the user column', async () => {
    const q = await record('down');
    expect(q.indexOf('DROP TABLE "payment_orders"')).toBeLessThan(
      q.indexOf('DROP COLUMN "tier_expires_at"'),
    );
  });
});
