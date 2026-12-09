import {
  TestAccessTokenModule,
  TEST_SESSION_ID,
  TEST_USER_ID,
} from './support/test-access-token.module';
import {
  Global,
  INestApplication,
  Module,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AiModule } from '../src/ai/ai.module';
import { ObservabilityModule } from '../src/observability/observability.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import configuration, { AuthConfig } from '../src/config/configuration';
import { UsageModule } from '../src/usage/usage.module';
import { UsageService } from '../src/usage/usage.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AiRequest } from '../src/ai/entities/ai-request.entity';
import { InsufficientBalanceException } from '../src/wallet/exceptions/insufficient-balance.exception';
import { MeterRequest } from '../src/usage/meter.types';
import { Sku } from '../src/wallet/price-book';
import { UsageMetric } from '../src/usage/usage.constants';

const USAGE = {
  replies_used: 1,
  replies_limit: null,
  screenshots_used: 0,
  screenshots_limit: null,
  wallet: { currency: 'VND', balance_vnd: 1000 },
};

const usage = {
  meter: jest.fn((input: MeterRequest<unknown>) => input.work()),
  getUsageSummary: jest.fn(),
  recordSpend: jest.fn(),
  providerCostMicroUsd: jest.fn().mockResolvedValue(0),
  recordProviderUsage: jest.fn().mockResolvedValue(undefined),
};

/** Stands in for UsageModule (which needs Postgres) in this DB-less spec. */
@Global()
@Module({
  providers: [
    { provide: UsageService, useValue: usage },
    { provide: getRepositoryToken(AiRequest), useValue: { insert: jest.fn() } },
  ],
  exports: [UsageService, getRepositoryToken(AiRequest)],
})
class FakeUsageModule {}

/**
 * Exercises the WS-4 AI endpoints end-to-end against the deterministic stub
 * provider (no DB, no external LLM; real JwtAuthGuard, usage mocked).
 * Validates DAI-124 §4 acceptance criteria AC-R1, AC-R3, AC-N1, AC-N2 at the
 * HTTP layer, and that the routes are authenticated and metered.
 */
describe('AI endpoints (e2e)', () => {
  let app: INestApplication;
  let token: string;

  const post = (path: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
        TestAccessTokenModule,
        ObservabilityModule,
        AiModule,
      ],
    })
      .overrideModule(UsageModule)
      .useModule(FakeUsageModule)
      .overrideProvider(getRepositoryToken(AiRequest))
      .useValue({ insert: jest.fn() })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const { jwtAccessSecret } = app
      .get(ConfigService)
      .getOrThrow<AuthConfig>('auth');
    token = await app.get(JwtService).signAsync(
      {
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        email: 'a@b.com',
        tier: 'free',
      },
      { secret: jwtAccessSecret, expiresIn: '5m' },
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    usage.meter.mockClear();
    usage.getUsageSummary.mockReset().mockResolvedValue(USAGE);
  });

  const conversation = [
    { sender: 'them', content: 'hey, fun weekend?' },
    { sender: 'me', content: 'pretty good! you?' },
  ];

  it('rejects calls without a bearer token (no anonymous LLM spend)', async () => {
    for (const [path, body] of [
      ['/ai/reply', { messages: conversation, tone: 'Flirty' }],
      ['/ai/rewrite', { text: 'ok', tone: 'Funny' }],
      ['/ai/analyze', { messages: conversation }],
    ] as const) {
      const res = await request(app.getHttpServer()).post(path).send(body);
      expect(res.status).toBe(401);
    }
    expect(usage.meter).not.toHaveBeenCalled();
  });

  it('POST /ai/reply returns >=1 reply tagged with the requested tone (AC-R1)', async () => {
    const res = await post('/ai/reply').send({
      messages: conversation,
      tone: 'Flirty',
      count: 2,
    });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.replies)).toBe(true);
    expect(res.body.replies.length).toBeGreaterThanOrEqual(1);
    expect(res.body.replies[0].tone).toBe('Flirty');
    expect(res.body.usage).toEqual(USAGE);
    // Sticker suggestions are keyboard-only.
    expect(res.body).not.toHaveProperty('sticker_tags');
    // Metered as one reply for the token's user and tier.
    expect(usage.meter).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: TEST_USER_ID,
        tier: 'free',
        charge: expect.objectContaining({
          metric: UsageMetric.Reply,
          sku: Sku.ReplySuggest,
        }),
        work: expect.any(Function),
      }),
    );
  });

  it('POST /ai/rewrite returns a rewritten draft (AC-R3)', async () => {
    const res = await post('/ai/rewrite').send({ text: 'ok', tone: 'Funny' });

    expect(res.status).toBe(200);
    expect(typeof res.body.text).toBe('string');
    expect(res.body.text.length).toBeGreaterThan(0);
    expect(usage.meter).toHaveBeenCalledTimes(1);
  });

  it('POST /ai/analyze returns structured analysis with a clamped score (AC-N1)', async () => {
    const res = await post('/ai/analyze').send({ messages: conversation });

    expect(res.status).toBe(200);
    expect(typeof res.body.summary).toBe('string');
    expect(res.body.summary.length).toBeGreaterThan(0);
    expect(Number.isInteger(res.body.interest_score)).toBe(true);
    expect(res.body.interest_score).toBeGreaterThanOrEqual(0);
    expect(res.body.interest_score).toBeLessThanOrEqual(100);
    expect(res.body.suggested_replies.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(res.body.red_flags)).toBe(true);
    expect(usage.meter).toHaveBeenCalledTimes(1);
  });

  it('returns 402 INSUFFICIENT_BALANCE when the wallet cannot fund the call', async () => {
    usage.meter.mockImplementationOnce(() =>
      Promise.reject(
        new InsufficientBalanceException({
          metric: UsageMetric.Reply,
          units: 1,
          requiredVnd: 50,
          balanceVnd: 0,
        }),
      ),
    );

    const res = await post('/ai/reply').send({
      messages: conversation,
      tone: 'Friendly',
    });

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
  });

  it('rejects an invalid tone with the common error envelope', async () => {
    const res = await post('/ai/reply').send({
      messages: conversation,
      tone: 'Sarcastic',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
    expect(res.body.error.code).toBeDefined();
  });

  it('rejects an empty conversation', async () => {
    const res = await post('/ai/analyze').send({ messages: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });
});
