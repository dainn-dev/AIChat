import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration';
import { validateEnv } from '../config/env.validation';
import { buildDataSourceOptions } from '../database/data-source-options';
import { dailyBillingReport } from '../usage/daily-billing-report';

async function main(): Promise<void> {
  validateEnv(process.env);
  const dataSource = new DataSource(
    buildDataSourceOptions(configuration().database),
  );
  await dataSource.initialize();
  try {
    const arg = process.argv.find((value) => value.startsWith('--date='));
    const day =
      arg?.slice('--date='.length) ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
      throw new Error('date must be YYYY-MM-DD');
    process.stdout.write(
      `${JSON.stringify(await dailyBillingReport(dataSource, day), null, 2)}\n`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  new Logger('billing-daily-report').error(
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
});
