import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * End-to-end QA of the keyboard backend contract (P4-1 / DAI-136). Verifies the
 * three endpoints work over the pipeline, require auth, and are metered into
 * per-user usage history (each call increments `replies_used`).
 */
describe('Keyboard contract P4-1 (e2e)', () => {
  let app: INestApplication;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const signup = async (): Promise<string> => {
    const email = `kbd-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const res = await http()
      .post('/auth/signup')
      .send({ email, password: 'password123' });
    expect(res.status).toBe(201);
    return res.body.access_token as string;
  };

  const conversation = [
    { sender: 'them', content: 'hey, fun weekend?' },
    { sender: 'me', content: 'pretty good! you?' },
  ];

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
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
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects unauthenticated keyboard calls with 401', async () => {
    const res = await http()
      .post('/v1/keyboard/reply')
      .send({ conversation, tone: 'Friendly' });
    expect(res.status).toBe(401);
  });

  it('POST /v1/keyboard/reply returns tone-tagged suggestions + usage', async () => {
    const token = await signup();
    const res = await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({ platform: 'whatsapp', conversation, tone: 'Flirty', count: 2 });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.suggestions)).toBe(true);
    expect(res.body.suggestions.length).toBeGreaterThanOrEqual(1);
    expect(res.body.suggestions[0].tone).toBe('Flirty');
    // Stub provider's deterministic sticker suggestions.
    expect(res.body.sticker_tags).toEqual(['great', 'yes']);
    // Not opted into memory (default) → nothing persisted (Android Phase 0).
    expect(res.body.conversation_id).toBeNull();
    // Usage is historical; wallet billing has no periodic quota.
    expect(res.body.usage.replies_used).toBe(1);
    expect(res.body.usage.replies_limit).toBeNull();
    expect(res.body.usage.wallet).toEqual({ currency: 'VND', balance_vnd: 0 });
  });

  it('POST /v1/keyboard/rewrite returns rewritten text + usage', async () => {
    const token = await signup();
    const res = await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'ok sounds good', tone: 'Professional' });

    expect(res.status).toBe(200);
    expect(typeof res.body.text).toBe('string');
    expect(res.body.text.length).toBeGreaterThan(0);
    expect(res.body.usage.replies_used).toBe(1);
  });

  it('POST /v1/keyboard/translate returns translated text + usage', async () => {
    const token = await signup();
    const res = await http()
      .post('/v1/keyboard/translate')
      .set(auth(token))
      .send({ text: 'hen gap lai nhe', target_lang: 'en', source_lang: 'vi' });

    expect(res.status).toBe(200);
    expect(typeof res.body.text).toBe('string');
    expect(res.body.text.length).toBeGreaterThan(0);
    expect(res.body.usage.replies_used).toBe(1);
  });

  it('POST /v1/keyboard/proofread returns corrected text and meters one reply', async () => {
    const token = await signup();
    const prior = await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'hi', tone: 'Funny' });
    const usedBefore = prior.body.usage.replies_used as number;

    const res = await http()
      .post('/v1/keyboard/proofread')
      .set(auth(token))
      .send({ text: 'helo' });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe('(proofread) helo');
    expect(res.body.usage.replies_used).toBe(usedBefore + 1);
  });

  it('POST /v1/keyboard/summarize returns a summary and meters one reply', async () => {
    const token = await signup();
    const prior = await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'hi', tone: 'Funny' });
    const usedBefore = prior.body.usage.replies_used as number;

    const res = await http()
      .post('/v1/keyboard/summarize')
      .set(auth(token))
      .send({ text: 'a long message to condense', lang: 'en' });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe('- (summary) a long message to condense');
    expect(res.body.usage.replies_used).toBe(usedBefore + 1);
  });

  it('POST /v1/keyboard/compose returns composed text and meters one reply', async () => {
    const token = await signup();
    const prior = await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'hi', tone: 'Funny' });
    const usedBefore = prior.body.usage.replies_used as number;

    const res = await http()
      .post('/v1/keyboard/compose')
      .set(auth(token))
      .send({ instruction: 'thank my landlord', tone: 'Formal' });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe('(composed) thank my landlord');
    expect(res.body.usage.replies_used).toBe(usedBefore + 1);
  });

  it('POST /v1/keyboard/chat returns an answer and meters one reply', async () => {
    const token = await signup();
    const prior = await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'hi', tone: 'Funny' });
    const usedBefore = prior.body.usage.replies_used as number;

    const res = await http()
      .post('/v1/keyboard/chat')
      .set(auth(token))
      .send({
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'ok' },
          { role: 'user', content: 'what is 2+2?' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe('(assistant) what is 2+2?');
    expect(res.body.usage.replies_used).toBe(usedBefore + 1);
  });

  it('shares one per-user counter across reply/rewrite/translate', async () => {
    const token = await signup();
    await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({ conversation, tone: 'Friendly' });
    await http()
      .post('/v1/keyboard/rewrite')
      .set(auth(token))
      .send({ text: 'hi', tone: 'Funny' });
    const third = await http()
      .post('/v1/keyboard/translate')
      .set(auth(token))
      .send({ text: 'hi', target_lang: 'es' });

    // reply + rewrite + translate all hit the same daily counter.
    expect(third.body.usage.replies_used).toBe(3);
  });

  it('validates payloads (bad tone → 400)', async () => {
    const token = await signup();
    const res = await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({ conversation, tone: 'Sarcastic' });
    expect(res.status).toBe(400);
  });
});
