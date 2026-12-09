import {
  TestAccessTokenModule,
  TEST_SESSION_ID,
  TEST_USER_ID,
} from './support/test-access-token.module';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import configuration, { AuthConfig } from '../src/config/configuration';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { PosthogService } from '../src/observability/posthog.service';
import { TelemetryController } from '../src/telemetry/telemetry.controller';
import { TelemetryService } from '../src/telemetry/telemetry.service';

/**
 * `POST /v1/telemetry/events` contract — NO database. Real controller, real
 * JwtAuthGuard, real service and the global ValidationPipe; PostHog mocked.
 * Pins that the payload cannot carry free text and that the account id never
 * reaches PostHog.
 */
describe('Telemetry (e2e, no DB)', () => {
  let app: INestApplication;
  let token: string;
  const posthog = { capture: jest.fn() };

  const INSTALL_ID = '3f1c2b9e-8d7a-4c6b-9e5f-1a2b3c4d5e6f';
  const batch = (events: unknown[], extra: object = {}) => ({
    install_id: INSTALL_ID,
    app_version: '0.8.5',
    sdk_int: 34,
    events,
    ...extra,
  });
  const post = (body: unknown) =>
    request(app.getHttpServer())
      .post('/v1/telemetry/events')
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
        TestAccessTokenModule,
      ],
      controllers: [TelemetryController],
      providers: [
        TelemetryService,
        { provide: PosthogService, useValue: posthog },
      ],
    }).compile();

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

  beforeEach(() => posthog.capture.mockReset());

  it('requires a bearer token', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/telemetry/events')
      .send(batch([{ name: 'capture', app: 'zalo', result: 'found' }]));
    expect(res.status).toBe(401);
  });

  it('forwards capture, ai_error and crash events under the install id only', async () => {
    const res = await post(
      batch([
        { name: 'capture', app: 'zalo', result: 'found', messages: 12 },
        { name: 'ai_error', action: 'chat', error: 'upstream', status: 502 },
        {
          name: 'crash',
          exceptions: ['java.lang.IllegalStateException', 'a.b$c'],
          frames: [
            'com.aichat.keyboard.ai.AiAssistController.apply(AiAssistController.kt:539)',
            'a.b.c(SourceFile:3)',
            'java.lang.Thread.run(Native Method)',
          ],
          thread: 'main',
        },
      ]),
    );

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: 3, dropped: 0 });
    expect(posthog.capture).toHaveBeenCalledTimes(3);
    for (const [distinctId] of posthog.capture.mock.calls) {
      expect(distinctId).toBe(INSTALL_ID);
    }
    expect(JSON.stringify(posthog.capture.mock.calls)).not.toContain(
      TEST_USER_ID,
    );
    expect(posthog.capture).toHaveBeenCalledWith(
      INSTALL_ID,
      'app_capture',
      expect.objectContaining({
        app: 'zalo',
        result: 'found',
        messages: 12,
        app_version: '0.8.5',
        $process_person_profile: false,
      }),
    );
  });

  it('drops events missing the fields their name needs', async () => {
    const res = await post(
      batch([
        { name: 'capture', app: 'zalo' },
        { name: 'ai_error', action: 'reply', error: 'network' },
      ]),
    );
    expect(res.body).toEqual({ accepted: 1, dropped: 1 });
  });

  it.each([
    [
      'an unknown field (free text)',
      { name: 'capture', app: 'zalo', result: 'found', text: 'hi' },
    ],
    [
      'an unknown app id',
      { name: 'capture', app: 'com.secret.app', result: 'found' },
    ],
    [
      'an exception message',
      { name: 'crash', exceptions: ['java.lang.Error: anh yêu em'] },
    ],
    [
      'a frame with free text',
      { name: 'crash', exceptions: ['E'], frames: ['tin nhắn bí mật'] },
    ],
  ])('rejects %s with 400', async (_label, event) => {
    const res = await post(batch([event]));
    expect(res.status).toBe(400);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it('rejects a batch over 50 events or without a UUID install id', async () => {
    const event = { name: 'capture', app: 'zalo', result: 'found' };
    expect((await post(batch(Array(51).fill(event)))).status).toBe(400);
    expect(
      (await post(batch([event], { install_id: 'user@example.com' }))).status,
    ).toBe(400);
  });
});
