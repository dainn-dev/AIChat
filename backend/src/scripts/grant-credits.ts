import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration';
import { validateEnv } from '../config/env.validation';
import { DatabaseModule } from '../database/database.module';
import { CreditsService } from '../usage/credits.service';
import { parseArgs } from './script-args';

/** Config + DB only: boots without Redis, the LLM provider or HTTP. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnv,
    }),
    DatabaseModule,
  ],
  providers: [CreditsService],
})
class GrantCreditsScriptModule {}

/**
 * Grants prepaid credits by hand (testers, support refunds):
 *   npm run credits:grant -- --email a@b.com --credits 100 [--note "beta tester"]
 * Written to `credit_ledger` with reason `admin`.
 */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const email = args.email?.trim().toLowerCase();
  const credits = Number(args.credits);
  if (!email) throw new Error('Missing --email');
  if (!Number.isSafeInteger(credits) || credits <= 0 || credits > 1_000_000) {
    throw new Error('--credits must be an integer from 1 to 1000000');
  }

  const app = await NestFactory.createApplicationContext(
    GrantCreditsScriptModule,
    { logger: ['warn', 'error'] },
  );
  try {
    const dataSource = app.get<DataSource>(getDataSourceToken());
    const users: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM users WHERE lower(email) = $1`,
      [email],
    );
    if (!users.length) throw new Error(`No user with email ${email}`);
    const credits_ = app.get(CreditsService);
    await dataSource.transaction((manager) =>
      credits_.grant(manager, users[0].id, credits, 'admin', {
        note: args.note === 'true' ? undefined : args.note,
      }),
    );
    process.stdout.write(
      `Granted ${credits} credits. Balance: ${await credits_.balance(users[0].id)}\n`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  new Logger('grant-credits').error(
    `Grant failed: ${(err as Error)?.message ?? 'unknown error'}`,
  );
  process.exitCode = 1;
});
