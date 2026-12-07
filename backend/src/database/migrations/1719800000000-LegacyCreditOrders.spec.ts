import { QueryRunner } from 'typeorm';
import { LegacyCreditOrders1719800000000 } from './1719800000000-LegacyCreditOrders';

describe('LegacyCreditOrders1719800000000', () => {
  const runner = ({
    payment = false,
    credit = false,
    pack = false,
  }: {
    payment?: boolean;
    credit?: boolean;
    pack?: boolean;
  }) => {
    const queries: string[] = [];
    const queryRunner = {
      hasTable: jest.fn(async (name: string) =>
        name === 'payment_orders' ? payment : credit,
      ),
      hasColumn: jest.fn(async () => pack),
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;
    return { queryRunner, queries };
  };

  it('is a no-op on a fresh database', async () => {
    const { queryRunner, queries } = runner({});
    await new LegacyCreditOrders1719800000000().up(queryRunner);
    expect(queries).toEqual([]);
  });

  it('is a no-op when payment_orders is already the plan table', async () => {
    const { queryRunner, queries } = runner({ payment: true, pack: false });
    await new LegacyCreditOrders1719800000000().up(queryRunner);
    expect(queries).toEqual([]);
  });

  it('preserves the old credit table and frees every shared object name', async () => {
    const { queryRunner, queries } = runner({ payment: true, pack: true });
    await new LegacyCreditOrders1719800000000().up(queryRunner);
    const sql = queries.join('\n');
    expect(sql).toContain(
      'ALTER TABLE "payment_orders" RENAME TO "credit_payment_orders"',
    );
    expect(sql).toContain(
      '"uq_payment_orders_order_code" TO "uq_credit_payment_orders_order_code"',
    );
    expect(sql).toContain(
      '"idx_payment_orders_user" RENAME TO "idx_credit_payment_orders_user"',
    );
    expect(sql).toContain(
      '"payment_order_code_seq" RENAME TO "credit_payment_order_code_seq"',
    );
  });

  it('restores legacy names only after plan billing has been removed', async () => {
    const { queryRunner, queries } = runner({ credit: true });
    await new LegacyCreditOrders1719800000000().down(queryRunner);
    expect(queries.join('\n')).toContain(
      'ALTER TABLE "credit_payment_orders" RENAME TO "payment_orders"',
    );
  });
});
