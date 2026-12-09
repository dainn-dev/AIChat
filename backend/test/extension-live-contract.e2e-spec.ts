import {
  TestAccessTokenModule,
  TEST_SESSION_ID,
  TEST_USER_IDS,
} from './support/test-access-token.module';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import configuration, { AuthConfig } from '../src/config/configuration';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { AiPipelineService } from '../src/ai/pipeline/ai-pipeline.service';
import { UsageService } from '../src/usage/usage.service';
import { UsageMetric } from '../src/usage/usage.constants';
import { Sku } from '../src/wallet/price-book';
import { InsufficientBalanceException } from '../src/wallet/exceptions/insufficient-balance.exception';
import { ExtensionController } from '../src/extension/extension.controller';
import { ExtensionService } from '../src/extension/extension.service';
import { LiveController } from '../src/live/live.controller';
import { LiveService } from '../src/live/live.service';

/**
 * Browser extension HTTP contract (`/v1/ext/*`, `/v1/live/*`), NO database.
 * Real controllers, services, JwtAuthGuard, pipe and filter; the AI pipeline
 * and usage are mocked. Pins validation, wallet charges, error codes and the SSE
 * format of `/v1/live/hints`. Contract: docs/extension-api.md.
 */
describe('Extension contract (e2e, no DB)', () => {
  let app: NestExpressApplication;
  const tokens: Record<string, string> = {};

  const pipeline = { completeText: jest.fn(), streamText: jest.fn() };
  const usage = {
    meter: jest.fn(),
    currentSession: jest.fn(),
    getUsageSummary: jest.fn(),
  };

  const http = () => request(app.getHttpServer());
  const as = (tier: string) => ({ Authorization: `Bearer ${tokens[tier]}` });
  const hints = {
    preset: 'meeting',
    suggestion_type: 'target',
    spoken: 'en',
    reading: 'vi',
    question: 'Can you take this?',
    recent: 'Others: hi',
    context: '',
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
        TestAccessTokenModule,
      ],
      controllers: [ExtensionController, LiveController],
      providers: [
        ExtensionService,
        LiveService,
        { provide: AiPipelineService, useValue: pipeline },
        { provide: UsageService, useValue: usage },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useBodyParser('json', { limit: '4mb' });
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
    for (const tier of ['free', 'plus', 'pro']) {
      tokens[tier] = await app.get(JwtService).signAsync(
        {
          sub: TEST_USER_IDS[tier],
          sid: TEST_SESSION_ID,
          email: 'a@b.com',
          tier,
        },
        { secret: jwtAccessSecret, expiresIn: '5m' },
      );
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    usage.meter.mockImplementation(
      ({ work }: { work: () => Promise<unknown> }) => work(),
    );
    usage.currentSession.mockReturnValue(undefined);
    usage.getUsageSummary.mockResolvedValue({
      wallet: { currency: 'VND', balance_vnd: 100_000 },
      metrics: {},
    });
  });

  it('needs a token', async () => {
    const res = await http()
      .post('/v1/ext/translate')
      .send({ text: 'hi', lang: 'vi' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  describe('/v1/ext', () => {
    it('translates and returns only the answer', async () => {
      pipeline.completeText.mockResolvedValue('<result>Xin chào</result>');
      const res = await http()
        .post('/v1/ext/translate')
        .set(as('free'))
        .send({ text: 'Hello', lang: 'vi' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        texts: ['Xin chào'],
        usage: {
          wallet: { currency: 'VND', balance_vnd: 100_000 },
          metrics: {},
        },
      });
    });

    it('rejects unknown fields such as a model or key', async () => {
      const res = await http()
        .post('/v1/ext/translate')
        .set(as('pro'))
        .send({ text: 'Hello', lang: 'vi', model: 'gpt-x', api_key: 'sk-1' });
      expect(res.status).toBe(400);
      expect(pipeline.completeText).not.toHaveBeenCalled();
    });

    it('allows wallet-funded auto-translate on the legacy Free tier', async () => {
      pipeline.completeText.mockResolvedValue('<result>Xin chào</result>');
      const res = await http()
        .post('/v1/ext/translate')
        .set(as('free'))
        .send({ text: 'Hello', lang: 'vi', auto: true });
      expect(res.status).toBe(200);
      expect(res.body.texts).toEqual(['Xin chào']);
      // Auto-translate uses the translate-message price: 20₫ + 7₫ per 100 chars.
      expect(usage.meter).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: TEST_USER_IDS.free,
          tier: 'free',
          charge: expect.objectContaining({
            sku: Sku.TranslateMessage,
            metric: UsageMetric.Assist,
            units: 1,
          }),
          surface: 'extension',
          work: expect.any(Function),
        }),
      );
    });

    it('answers 402 INSUFFICIENT_BALANCE when the wallet cannot reserve work', async () => {
      usage.meter.mockRejectedValue(
        new InsufficientBalanceException({
          metric: UsageMetric.Assist,
          units: 1,
          requiredVnd: 50,
          balanceVnd: 25,
        }),
      );
      const res = await http()
        .post('/v1/ext/tone')
        .set(as('free'))
        .send({ text: 'hey', tone: 'Formal' });
      expect(res.status).toBe(402);
      expect(res.body.error).toMatchObject({
        code: 'INSUFFICIENT_BALANCE',
        details: {
          metric: 'assist',
          units: 1,
          required_vnd: 50,
          balance_vnd: 25,
        },
      });
    });

    it('answers 502 AI_BAD_OUTPUT on reasoning', async () => {
      pipeline.completeText.mockResolvedValue(
        'Okay, so the user wants this in Vietnamese.',
      );
      const res = await http()
        .post('/v1/ext/draft')
        .set(as('free'))
        .send({ text: 'hey', action: 'improve' });
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('AI_BAD_OUTPUT');
    });
  });

  describe('/v1/live', () => {
    it('translates a subtitle line with a glossary', async () => {
      pipeline.completeText.mockResolvedValue('Triển khai xong');
      const res = await http()
        .post('/v1/live/translate')
        .set(as('free'))
        .send({
          text: 'Deploy done',
          from: 'auto',
          to: 'vi',
          terms: [{ source: 'Deploy', target: 'Triển khai' }],
        });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ text: 'Triển khai xong' });
      expect(pipeline.completeText.mock.calls[0][0].user).toContain(
        'Deploy = Triển khai',
      );
      expect(usage.meter).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: TEST_USER_IDS.free,
          tier: 'free',
          charge: expect.objectContaining({
            sku: Sku.LiveSubtitleLine,
            metric: UsageMetric.Assist,
            units: 1,
          }),
          surface: 'live',
          work: expect.any(Function),
        }),
      );
    });

    it('validates language codes', async () => {
      const res = await http()
        .post('/v1/live/translate')
        .set(as('free'))
        .send({ text: 'x', from: 'auto', to: 'Vietnamese' });
      expect(res.status).toBe(400);
    });

    it('streams hints as server-sent events', async () => {
      pipeline.streamText.mockImplementation(
        async (_p, _t, _c, onDelta: (d: string) => void) => {
          onDelta('- Yes');
          onDelta(', I can');
          return '- Yes, I can';
        },
      );
      const res = await http()
        .post('/v1/live/hints')
        .set(as('plus'))
        .send(hints);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/event-stream/);
      const events = res.text
        .split('\n\n')
        .filter(Boolean)
        .map((e) => JSON.parse(e.replace(/^data: /, '')));
      expect(events).toEqual([
        { delta: '- Yes' },
        { delta: ', I can' },
        { done: true, silent: false },
      ]);
    });

    it('streams wallet-funded hints on the legacy Free tier', async () => {
      pipeline.streamText.mockImplementation(
        async (_p, _t, _c, onDelta: (d: string) => void) => {
          onDelta('- Yes');
          return '- Yes';
        },
      );
      const res = await http()
        .post('/v1/live/hints')
        .set(as('free'))
        .send(hints);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/event-stream/);
      expect(res.text).toContain('"done":true');
      // Priced by the characters sent: 40₫ + 8₫ per started 1,000.
      expect(usage.meter).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: TEST_USER_IDS.free,
          tier: 'free',
          charge: expect.objectContaining({
            sku: Sku.LiveHints,
            metric: UsageMetric.Copilot,
            units: 1,
          }),
          surface: 'live',
          work: expect.any(Function),
        }),
      );
    });

    it('reports a failure after the first delta inside the stream', async () => {
      pipeline.streamText.mockImplementation(
        async (_p, _t, _c, onDelta: (d: string) => void) => {
          onDelta('- Ye');
          throw new Error('upstream died with sk-secret');
        },
      );
      const res = await http()
        .post('/v1/live/hints')
        .set(as('plus'))
        .send(hints);
      expect(res.status).toBe(200);
      expect(res.text).toContain('"error":{"code":"INTERNAL_ERROR"');
      expect(res.text).not.toContain('sk-secret');
    });

    it('reads a screen frame above the default body limit on the legacy Free tier', async () => {
      pipeline.completeText.mockResolvedValue('Slide: Roadmap');
      const image = `data:image/jpeg;base64,${'A'.repeat(1_000_000)}`;
      const res = await http()
        .post('/v1/live/vision')
        .set(as('free'))
        .send({ image, language: 'vi' });
      expect(res.status).toBe(200);
      expect(res.body.text).toBe('Slide: Roadmap');
      expect(usage.meter).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: TEST_USER_IDS.free,
          tier: 'free',
          charge: expect.objectContaining({
            sku: Sku.LiveVision,
            metric: UsageMetric.Vision,
            units: 1,
          }),
          surface: 'live',
          work: expect.any(Function),
        }),
      );
    });

    it('refuses anything but an image data URL', async () => {
      const res = await http()
        .post('/v1/live/vision')
        .set(as('plus'))
        .send({ image: 'https://example.com/a.png', language: 'vi' });
      expect(res.status).toBe(400);
    });

    it('returns a meeting review', async () => {
      pipeline.completeText.mockResolvedValue(
        '{"overall":"Done","decisions":[],"action_items":[],"open_questions":[]}',
      );
      const res = await http().post('/v1/live/review').set(as('plus')).send({
        preset: 'meeting',
        dialogue: 'Me: ship it',
        has_mic: true,
        language: 'vi',
      });
      expect(res.status).toBe(200);
      expect(res.body.review).toMatchObject({
        kind: 'minutes',
        overall: 'Done',
      });
    });
  });
});
