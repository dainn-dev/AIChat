import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration';
import { validateEnv } from '../config/env.validation';
import { buildDataSourceOptions } from '../database/data-source-options';
import { PRICE_BOOK_VERSION } from '../wallet/price-book';
import {
  seedProviderPriceDefaults,
  shadowUsageReport,
} from '../usage/shadow-report';

async function main(): Promise<void> {
  validateEnv(process.env);
  const cfg = configuration();
  const dataSource = new DataSource(buildDataSourceOptions(cfg.database));
  await dataSource.initialize();
  try {
    const llm = cfg.llm;
    await seedProviderPriceDefaults(
      dataSource,
      llm.prices,
      0,
      PRICE_BOOK_VERSION,
    );
    const daysArg = process.argv.find((arg) => arg.startsWith('--days='));
    const days = Number(daysArg?.slice('--days='.length) ?? 14);
    const rows = await shadowUsageReport(dataSource, days);
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err: unknown) => {
  new Logger('usage-shadow-report').error(
    `Report failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exitCode = 1;
});
