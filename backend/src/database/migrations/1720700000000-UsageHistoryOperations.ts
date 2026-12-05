import { MigrationInterface, QueryRunner } from 'typeorm';

/** Billing detail query indexes and immutable price rows remain audit data. */
export class UsageHistoryOperations1720700000000 implements MigrationInterface {
  name = 'UsageHistoryOperations1720700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_usage_events_user_created_id"
        ON "usage_events" ("user_id", "created_at" DESC, "id" DESC);
      CREATE INDEX IF NOT EXISTS "idx_usage_events_user_sku_created"
        ON "usage_events" ("user_id", "sku", "created_at" DESC, "id" DESC);
      CREATE INDEX IF NOT EXISTS "idx_usage_events_daily_report"
        ON "usage_events" ("created_at", "status", "sku");
    `);
  }

  async down(): Promise<void> {
    throw new Error(
      'UsageHistoryOperations1720700000000 is irreversible: billing query structures support audit records',
    );
  }
}
