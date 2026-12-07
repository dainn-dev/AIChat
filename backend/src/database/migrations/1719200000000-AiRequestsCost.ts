import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * WS-2 / DAI-124 §5.10: `AiRequestLogger` now persists one `ai_requests` row
 * per provider call, so spend can be audited and the daily spend cap enforced.
 *
 * Adds the columns the logger records but CoreSchema lacked: `model`,
 * `error_code`, and `cost_micro_usd` (estimated cost of the call; 0 for the
 * stub or a failed call). `created_at` is indexed for the daily spend report.
 * The table was never written before this release, so the plain (locking)
 * `CREATE INDEX` builds instantly. No message content is ever stored here:
 * `request_payload` / `response_payload` stay NULL.
 */
export class AiRequestsCost1719200000000 implements MigrationInterface {
  name = 'AiRequestsCost1719200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_requests" ADD COLUMN IF NOT EXISTS "model" text;`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_requests" ADD COLUMN IF NOT EXISTS "error_code" text;`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_requests" ADD COLUMN IF NOT EXISTS "cost_micro_usd" bigint NOT NULL DEFAULT 0;`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_ai_requests_created_at" ON "ai_requests" ("created_at");`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_ai_requests_created_at";`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_requests" DROP COLUMN IF EXISTS "cost_micro_usd";`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_requests" DROP COLUMN IF EXISTS "error_code";`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_requests" DROP COLUMN IF EXISTS "model";`,
    );
  }
}
