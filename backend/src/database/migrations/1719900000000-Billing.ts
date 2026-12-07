import { MigrationInterface, QueryRunner } from 'typeorm';

export const ORDER_STATUSES = [
  'pending',
  'paid',
  'cancelled',
  'expired',
] as const;
const list = (values: readonly string[]) =>
  values.map((v) => `'${v}'`).join(', ');

/**
 * Prepaid plans paid through PayOS (phase 4).
 *
 * - `users.tier_expires_at`: when a paid plan ends; the user then goes back to
 *   `free`. NULL on a paid tier means no end date (plans granted by hand and
 *   every paid user from before this migration keep theirs).
 * - `payment_orders`: one row per checkout. `order_code` comes from a sequence
 *   because PayOS wants a positive integer. `user_id` is set NULL when the
 *   account is deleted so the payment record stays; the row holds no personal
 *   data of the payer.
 */
export class Billing1719900000000 implements MigrationInterface {
  name = 'Billing1719900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN "tier_expires_at" timestamptz;`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_users_tier_expires_at" ON "users" ("tier_expires_at") WHERE "tier_expires_at" IS NOT NULL;`,
    );
    await queryRunner.query(
      `CREATE SEQUENCE "payment_order_code_seq" START WITH 100001;`,
    );
    await queryRunner.query(`
      CREATE TABLE "payment_orders" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "order_code" bigint NOT NULL DEFAULT nextval('payment_order_code_seq'),
        "user_id" uuid,
        "tier" varchar(16) NOT NULL,
        "period" varchar(8) NOT NULL,
        "days" int NOT NULL,
        "amount" int NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "payment_link_id" varchar(64),
        "checkout_url" text,
        "link_expires_at" timestamptz NOT NULL,
        "reference" varchar(64),
        "paid_at" timestamptz,
        "plan_expires_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_payment_orders_order_code" UNIQUE ("order_code"),
        CONSTRAINT "fk_payment_orders_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE SET NULL,
        CONSTRAINT "payment_orders_tier_check" CHECK ("tier" IN ('plus', 'pro', 'max')),
        CONSTRAINT "payment_orders_period_check" CHECK ("period" IN ('month', 'year')),
        CONSTRAINT "payment_orders_status_check" CHECK ("status" IN (${list(ORDER_STATUSES)})),
        CONSTRAINT "payment_orders_amount_check" CHECK ("amount" > 0 AND "days" > 0)
      );
    `);
    await queryRunner.query(
      `ALTER SEQUENCE "payment_order_code_seq" OWNED BY "payment_orders"."order_code";`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_payment_orders_user" ON "payment_orders" ("user_id", "created_at" DESC);`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Dropping the table drops the sequence it owns.
    await queryRunner.query(`DROP TABLE "payment_orders";`);
    await queryRunner.query(`DROP INDEX "idx_users_tier_expires_at";`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "tier_expires_at";`,
    );
  }
}
