import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI writing tools — add the request kinds the keyboard writing endpoints emit
 * (grammar check, summary, compose, chat) to the `ai_request_type` enum so
 * audit rows can persist them. `ADD VALUE IF NOT EXISTS` is idempotent and is
 * not used within this migration, so it is transaction-safe on PG 12+.
 */
export class AiRequestTypeWriting1719500000000 implements MigrationInterface {
  name = 'AiRequestTypeWriting1719500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const value of ['proofread', 'summarize', 'compose', 'chat']) {
      await queryRunner.query(
        `ALTER TYPE "ai_request_type" ADD VALUE IF NOT EXISTS '${value}';`,
      );
    }
  }

  public async down(): Promise<void> {
    // Postgres does not support removing enum values; intentionally a no-op.
  }
}
