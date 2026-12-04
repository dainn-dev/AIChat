import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pay-as-you-go VND wallet and arbitrary-amount PayOS top-ups.
 *
 * Historical credit-pack and prepaid-plan tables stay untouched for accounting.
 * A dedicated order sequence is advanced past both histories so a PayOS
 * `orderCode` is never reused. Legacy call credits, when present, are converted
 * at 100 VND each; the production database had no such balances at rollout.
 */
export class WalletBilling1720200000000 implements MigrationInterface {
  name = 'WalletBilling1720200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "wallets" (
        "user_id" uuid PRIMARY KEY,
        "balance_vnd" bigint NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "wallets_balance_non_negative" CHECK ("balance_vnd" >= 0),
        CONSTRAINT "fk_wallets_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      );
    `);
    await queryRunner.query(
      `CREATE SEQUENCE "wallet_topup_order_code_seq" START WITH 100001;`,
    );
    await queryRunner.query(`
      CREATE TABLE "wallet_topup_orders" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "order_code" bigint NOT NULL DEFAULT nextval('wallet_topup_order_code_seq'),
        "user_id" uuid,
        "amount_vnd" integer NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "payment_link_id" varchar(64),
        "checkout_url" text,
        "link_expires_at" timestamptz NOT NULL,
        "reference" varchar(64),
        "paid_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_wallet_topup_orders_order_code" UNIQUE ("order_code"),
        CONSTRAINT "fk_wallet_topup_orders_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE SET NULL,
        CONSTRAINT "wallet_topup_orders_amount_check" CHECK ("amount_vnd" > 0),
        CONSTRAINT "wallet_topup_orders_status_check"
          CHECK ("status" IN ('pending', 'paid', 'cancelled', 'expired'))
      );
    `);
    await queryRunner.query(
      `ALTER SEQUENCE "wallet_topup_order_code_seq" OWNED BY "wallet_topup_orders"."order_code";`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_wallet_topup_orders_user" ON "wallet_topup_orders" ("user_id", "created_at" DESC);`,
    );
    await queryRunner.query(`
      CREATE TABLE "wallet_ledger" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "delta_vnd" bigint NOT NULL,
        "balance_after_vnd" bigint NOT NULL,
        "reason" varchar(16) NOT NULL,
        "metric" text,
        "units" integer,
        "order_id" uuid,
        "note" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "fk_wallet_ledger_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_wallet_ledger_order" FOREIGN KEY ("order_id")
          REFERENCES "wallet_topup_orders" ("id") ON DELETE SET NULL,
        CONSTRAINT "wallet_ledger_delta_nonzero" CHECK ("delta_vnd" <> 0),
        CONSTRAINT "wallet_ledger_balance_non_negative" CHECK ("balance_after_vnd" >= 0),
        CONSTRAINT "wallet_ledger_reason_check"
          CHECK ("reason" IN ('topup', 'charge', 'refund', 'admin', 'migration'))
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_wallet_ledger_user" ON "wallet_ledger" ("user_id", "created_at" DESC);`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_wallet_ledger_topup_order" ON "wallet_ledger" ("order_id") WHERE "reason" = 'topup';`,
    );
    await queryRunner.query(
      `INSERT INTO "wallets" ("user_id", "balance_vnd") SELECT "id", 0 FROM "users" ON CONFLICT DO NOTHING;`,
    );

    if (await queryRunner.hasTable('credit_balances')) {
      await queryRunner.query(`
        INSERT INTO "wallets" ("user_id", "balance_vnd")
        SELECT "user_id", "balance"::bigint * 100
          FROM "credit_balances" WHERE "balance" > 0
        ON CONFLICT ("user_id") DO UPDATE
          SET "balance_vnd" = "wallets"."balance_vnd" + EXCLUDED."balance_vnd",
              "updated_at" = now();
      `);
      await queryRunner.query(`
        INSERT INTO "wallet_ledger"
          ("user_id", "delta_vnd", "balance_after_vnd", "reason", "note")
        SELECT c."user_id", c."balance"::bigint * 100, w."balance_vnd",
               'migration', 'Converted legacy credits at 100 VND per credit'
          FROM "credit_balances" c
          JOIN "wallets" w ON w."user_id" = c."user_id"
         WHERE c."balance" > 0;
      `);
    }

    let floor = 100000;
    for (const table of ['payment_orders', 'credit_payment_orders']) {
      if (!(await queryRunner.hasTable(table))) continue;
      const rows = (await queryRunner.query(
        `SELECT COALESCE(MAX("order_code"), 0)::text AS "floor" FROM "${table}";`,
      )) as Array<{ floor: string }>;
      floor = Math.max(floor, Number(rows[0]?.floor ?? 0));
    }
    await queryRunner.query(
      `SELECT setval('wallet_topup_order_code_seq'::regclass, $1::bigint, true);`,
      [floor],
    );
  }

  public async down(): Promise<void> {
    // Throwing keeps TypeORM from deleting this migration's history row while leaving the money schema behind.
    // Wallet balances and payment history must be migrated explicitly, never erased by a generic rollback.
    throw new Error(
      'WalletBilling1720200000000 is irreversible: wallet monetary records must not be dropped',
    );
  }
}
