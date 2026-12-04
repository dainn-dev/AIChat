import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The Pi production database previously shipped prepaid-credit billing on a
 * different branch. Preserve those records under an explicit legacy name so
 * plan billing can use `payment_orders` without dropping or rewriting history.
 * Fresh databases have no legacy table and this migration is a no-op.
 */
export class LegacyCreditOrders1719800000000 implements MigrationInterface {
  name = 'LegacyCreditOrders1719800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      !(await queryRunner.hasTable('payment_orders')) ||
      !(await queryRunner.hasColumn('payment_orders', 'pack_id'))
    ) {
      return;
    }

    await queryRunner.query(
      `ALTER TABLE "payment_orders" RENAME TO "credit_payment_orders";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "payment_orders_pkey" TO "credit_payment_orders_pkey";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "uq_payment_orders_order_code" TO "uq_credit_payment_orders_order_code";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "chk_payment_orders_positive" TO "chk_credit_payment_orders_positive";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "fk_payment_orders_user" TO "fk_credit_payment_orders_user";`,
    );
    await queryRunner.query(
      `ALTER INDEX "idx_payment_orders_user" RENAME TO "idx_credit_payment_orders_user";`,
    );
    await queryRunner.query(
      `ALTER SEQUENCE "payment_order_code_seq" RENAME TO "credit_payment_order_code_seq";`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      !(await queryRunner.hasTable('credit_payment_orders')) ||
      (await queryRunner.hasTable('payment_orders'))
    ) {
      return;
    }

    await queryRunner.query(
      `ALTER SEQUENCE "credit_payment_order_code_seq" RENAME TO "payment_order_code_seq";`,
    );
    await queryRunner.query(
      `ALTER INDEX "idx_credit_payment_orders_user" RENAME TO "idx_payment_orders_user";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "fk_credit_payment_orders_user" TO "fk_payment_orders_user";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "chk_credit_payment_orders_positive" TO "chk_payment_orders_positive";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "uq_credit_payment_orders_order_code" TO "uq_payment_orders_order_code";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME CONSTRAINT "credit_payment_orders_pkey" TO "payment_orders_pkey";`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_payment_orders" RENAME TO "payment_orders";`,
    );
  }
}
