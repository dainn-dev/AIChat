import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import configuration, { AuthConfig } from '../src/config/configuration';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { KeyboardController } from '../src/keyboard/keyboard.controller';
import { KeyboardService } from '../src/keyboard/keyboard.service';

/**
 * AI writing tools HTTP contract (proofread, and later summarize / compose /
 * chat) — NO database. Real controller + JwtAuthGuard and the same global
 * ValidationPipe/filter as `main.ts`, with KeyboardService mocked.
 */
describe('Keyboard writing tools contract (e2e, no DB)', () => {
  let app: INestApplication;
  let auth: { Authorization: string };

  const keyboard = {
    proofread: jest.fn(),
    summarize: jest.fn(),
    compose: jest.fn(),
  };

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
      ],
      controllers: [KeyboardController],
      providers: [{ provide: KeyboardService, useValue: keyboard }],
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
    const token = await app
      .get(JwtService)
      .signAsync(
        { sub: 'user-1', email: 'a@b.com', tier: 'free' },
        { secret: jwtAccessSecret, expiresIn: '5m' },
      );
    auth = { Authorization: `Bearer ${token}` };
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    keyboard.proofread.mockResolvedValue({ text: 'hello', usage: {} });
    keyboard.summarize.mockResolvedValue({ text: '- hi', usage: {} });
    keyboard.compose.mockResolvedValue({ text: 'composed', usage: {} });
  });

  describe('POST /v1/keyboard/proofread', () => {
    it('passes the validated text to the service', async () => {
      const res = await http()
        .post('/v1/keyboard/proofread')
        .set(auth)
        .send({ text: 'helo' })
        .expect(200);
      expect(res.body.text).toBe('hello');
      const [user, dto] = keyboard.proofread.mock.calls[0];
      expect(user.sub).toBe('user-1');
      expect(dto).toEqual({ text: 'helo' });
    });

    it('rejects unknown fields and over-long text', async () => {
      await http()
        .post('/v1/keyboard/proofread')
        .set(auth)
        .send({ text: 'a', tone: 'Formal' })
        .expect(400);
      await http()
        .post('/v1/keyboard/proofread')
        .set(auth)
        .send({ text: 'x'.repeat(2001) })
        .expect(400);
      expect(keyboard.proofread).not.toHaveBeenCalled();
    });

    it.each([
      ['empty text', { text: '' }],
      ['missing text', {}],
      ['NUL in text', { text: 'a\u0000b' }],
    ])('rejects %s', async (_label, body) => {
      await http()
        .post('/v1/keyboard/proofread')
        .set(auth)
        .send(body)
        .expect(400);
    });

    it('requires auth', async () => {
      await http()
        .post('/v1/keyboard/proofread')
        .send({ text: 'a' })
        .expect(401);
    });
  });

  describe('POST /v1/keyboard/summarize', () => {
    it('passes text and lang to the service (8000 chars is accepted)', async () => {
      const text = 'x'.repeat(8000);
      const res = await http()
        .post('/v1/keyboard/summarize')
        .set(auth)
        .send({ text, lang: 'vi' })
        .expect(200);
      expect(res.body.text).toBe('- hi');
      const [user, dto] = keyboard.summarize.mock.calls[0];
      expect(user.sub).toBe('user-1');
      expect(dto).toEqual({ text, lang: 'vi' });
    });

    it('rejects over-long text, an unknown lang and unknown fields', async () => {
      await http()
        .post('/v1/keyboard/summarize')
        .set(auth)
        .send({ text: 'x'.repeat(8001) })
        .expect(400);
      await http()
        .post('/v1/keyboard/summarize')
        .set(auth)
        .send({ text: 'a', lang: 'fr' })
        .expect(400);
      await http()
        .post('/v1/keyboard/summarize')
        .set(auth)
        .send({ text: 'a', tone: 'Formal' })
        .expect(400);
      expect(keyboard.summarize).not.toHaveBeenCalled();
    });

    it.each([
      ['empty text', { text: '' }],
      ['missing text', {}],
      ['NUL in text', { text: 'a\u0000b' }],
    ])('rejects %s', async (_label, body) => {
      await http()
        .post('/v1/keyboard/summarize')
        .set(auth)
        .send(body)
        .expect(400);
    });

    it('requires auth', async () => {
      await http()
        .post('/v1/keyboard/summarize')
        .send({ text: 'a' })
        .expect(401);
    });
  });

  describe('POST /v1/keyboard/compose', () => {
    it('passes instruction, tone and lang to the service', async () => {
      const res = await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'thank my landlord', tone: 'Formal', lang: 'vi' })
        .expect(200);
      expect(res.body.text).toBe('composed');
      const [user, dto] = keyboard.compose.mock.calls[0];
      expect(user.sub).toBe('user-1');
      expect(dto).toEqual({
        instruction: 'thank my landlord',
        tone: 'Formal',
        lang: 'vi',
      });
    });

    it('accepts a 2000-char instruction and rejects 2001', async () => {
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'x'.repeat(2000) })
        .expect(200);
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'x'.repeat(2001) })
        .expect(400);
    });

    it('rejects an unknown tone, lang and unknown fields', async () => {
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'a', tone: 'Grumpy' })
        .expect(400);
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'a', lang: 'fr' })
        .expect(400);
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send({ instruction: 'a', text: 'b' })
        .expect(400);
    });

    it.each([
      ['empty instruction', { instruction: '' }],
      ['missing instruction', {}],
      ['NUL in instruction', { instruction: 'a\u0000b' }],
    ])('rejects %s', async (_label, body) => {
      await http()
        .post('/v1/keyboard/compose')
        .set(auth)
        .send(body)
        .expect(400);
    });

    it('requires auth', async () => {
      await http()
        .post('/v1/keyboard/compose')
        .send({ instruction: 'a' })
        .expect(401);
    });
  });
});
