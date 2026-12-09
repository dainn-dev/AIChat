import { NodeEnv, validateEnv } from './env.validation';

describe('validateEnv', () => {
  it('accepts an empty config and applies defaults', () => {
    const result = validateEnv({});
    expect(result.PORT).toBe(3000);
    expect(result.NODE_ENV).toBe('development');
  });

  it('coerces string PORT/DATABASE_PORT from the environment', () => {
    const result = validateEnv({ PORT: '3999', DATABASE_PORT: '5432' });
    expect(result.PORT).toBe(3999);
    expect(result.DATABASE_PORT).toBe(5432);
  });

  it('rejects an out-of-range port', () => {
    expect(() => validateEnv({ PORT: '70000' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  describe('wallet billing', () => {
    it('coerces positive integer top-up settings', () => {
      const result = validateEnv({
        WALLET_MIN_TOPUP_VND: '20000',
        WALLET_MAX_TOPUP_VND: '5000000',
        WALLET_TOPUP_STEP_VND: '5000',
      });
      expect(result.WALLET_MIN_TOPUP_VND).toBe(20_000);
      expect(result.WALLET_MAX_TOPUP_VND).toBe(5_000_000);
      expect(result.WALLET_TOPUP_STEP_VND).toBe(5_000);
    });

    it.each([
      [{ WALLET_TOPUP_STEP_VND: 0 }, 'WALLET_TOPUP_STEP_VND'],
      [
        { WALLET_MIN_TOPUP_VND: 20_000, WALLET_MAX_TOPUP_VND: 10_000 },
        'WALLET_MAX_TOPUP_VND',
      ],
      [
        { WALLET_MIN_TOPUP_VND: 10_500, WALLET_TOPUP_STEP_VND: 1_000 },
        'WALLET_MIN_TOPUP_VND',
      ],
      [
        { WALLET_MAX_TOPUP_VND: 10_000_500, WALLET_TOPUP_STEP_VND: 1_000 },
        'WALLET_MAX_TOPUP_VND',
      ],
    ])('rejects invalid wallet configuration %j', (config, field) => {
      expect(() => validateEnv(config)).toThrow(field);
    });
  });

  describe('production safety', () => {
    const safe = {
      NODE_ENV: NodeEnv.Production,
      JWT_ACCESS_SECRET: 'jwt-'.padEnd(40, 'x'),
      RATE_LIMIT_KEY_SECRET: 'rate-'.padEnd(40, 'y'),
      CORS_ORIGINS: 'https://app.example.com',
      PORTAL_URL: 'https://app.example.com',
    };

    it('accepts explicit origins and secrets', () => {
      expect(() => validateEnv(safe)).not.toThrow();
    });

    it.each([
      ['JWT_ACCESS_SECRET', 'short'],
      ['RATE_LIMIT_KEY_SECRET', 'short'],
      ['CORS_ORIGINS', '*'],
      ['PORTAL_URL', 'http://app.example.com'],
    ])('rejects unsafe %s', (name, value) => {
      expect(() => validateEnv({ ...safe, [name]: value })).toThrow(name);
    });

    it('requires separate JWT and rate-limit secrets', () => {
      expect(() =>
        validateEnv({ ...safe, RATE_LIMIT_KEY_SECRET: safe.JWT_ACCESS_SECRET }),
      ).toThrow('must differ');
    });

    it('rejects disabling Postgres TLS certificate verification', () => {
      expect(() =>
        validateEnv({
          ...safe,
          DATABASE_SSL_REJECT_UNAUTHORIZED_OVERRIDE: 'true',
        }),
      ).toThrow('DATABASE_SSL_REJECT_UNAUTHORIZED_OVERRIDE');
    });
  });

  it('rejects an excessive trusted-proxy hop count', () => {
    expect(() =>
      validateEnv({ NODE_ENV: NodeEnv.Development, TRUST_PROXY_HOPS: 11 }),
    ).toThrow('TRUST_PROXY_HOPS');
  });
});
