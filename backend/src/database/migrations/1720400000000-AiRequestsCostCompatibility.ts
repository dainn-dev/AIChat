import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Add metadata columns required by AiRequestLogger on fresh and historical
 * production schemas. The production database may already have these columns.
 */
export class AiRequestsCostCompatibility1720400000000 implements MigrationInterface {
  name = 'AiRequestsCostCompatibility1720400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "ai_requests"
        ADD COLUMN IF NOT EXISTS "model" text,
        ADD COLUMN IF NOT EXISTS "error_code" text,
        ADD COLUMN IF NOT EXISTS "cost_micro_usd" bigint,
        ADD COLUMN IF NOT EXISTS "usage_event_id" uuid;
    `);
  }

  public async down(): Promise<void> {
    // Compatibility columns may pre-date this migration in production; never
    // remove audit metadata during rollback.
  }
}
