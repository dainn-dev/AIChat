import { MigrationInterface, QueryRunner } from 'typeorm';

export const AUTH_TOKEN_PURPOSES = ['verify_email', 'reset_password'] as const;
export const SESSION_CLIENTS = ['web', 'extension', 'mobile'] as const;
const list = (values: readonly string[]) =>
  values.map((v) => `'${v}'`).join(', ');

/**
 * Accounts for the web portal (phase 3).
 *
 * - `users.password_hash` becomes nullable: Google-only accounts have none
 *   until they set one through "forgot password".
 * - `users.email_verified_at`: set by the verification link or by Google.
 * - `users.google_sub`: the Google account id (unique when present).
 * - `auth_tokens`: single-use, hashed tokens for email links (verification,
 *   password reset), cascading with the user.
 * - `auth_sessions.client`: which client holds the session (`web`,
 *   `extension`, `mobile`), so the portal can list and revoke them. Existing
 *   rows stay `NULL` (unknown).
 *
 * Down: Google-only accounts get an unusable password hash (`!`) so the
 * column can be `NOT NULL` again; they can still reset their password.
 */
export class AccountAuth1719400000000 implements MigrationInterface {
  name = 'AccountAuth1719400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamptz;`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN "google_sub" varchar(255);`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_google_sub" ON "users" ("google_sub") WHERE "google_sub" IS NOT NULL;`,
    );
    await queryRunner.query(`
      CREATE TABLE "auth_tokens" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "purpose" varchar(32) NOT NULL,
        "token_hash" char(64) NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "used_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "fk_auth_tokens_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "uq_auth_tokens_hash" UNIQUE ("token_hash"),
        CONSTRAINT "auth_tokens_purpose_check" CHECK ("purpose" IN (${list(AUTH_TOKEN_PURPOSES)}))
      );
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_auth_tokens_user" ON "auth_tokens" ("user_id", "purpose");`,
    );
    await queryRunner.query(`
      ALTER TABLE "auth_sessions" ADD COLUMN "client" varchar(16)
        CONSTRAINT "auth_sessions_client_check" CHECK ("client" IN (${list(SESSION_CLIENTS)}));
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auth_sessions" DROP COLUMN "client";`,
    );
    await queryRunner.query(`DROP TABLE "auth_tokens";`);
    await queryRunner.query(`DROP INDEX "uq_users_google_sub";`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "google_sub";`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "email_verified_at";`,
    );
    await queryRunner.query(
      `UPDATE "users" SET "password_hash" = '!' WHERE "password_hash" IS NULL;`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "password_hash" SET NOT NULL;`,
    );
  }
}
