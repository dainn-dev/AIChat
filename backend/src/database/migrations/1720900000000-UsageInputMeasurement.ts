import { MigrationInterface, QueryRunner } from 'typeorm';

export class UsageInputMeasurement1720900000000 implements MigrationInterface {
  name = 'UsageInputMeasurement1720900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "usage_events"
        ADD COLUMN "input_tokens_measured" boolean NOT NULL DEFAULT false
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "usage_events" DROP COLUMN "input_tokens_measured"
    `);
  }
}
