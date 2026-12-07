import { MigrationInterface, QueryRunner } from 'typeorm';

/** Cross-instance fixed-window counters for sensitive HTTP endpoints. */
export class RequestRateLimits1720000000000 implements MigrationInterface {
  name = 'RequestRateLimits1720000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "request_rate_limits" (
        "key_hash" char(64) PRIMARY KEY,
        "window_started_at" timestamptz NOT NULL,
        "window_ends_at" timestamptz NOT NULL,
        "count" int NOT NULL,
        "updated_at" timestamptz NOT NULL,
        CONSTRAINT "request_rate_limits_count_check" CHECK ("count" > 0),
        CONSTRAINT "request_rate_limits_window_check"
          CHECK ("window_ends_at" > "window_started_at")
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_request_rate_limits_window_end" ON "request_rate_limits" ("window_ends_at");`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "request_rate_limits";`);
  }
}
