import { MigrationInterface, QueryRunner } from 'typeorm';

/** Shadow billing schema: per-request metadata and immutable versioned prices. */
export class ItemizedUsageShadow1720500000000 implements MigrationInterface {
  name = 'ItemizedUsageShadow1720500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "provider_prices" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "version" text NOT NULL,
        "provider" text NOT NULL,
        "model" text NOT NULL,
        "input_usd_per_million" numeric(20, 10) NOT NULL DEFAULT 0,
        "output_usd_per_million" numeric(20, 10) NOT NULL DEFAULT 0,
        "audio_usd_per_hour" numeric(20, 10) NOT NULL DEFAULT 0,
        "active_from" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "provider_prices_nonnegative" CHECK (
          "input_usd_per_million" >= 0 AND "output_usd_per_million" >= 0 AND "audio_usd_per_hour" >= 0
        )
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_provider_prices_version_model"
        ON "provider_prices" ("version", "provider", "model");

      CREATE TABLE IF NOT EXISTS "price_book" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "version" text NOT NULL,
        "sku" text NOT NULL,
        "usd_vnd_rate" numeric(12, 4) NOT NULL DEFAULT 26500,
        "base_fee_vnd" integer NOT NULL DEFAULT 0,
        "min_fee_vnd" integer NOT NULL DEFAULT 10,
        "in_vnd_per_1k" numeric(20, 6) NOT NULL DEFAULT 0,
        "out_vnd_per_1k" numeric(20, 6) NOT NULL DEFAULT 0,
        "vnd_per_second" numeric(20, 6) NOT NULL DEFAULT 0,
        "vnd_per_image" numeric(20, 6) NOT NULL DEFAULT 0,
        "input_token_cost_usd_per_million" numeric(20, 10) NOT NULL DEFAULT 0,
        "output_token_cost_usd_per_million" numeric(20, 10) NOT NULL DEFAULT 0,
        "audio_cost_usd_per_hour" numeric(20, 10) NOT NULL DEFAULT 0,
        "active_from" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "price_book_nonnegative" CHECK (
          "base_fee_vnd" >= 0 AND "min_fee_vnd" >= 0 AND "in_vnd_per_1k" >= 0 AND
          "out_vnd_per_1k" >= 0 AND "vnd_per_second" >= 0 AND "vnd_per_image" >= 0 AND
          "input_token_cost_usd_per_million" >= 0 AND "output_token_cost_usd_per_million" >= 0 AND
          "audio_cost_usd_per_hour" >= 0
        )
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_price_book_version_sku"
        ON "price_book" ("version", "sku");
      ALTER TABLE "ai_requests"
        ADD COLUMN IF NOT EXISTS "usage_event_id" uuid;
      CREATE INDEX IF NOT EXISTS "idx_ai_requests_usage_event"
        ON "ai_requests" ("usage_event_id");

      CREATE TABLE IF NOT EXISTS "usage_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "settled_at" timestamptz,
        "sku" text NOT NULL,
        "metric" text,
        "units" integer NOT NULL DEFAULT 1,
        "surface" text NOT NULL,
        "status" text NOT NULL DEFAULT 'settled',
        "held_vnd" integer NOT NULL DEFAULT 0,
        "charged_vnd" integer NOT NULL DEFAULT 0,
        "shadow_charge_vnd" integer NOT NULL DEFAULT 0,
        "price_version" text NOT NULL,
        "usd_vnd_rate" numeric(12, 4) NOT NULL DEFAULT 26500,
        "input_tokens" bigint NOT NULL DEFAULT 0,
        "output_tokens" bigint NOT NULL DEFAULT 0,
        "provider_calls" integer NOT NULL DEFAULT 0,
        "audio_ms" bigint NOT NULL DEFAULT 0,
        "images" integer NOT NULL DEFAULT 0,
        "chars_in" bigint NOT NULL DEFAULT 0,
        "provider_cost_micro_usd" bigint NOT NULL DEFAULT 0,
        "model" text,
        "provider" text,
        "error_code" text,
        "session_id" text,
        "hold_expires_at" timestamptz,
        CONSTRAINT "usage_events_status_check" CHECK ("status" IN ('held', 'settled', 'released', 'expired'))
      );
      CREATE INDEX IF NOT EXISTS "idx_usage_events_user_created"
        ON "usage_events" ("user_id", "created_at" DESC);
    `);

    // Seed version 1 from the currently deployed fixed price book. ON CONFLICT
    // makes the seed safe if a historical deployment already has these tables.
    await queryRunner.query(`
      INSERT INTO "price_book"
        ("version", "sku", "base_fee_vnd", "min_fee_vnd", "in_vnd_per_1k", "out_vnd_per_1k", "vnd_per_second", "vnd_per_image")
      VALUES
        ('2026-12-04', 'translate.message', 20, 10, 70, 0, 0, 0),
        ('2026-12-04', 'write.edit', 20, 10, 70, 0, 0, 0),
        ('2026-12-04', 'write.expand', 20, 10, 100, 0, 0, 0),
        ('2026-12-04', 'write.compose', 70, 10, 0, 0, 0, 0),
        ('2026-12-04', 'reply.suggest', 50, 10, 10, 0, 0, 0),
        ('2026-12-04', 'assistant.chat', 40, 10, 8, 0, 0, 0),
        ('2026-12-04', 'text.summarize', 40, 10, 8, 0, 0, 0),
        ('2026-12-04', 'chat.analyze', 150, 10, 0, 0, 0, 0),
        ('2026-12-04', 'live.subtitle_line', 30, 10, 0, 0, 0, 0),
        ('2026-12-04', 'live.summary', 60, 10, 15, 0, 0, 0),
        ('2026-12-04', 'live.suggest', 60, 10, 8, 0, 0, 0),
        ('2026-12-04', 'live.hints', 40, 10, 8, 0, 0, 0),
        ('2026-12-04', 'live.review', 400, 10, 0, 0, 0, 0),
        ('2026-12-04', 'live.vision', 150, 10, 0, 0, 0, 0),
        ('2026-12-04', 'speech.transcribe', 0, 10, 0, 0, 2, 0),
        ('2026-12-04', 'speech.translate', 0, 10, 0, 0, 3, 0)
      ON CONFLICT ("version", "sku") DO NOTHING;

      INSERT INTO "provider_prices"
        ("version", "provider", "model", "input_usd_per_million", "output_usd_per_million", "audio_usd_per_hour")
      VALUES
        ('2026-12-04', 'openai-compatible', 'gpt-5-mini', 0.25, 2.00, 0),
        ('2026-12-04', 'soniox', 'stt-rt-v4', 0, 0, 0.12),
        ('2026-12-04', 'soniox', 'stt-rt-v6', 0, 0, 0.12),
        ('2026-12-04', 'openai-compatible', 'default', 0.25, 2.00, 0)
      ON CONFLICT ("version", "provider", "model") DO NOTHING;
    `);
  }

  public async down(): Promise<void> {
    // Shadow billing data is audit data; do not drop it on rollback.
  }
}
