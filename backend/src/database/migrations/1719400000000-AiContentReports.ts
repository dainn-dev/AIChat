import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * User reports of offensive or harmful AI output (Google Play's generative-AI
 * policy requires an in-app way to report it). `content` is the reported AI
 * output itself, capped at 4000 chars; reports are deleted with the account.
 */
export class AiContentReports1719400000000 implements MigrationInterface {
  name = 'AiContentReports1719400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ai_content_reports" (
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
      `CREATE INDEX IF NOT EXISTS "idx_ai_content_reports_open" ON "ai_content_reports" ("created_at") WHERE "reviewed_at" IS NULL;`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_content_reports";`);
  }
}
