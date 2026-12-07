import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * `POST /me/delete-account` (Google Play account-deletion requirement): the
 * password is required, and the account plus its data are gone afterwards,
 * except the payment record (kept with a NULL user for accounting).
 */
describe('Account deletion (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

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
    db = app.get<DataSource>(getDataSourceToken());
  });

  afterAll(async () => {
    await app?.close();
  });

  it('needs the right password, then deletes the account and its data', async () => {
    const email = `delete-${Date.now()}@example.com`;
    const signup = await http()
      .post('/auth/signup')
      .send({ email, password: 'password123' });
    const token: string = signup.body.access_token;
    const userId: string = signup.body.user.id;

    // Some data: a reply (usage counter + ai_requests row) and a paid order.
    await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({
        conversation: [{ sender: 'them', content: 'hi' }],
        tone: 'Friendly',
      });
    const [order] = await db.query(
      `INSERT INTO wallet_topup_orders (user_id, amount_vnd, status, link_expires_at)
       VALUES ($1, 29000, 'paid', now()) RETURNING id`,
      [userId],
    );

    const wrong = await http()
      .post('/me/delete-account')
      .set(auth(token))
      .send({ password: 'not-my-password' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('INVALID_PASSWORD');

    const ok = await http()
      .post('/me/delete-account')
      .set(auth(token))
      .send({ password: 'password123' });
    expect(ok.status).toBe(204);

    const count = async (sql: string) =>
      Number((await db.query(sql, [userId]))[0].n);
    expect(await count(`SELECT count(*) n FROM users WHERE id = $1`)).toBe(0);
    for (const table of [
      'auth_sessions',
      'usage_counters',
      'ai_requests',
      'wallets',
      'wallet_ledger',
      'usage_events',
    ]) {
      expect(
        await count(`SELECT count(*) n FROM ${table} WHERE user_id = $1`),
      ).toBe(0);
    }
    // The payment record stays, without the user.
    const kept: Array<{ user_id: string | null; status: string }> =
      await db.query(
        `SELECT user_id, status FROM wallet_topup_orders WHERE id = $1`,
        [order.id],
      );
    expect(kept).toEqual([{ user_id: null, status: 'paid' }]);

    expect((await http().get('/me').set(auth(token))).status).toBe(401);
    const login = await http()
      .post('/auth/login')
      .send({ email, password: 'password123' });
    expect(login.status).toBe(401);
  });

  it('requires authentication', async () => {
    const res = await http().post('/me/delete-account').send({ password: 'x' });
    expect(res.status).toBe(401);
  });
});
