import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Prepaid AI credits ("gói lượt") bought by VietQR bank transfer through payOS
 * (docs/credits-api.md).
 *
 * - `credit_balances`: one row per user; `balance >= 0` is enforced by the
 *   database, so a concurrent double spend cannot go negative.
 * - `credit_ledger`: every change (purchase, consume, refund, admin). A partial
 *   unique index allows one `purchase` row per order, so a payment confirmed
 *   twice (webhook + poll) is credited once.
 * - `payment_orders`: a checkout. `order_code` is the integer payOS requires,
 *   from its own sequence. `user_id` is SET NULL on account deletion so the
 *   payment record itself is kept for accounting.
 */
export class CreditsAndPayments1719300000000 implements MigrationInterface {
  name = 'CreditsAndPayments1719300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // A database already on the wallet branch may not have used credits.
    if (await queryRunner.hasTable('wallets')) return;

    await queryRunner.query(`
      CREATE TABLE "credit_balances" (
        "user_id" uuid PRIMARY KEY,
        "balance" integer NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_credit_balances_non_negative" CHECK ("balance" >= 0),
        CONSTRAINT "fk_credit_balances_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(
      `CREATE TYPE "payment_status" AS ENUM ('pending', 'paid', 'cancelled', 'expired');`,
    );
    await queryRunner.query(
      `CREATE SEQUENCE "payment_order_code_seq" START WITH 100001;`,
    );
    await queryRunner.query(`
      CREATE TABLE "payment_orders" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid,
        "provider" text NOT NULL,
        "order_code" bigint NOT NULL DEFAULT nextval('payment_order_code_seq'),
        "pack_id" text NOT NULL,
        "credits" integer NOT NULL,
        "amount_vnd" integer NOT NULL,
        "status" "payment_status" NOT NULL DEFAULT 'pending',
        "checkout_url" text,
        "qr_code" text,
        "provider_ref" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "expires_at" timestamptz NOT NULL,
        "paid_at" timestamptz,
        CONSTRAINT "uq_payment_orders_order_code" UNIQUE ("order_code"),
        CONSTRAINT "chk_payment_orders_positive" CHECK ("credits" > 0 AND "amount_vnd" > 0),
        CONSTRAINT "fk_payment_orders_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE SET NULL
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_payment_orders_user" ON "payment_orders" ("user_id", "created_at");`,
    );

    await queryRunner.query(
      `CREATE TYPE "credit_reason" AS ENUM ('purchase', 'consume', 'refund', 'admin');`,
    );
    await queryRunner.query(`
      CREATE TABLE "credit_ledger" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "delta" integer NOT NULL,
        "reason" "credit_reason" NOT NULL,
        "metric" text,
        "order_id" uuid,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "fk_credit_ledger_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_credit_ledger_order" FOREIGN KEY ("order_id")
          REFERENCES "payment_orders" ("id") ON DELETE SET NULL
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_credit_ledger_user" ON "credit_ledger" ("user_id", "created_at");`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_credit_ledger_purchase_order" ON "credit_ledger" ("order_id") WHERE "reason" = 'purchase';`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "credit_ledger";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "credit_reason";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_orders";`);
    await queryRunner.query(
      `DROP SEQUENCE IF EXISTS "payment_order_code_seq";`,
    );
    await queryRunner.query(`DROP TYPE IF EXISTS "payment_status";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "credit_balances";`);
  }
}
