import { MigrationInterface, QueryRunner } from 'typeorm';

/** Keep new PayOS order codes above every preserved legacy credit order. */
export class BillingOrderCodeFloor1719950000000 implements MigrationInterface {
  name = 'BillingOrderCodeFloor1719950000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('credit_payment_orders'))) return;

    const rows = (await queryRunner.query(
      `SELECT COALESCE(MAX("order_code"), 100000)::text AS "floor"
         FROM "credit_payment_orders";`,
    )) as Array<{ floor: string }>;
    const floor = rows[0]?.floor ?? '100000';
    await queryRunner.query(
      `SELECT setval('payment_order_code_seq'::regclass, GREATEST(100000, $1::bigint), true);`,
      [floor],
    );
  }

  public async down(): Promise<void> {
    // No schema to remove. Rewinding a sequence could reuse an external PayOS
    // order code, so down intentionally leaves its current value untouched.
  }
}
