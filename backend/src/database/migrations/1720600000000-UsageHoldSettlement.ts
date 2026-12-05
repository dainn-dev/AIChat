import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2 wallet holds and usage-event settlement linkage. Monetary history is
 * irreversible: rollback must never remove balances or ledger attribution.
 */
export class UsageHoldSettlement1720600000000 implements MigrationInterface {
  name = 'UsageHoldSettlement1720600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wallets"
        ADD COLUMN IF NOT EXISTS "held_vnd" bigint NOT NULL DEFAULT 0;
      ALTER TABLE "wallets"
        DROP CONSTRAINT IF EXISTS "wallets_held_non_negative";
      ALTER TABLE "wallets"
        ADD CONSTRAINT "wallets_held_non_negative"
          CHECK ("held_vnd" >= 0 AND "held_vnd" <= "balance_vnd");

      ALTER TABLE "wallet_ledger"
        ADD COLUMN IF NOT EXISTS "usage_event_id" uuid;
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_wallet_ledger_usage_event"
        ON "wallet_ledger" ("usage_event_id")
        WHERE "usage_event_id" IS NOT NULL;

      ALTER TABLE "usage_events"
        ADD COLUMN IF NOT EXISTS "metric" text,
        ADD COLUMN IF NOT EXISTS "units" integer NOT NULL DEFAULT 1;
      CREATE INDEX IF NOT EXISTS "idx_usage_events_expired_holds"
        ON "usage_events" ("hold_expires_at")
        WHERE "status" = 'held';
    `);
  }

  public async down(): Promise<void> {
    throw new Error(
      'UsageHoldSettlement1720600000000 is irreversible: wallet holds and ledger attribution are monetary records',
    );
  }
}
