import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Records what each wallet charge or refund paid for: the price-book SKU and
 * the price-book version (`src/wallet/price-book.ts`). Existing rows keep NULL.
 */
export class WalletLedgerSku1720300000000 implements MigrationInterface {
  name = 'WalletLedgerSku1720300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wallet_ledger" ADD COLUMN IF NOT EXISTS "sku" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_ledger" ADD COLUMN IF NOT EXISTS "price_version" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wallet_ledger" DROP COLUMN IF EXISTS "price_version"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_ledger" DROP COLUMN IF EXISTS "sku"`,
    );
  }
}
