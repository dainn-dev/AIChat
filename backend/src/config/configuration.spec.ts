import configuration from './configuration';

describe('configuration', () => {
  const changed = [
    'JWT_ACCESS_SECRET',
    'NODE_ENV',
    'WALLET_CHARGING_ENABLED',
    'WALLET_MIN_TOPUP_VND',
  ] as const;
  const original = Object.fromEntries(
    changed.map((name) => [name, process.env[name]]),
  ) as Record<(typeof changed)[number], string | undefined>;

  afterEach(() => {
    for (const name of changed) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  });

  it('falls back to the dev JWT secret when JWT_ACCESS_SECRET is blank', () => {
    // `.env.example` ships `JWT_ACCESS_SECRET=` — an empty string, not unset.
    process.env.JWT_ACCESS_SECRET = '';
    expect(configuration().auth.jwtAccessSecret).toBe(
      'dev-access-secret-change-me',
    );
  });

  it('uses JWT_ACCESS_SECRET when set', () => {
    process.env.JWT_ACCESS_SECRET = 'real-secret';
    expect(configuration().auth.jwtAccessSecret).toBe('real-secret');
  });

  it('charges wallets by default only in production', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.WALLET_CHARGING_ENABLED;
    expect(configuration().wallet.chargingEnabled).toBe(false);

    process.env.NODE_ENV = 'production';
    expect(configuration().wallet.chargingEnabled).toBe(true);

    process.env.WALLET_CHARGING_ENABLED = 'false';
    expect(configuration().wallet.chargingEnabled).toBe(false);
  });

  it('maps wallet top-up boundaries; prices live in the price book', () => {
    process.env.WALLET_MIN_TOPUP_VND = '25000';
    const wallet = configuration().wallet;
    expect(wallet.minTopupVnd).toBe(25_000);
    expect(wallet.maxTopupVnd).toBe(10_000_000);
    expect(wallet.topupStepVnd).toBe(1_000);
    expect('prices' in wallet).toBe(false);
  });
});
