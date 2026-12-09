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

describe('speech provider credentials', () => {
  const names = [
    'STT_PROVIDER',
    'STT_API_KEY',
    'SONIOX_API_KEY',
    'DEEPGRAM_API_KEY',
  ] as const;

  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env });
    for (const name of names) delete process.env[name];
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['soniox', 'SONIOX_API_KEY', 'DEEPGRAM_API_KEY'],
    ['deepgram', 'DEEPGRAM_API_KEY', 'SONIOX_API_KEY'],
  ] as const)('uses only the matching key for %s', (provider, own, other) => {
    process.env.STT_PROVIDER = provider;
    process.env[other] = 'other-key';
    process.env[own] = '   ';
    expect(() => configuration()).toThrow(`requires ${own}`);
    process.env[own] = ' matching-key ';
    expect(configuration().stt).toMatchObject({
      provider,
      apiKey: 'matching-key',
    });
  });

  it('defaults to the keyless stub, then auto-detects with Soniox precedence', () => {
    expect(configuration().stt.provider).toBe('stub');
    process.env.DEEPGRAM_API_KEY = 'deepgram-fixture';
    expect(configuration().stt).toMatchObject({
      provider: 'deepgram',
      apiKey: 'deepgram-fixture',
    });
    process.env.SONIOX_API_KEY = 'soniox-fixture';
    expect(configuration().stt).toMatchObject({
      provider: 'soniox',
      apiKey: 'soniox-fixture',
    });
    process.env.STT_PROVIDER = 'stub';
    expect(configuration().stt.provider).toBe('stub');
    expect(configuration().stt).not.toHaveProperty('apiKey');
  });

  it('rejects a legacy generic key even when a vendor key is present, without disclosing it', () => {
    process.env.STT_PROVIDER = 'soniox';
    process.env.SONIOX_API_KEY = 'soniox-fixture';
    process.env.STT_API_KEY = 'legacy-fixture';
    expect(() => configuration()).toThrow(
      /^STT_API_KEY is no longer supported\. Move it to SONIOX_API_KEY or DEEPGRAM_API_KEY, as appropriate, and unset STT_API_KEY\.$/,
    );
  });

  it('rejects unknown providers rather than silently choosing another', () => {
    process.env.STT_PROVIDER = 'typo';
    process.env.SONIOX_API_KEY = 'soniox-fixture';
    expect(() => configuration()).toThrow(
      'STT_PROVIDER must be soniox, deepgram, or stub.',
    );
  });
});
