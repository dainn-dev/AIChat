import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration';
import { validateEnv } from '../config/env.validation';
import { DatabaseModule } from '../database/database.module';
import { formatSpendReport, loadSpendReport } from '../usage/spend-report';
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
})
class SpendReportScriptModule {}

/**
 * Prints AI spend per UTC day (from `ai_requests`) and the top users by spend
 * (from `spend_counters`). Read-only, metadata only:
 *   npm run spend:report -- [--days 7] [--top 10]
 */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const days = args.days ? Number(args.days) : 7;
  const top = args.top ? Number(args.top) : 10;
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new Error('--days must be an integer from 1 to 366');
  }
  if (!Number.isInteger(top) || top < 0) {
    throw new Error('--top must be a non-negative integer');
  }

  const app = await NestFactory.createApplicationContext(
    SpendReportScriptModule,
    { logger: ['warn', 'error'] },
  );
  try {
    const report = await loadSpendReport(
      app.get<DataSource>(getDataSourceToken()),
      days,
      top,
    );
    process.stdout.write(`${formatSpendReport(report, days)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  new Logger('spend-report').error(
    `Report failed: ${(err as Error)?.message ?? 'unknown error'}`,
  );
  process.exitCode = 1;
});
