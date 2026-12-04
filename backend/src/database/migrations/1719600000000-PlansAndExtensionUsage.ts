import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_METRICS = ['reply', 'screenshot'];
const NEW_METRICS = [
  ...OLD_METRICS,
  'assist',
  'copilot',
  'vision',
  'stt_seconds',
  'tts_chars',
];
const list = (values: string[]) => values.map((v) => `'${v}'`).join(', ');

/**
 * Free / Plus / Pro / Max plans and the browser extension's metered actions.
 *
 * - `user_tier` gains `plus` and `max` (existing rows keep their tier).
 * - `content_source` gains `extension`, so `AiSource.Extension` stays a valid
 *   `ai_requests.source` once those rows are persisted.
 * - `usage_counters.metric` accepts the extension metrics. Monthly metrics
 *   (`stt_seconds`, `tts_chars`) use the 1st of the month as `usage_date`, so
 *   the table and its unique key are unchanged.
 *
 * `ALTER TYPE … ADD VALUE` is allowed inside the migration transaction on
 * PG 12+ as long as the new value is not used in the same transaction.
 *
 * Down: Postgres cannot drop enum values in place. Plus/Max users move to Pro
 * (never lose a paid plan to a rollback) and the extra enum values stay,
 * unused; the old metric constraint comes back after deleting the new rows.
 */
export class PlansAndExtensionUsage1719600000000 implements MigrationInterface {
  name = 'PlansAndExtensionUsage1719600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "user_tier" ADD VALUE IF NOT EXISTS 'plus' BEFORE 'pro';`,
    );
    await queryRunner.query(
      `ALTER TYPE "user_tier" ADD VALUE IF NOT EXISTS 'max' AFTER 'pro';`,
    );
    await queryRunner.query(
      `ALTER TYPE "content_source" ADD VALUE IF NOT EXISTS 'extension';`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_counters" DROP CONSTRAINT "usage_counters_metric_check";`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_metric_check" CHECK ("metric" IN (${list(NEW_METRICS)}));`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "users" SET "tier" = 'pro' WHERE "tier" IN ('plus', 'max');`,
    );
    await queryRunner.query(
      `DELETE FROM "usage_counters" WHERE "metric" NOT IN (${list(OLD_METRICS)});`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_counters" DROP CONSTRAINT "usage_counters_metric_check";`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_metric_check" CHECK ("metric" IN (${list(OLD_METRICS)}));`,
    );
  }
}
