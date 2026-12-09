import { writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseConfig } from '../config/configuration';
import { buildDataSourceOptions } from './data-source-options';

const baseConfig: DatabaseConfig = {
  host: 'localhost',
  port: 5432,
  user: 'aichat',
  password: 'aichat',
  name: 'aichat',
  ssl: false,
};

describe('buildDataSourceOptions - ssl', () => {
  it('disables ssl entirely when DATABASE_SSL is false', () => {
    const options = buildDataSourceOptions(baseConfig);
    expect((options as { ssl?: unknown }).ssl).toBe(false);
  });

  it('verifies the server certificate by default when ssl is enabled', () => {
    const options = buildDataSourceOptions({ ...baseConfig, ssl: true });
    expect((options as { ssl?: { rejectUnauthorized?: boolean } }).ssl).toEqual(
      { rejectUnauthorized: true },
    );
  });

  it('still verifies when ssl is enabled via a connection url', () => {
    const options = buildDataSourceOptions({
      ...baseConfig,
      url: 'postgres://aichat:aichat@localhost:5432/aichat',
      ssl: true,
    });
    expect((options as { ssl?: { rejectUnauthorized?: boolean } }).ssl).toEqual(
      { rejectUnauthorized: true },
    );
  });

  it.each(['sslmode=verify-full', 'ssl=true', 'sslrootcert=ca.pem'])(
    'keeps TLS settings out of DATABASE_URL (%s)',
    (query) => {
      expect(() =>
        buildDataSourceOptions({
          ...baseConfig,
          url: `postgres://localhost/aichat?${query}`,
          ssl: true,
        }),
      ).toThrow('Configure Postgres TLS with DATABASE_SSL and DATABASE_SSL_CA');
    },
  );

  it('trusts an inline PEM CA bundle', () => {
    const pem = '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----';
    const options = buildDataSourceOptions({
      ...baseConfig,
      ssl: true,
      sslCa: pem,
    });
    expect(
      (options as { ssl?: { ca?: string; rejectUnauthorized?: boolean } }).ssl,
    ).toEqual({ rejectUnauthorized: true, ca: pem });
  });

  it('reads a CA bundle from a filesystem path', () => {
    const pem =
      '-----BEGIN CERTIFICATE-----\nfrom-file\n-----END CERTIFICATE-----';
    const dir = mkdtempSync(join(tmpdir(), 'db-ssl-ca-'));
    const path = join(dir, 'ca.pem');
    try {
      writeFileSync(path, pem);

      const options = buildDataSourceOptions({
        ...baseConfig,
        ssl: true,
        sslCa: path,
      });
      expect(
        (options as { ssl?: { ca?: string; rejectUnauthorized?: boolean } })
          .ssl,
      ).toEqual({ rejectUnauthorized: true, ca: pem });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
