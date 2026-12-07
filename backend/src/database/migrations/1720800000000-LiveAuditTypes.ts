import { MigrationInterface, QueryRunner } from 'typeorm';

/** Allow the live copilot and screen reader to persist provider audit rows. */
export class LiveAuditTypes1720800000000 implements MigrationInterface {
  name = 'LiveAuditTypes1720800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "ai_request_type" ADD VALUE IF NOT EXISTS 'copilot';`,
    );
    await queryRunner.query(
      `ALTER TYPE "ai_request_type" ADD VALUE IF NOT EXISTS 'vision';`,
    );
  }

  async down(): Promise<void> {
    // Existing audit rows may use the new enum values; retain them.
  }
}
