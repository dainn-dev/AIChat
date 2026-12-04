import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Keep the in-app AI-output reporting endpoint available on every database.
 *
 * An older production branch already created this table as migration
 * `1719400000000-AiContentReports`, while fresh installations of the current
 * branch have never seen that migration. Existing tables are left untouched;
 * fresh databases receive the same schema.
 */
export class AiContentReportsCompatibility1720100000000 implements MigrationInterface {
  name = 'AiContentReportsCompatibility1720100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('ai_content_reports')) return;

    await queryRunner.query(`
      CREATE TABLE "ai_content_reports" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "surface" text NOT NULL,
        "action" text NOT NULL,
        "reason" text NOT NULL,
        "content" text NOT NULL,
        "reviewed_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "fk_ai_content_reports_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_ai_content_reports_open" ON "ai_content_reports" ("created_at") WHERE "reviewed_at" IS NULL;`,
    );
  }

  public async down(): Promise<void> {
    // A production database may have owned this table before this compatibility
    // migration. Never drop user reports during a rollback.
  }
}
