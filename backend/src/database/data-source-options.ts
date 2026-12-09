import { readFileSync } from 'fs';
import { TlsOptions } from 'tls';
import { DataSourceOptions } from 'typeorm';
import { DatabaseConfig } from '../config/configuration';

/**
 * Builds the `ssl` option for the pg driver from a `DatabaseConfig`.
 *
 * Certificate verification is ON by default whenever SSL is requested — the
 * driver validates the server's certificate chain and hostname like any
 * other TLS client. `sslCa` lets a private/self-signed CA be trusted
 * explicitly (a PEM string, or a filesystem path to one).
 */
function buildSslOptions(cfg: DatabaseConfig): TlsOptions | false {
  if (!cfg.ssl) return false;

  const ca = cfg.sslCa
    ? cfg.sslCa.includes('BEGIN CERTIFICATE')
      ? cfg.sslCa
      : readFileSync(cfg.sslCa, 'utf8')
    : undefined;

  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
  };
}

/**
 * Builds TypeORM connection options shared by the runtime (NestJS) and the
 * migration CLI, so both connect to the same database in exactly the same way.
 *
 * `synchronize` is always false — schema changes go through migrations only
 * (WS-2 owns the actual schema).
 */
export function buildDataSourceOptions(cfg: DatabaseConfig): DataSourceOptions {
  if (cfg.url) {
    // pg merges connection-string options after the explicit ssl object.
    // Keep all TLS policy in the same place for both runtime and migrations.
    let url: URL;
    try {
      url = new URL(cfg.url);
    } catch {
      throw new Error(
        'DATABASE_URL must be a valid PostgreSQL connection URL.',
      );
    }
    if (
      [...url.searchParams.keys()].some((key) =>
        /^ssl|^uselibpqcompat$/i.test(key),
      )
    ) {
      throw new Error(
        'Configure Postgres TLS with DATABASE_SSL and DATABASE_SSL_CA, not DATABASE_URL query parameters.',
      );
    }
  }
  const ssl = buildSslOptions(cfg);
  const base = {
    type: 'postgres' as const,
    entities: [__dirname + '/../**/*.entity{.ts,.js}'],
    // `!(*.spec)` excludes colocated migration specs (e.g.
    // `*-CoreSchema.spec.ts`); under the ts-node CLI the glob would otherwise
    // import them and crash `migration:run` on Jest globals (`describe`).
    migrations: [__dirname + '/migrations/!(*.spec){.ts,.js}'],
    migrationsTableName: 'migrations',
    synchronize: false,
    logging: false,
  };

  if (cfg.url) {
    return {
      ...base,
      url: cfg.url,
      ssl,
    };
  }

  return {
    ...base,
    host: cfg.host,
    port: cfg.port,
    username: cfg.user,
    password: cfg.password,
    database: cfg.name,
    ssl,
  };
}
