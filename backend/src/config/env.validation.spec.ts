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
  });

  it('rejects an excessive trusted-proxy hop count', () => {
    expect(() =>
      validateEnv({ NODE_ENV: NodeEnv.Development, TRUST_PROXY_HOPS: 11 }),
    ).toThrow('TRUST_PROXY_HOPS');
  });
});
