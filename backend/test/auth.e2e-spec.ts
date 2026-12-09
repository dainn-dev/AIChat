import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * End-to-end coverage of the auth surface (WS-3 / DAI-127) against a real
 * PostgreSQL (provided by CI's `postgres` service, with migrations applied).
 * Exercises acceptance criteria AC-A1..A5 plus refresh-token rotation and
 * logout revocation.
 */
describe('Auth (e2e)', () => {
  let app: INestApplication;
  const email = `signup-${Date.now()}@example.com`;
  const password = 'password123';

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

  const http = () => request(app.getHttpServer());

  it('AC-A1: signup returns 201 with tokens and a zeroed free-tier user', async () => {
    const res = await http()
      .post('/auth/signup')
      .send({ email, password, display_name: 'E2E User' });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(email);
    expect(res.body.user.tier).toBe('free');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.access_token).toEqual(expect.any(String));
    expect(res.body.refresh_token).toEqual(expect.any(String));

    // Historical counters start at zero and the wallet has no periodic limits.
    const me = await http()
      .get('/me')
      .set('Authorization', `Bearer ${res.body.access_token}`);
    expect(me.status).toBe(200);
    expect(me.body.usage).toMatchObject({
      replies_used: 0,
      replies_limit: null,
      screenshots_used: 0,
      screenshots_limit: null,
      wallet: { currency: 'VND', balance_vnd: 0 },
      metrics: {
        assist: {
          used: 0,
          limit: null,
          period: 'day',
        },
        stt_seconds: {
          used: 0,
          limit: null,
          period: 'month',
        },
      },
    });
    expect(res.body.user).toMatchObject({
      email_verified: false,
      has_password: true,
      google_linked: false,
    });
  });

  it('AC-A2: signing up with an existing email returns 409', async () => {
    const res = await http().post('/auth/signup').send({ email, password });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('AC-A3: login with valid credentials returns access + refresh tokens', async () => {
    const res = await http().post('/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    expect(res.body.access_token).toEqual(expect.any(String));
    expect(res.body.refresh_token).toEqual(expect.any(String));
  });

  it('rejects login with a wrong password (401)', async () => {
    const res = await http()
      .post('/auth/login')
      .send({ email, password: 'wrong-password' });
    expect(res.status).toBe(401);
  });

  it('AC-A4: refresh issues a new access token and rotates the refresh token', async () => {
    const login = await http().post('/auth/login').send({ email, password });
    const oldRefresh = login.body.refresh_token;

    const refreshed = await http()
      .post('/auth/refresh')
      .send({ refresh_token: oldRefresh });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toEqual(expect.any(String));
    expect(refreshed.body.refresh_token).toEqual(expect.any(String));
    expect(refreshed.body.refresh_token).not.toBe(oldRefresh);

    // The new access token authenticates /me.
    const me = await http()
      .get('/me')
      .set('Authorization', `Bearer ${refreshed.body.access_token}`);
    expect(me.status).toBe(200);

    // Rotation: the old refresh token can no longer be used.
    const reused = await http()
      .post('/auth/refresh')
      .send({ refresh_token: oldRefresh });
    expect(reused.status).toBe(401);
  });

  it('logout rejects both access tokens issued before and after refresh', async () => {
    const login = await http().post('/auth/login').send({ email, password });
    const rotated = await http()
      .post('/auth/refresh')
      .send({ refresh_token: login.body.refresh_token });
    expect(rotated.status).toBe(200);
    const refresh = rotated.body.refresh_token;

    const out = await http()
      .post('/auth/logout')
      .send({ refresh_token: refresh });
    expect(out.status).toBe(204);

    const afterLogout = await http()
      .post('/auth/refresh')
      .send({ refresh_token: refresh });
    expect(afterLogout.status).toBe(401);
    for (const access of [login.body.access_token, rotated.body.access_token]) {
      expect(
        (await http().get('/me').set('Authorization', `Bearer ${access}`))
          .status,
      ).toBe(401);
    }
  });

  describe('AC-A5: protected routes require a valid access token', () => {
    it('rejects /me with no token', async () => {
      const res = await http().get('/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects /me with a malformed token', async () => {
      const res = await http()
        .get('/me')
        .set('Authorization', 'Bearer not-a-real-jwt');
      expect(res.status).toBe(401);
    });
  });

  describe('account (phase 3)', () => {
    const accountEmail = `account-${Date.now()}@example.com`;
    let access: string;
    const bearer = () => ({ Authorization: `Bearer ${access}` });

    beforeAll(async () => {
      const res = await http()
        .post('/auth/signup')
        .send({ email: accountEmail, password, client: 'web' });
      access = res.body.access_token;
    });

    it('forgot password answers 204 for any email', async () => {
      for (const e of [accountEmail, `nobody-${Date.now()}@example.com`]) {
        const res = await http()
          .post('/auth/password/forgot')
          .send({ email: e });
        expect(res.status).toBe(204);
      }
    });

    it('rate limits repeated password-reset requests', async () => {
      const target = `rate-${Date.now()}@example.com`;
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await http()
          .post('/auth/password/forgot')
          .send({ email: target });
        expect(res.status).toBe(204);
      }
      const limited = await http()
        .post('/auth/password/forgot')
        .send({ email: target });
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toEqual(expect.any(String));
      expect(limited.body).toEqual({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Try again later.',
          details: { retry_after_seconds: expect.any(Number) },
        },
      });
    });

    it('rejects a made-up email link', async () => {
      const res = await http()
        .post('/auth/email/verify')
        .send({ token: 'x'.repeat(43) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_LINK');
    });

    it('lists sessions by client and mints one for the extension', async () => {
      const minted = await http()
        .post('/me/sessions')
        .set(bearer())
        .send({ client: 'extension' });
      expect(minted.status).toBe(201);
      const list = await http().get('/me/sessions').set(bearer());
      expect(list.body.map((s: { client: string }) => s.client).sort()).toEqual(
        ['extension', 'web'],
      );

      const ext = list.body.find(
        (s: { client: string }) => s.client === 'extension',
      );
      expect(
        (await http().delete(`/me/sessions/${ext.id}`).set(bearer())).status,
      ).toBe(204);
      const refresh = await http()
        .post('/auth/refresh')
        .send({ refresh_token: minted.body.refresh_token });
      expect(refresh.status).toBe(401);
      expect(
        (
          await http()
            .get('/me')
            .set('Authorization', `Bearer ${minted.body.access_token}`)
        ).status,
      ).toBe(401);
      expect((await http().get('/me').set(bearer())).status).toBe(200);
    });

    it('changes the profile and the password', async () => {
      const profile = await http()
        .patch('/me/profile')
        .set(bearer())
        .send({ display_name: 'New Name' });
      expect(profile.body.display_name).toBe('New Name');

      const wrong = await http()
        .post('/me/password')
        .set(bearer())
        .send({ current_password: 'nope-nope', new_password: 'password456' });
      expect(wrong.status).toBe(403);
      const other = await http()
        .post('/auth/login')
        .send({ email: accountEmail, password });
      expect(other.status).toBe(200);
      const ok = await http().post('/me/password').set(bearer()).send({
        current_password: password,
        new_password: 'password456',
        client: 'web',
      });
      expect(ok.status).toBe(200);
      for (const stale of [access, other.body.access_token]) {
        expect(
          (await http().get('/me').set('Authorization', `Bearer ${stale}`))
            .status,
        ).toBe(401);
      }
      expect(
        (
          await http()
            .get('/me')
            .set('Authorization', `Bearer ${ok.body.access_token}`)
        ).status,
      ).toBe(200);
      const login = await http()
        .post('/auth/login')
        .send({ email: accountEmail, password: 'password456' });
      expect(login.status).toBe(200);
      access = login.body.access_token;
    });

    it('answers 503 for Google sign-in when it is not configured', async () => {
      const res = await http()
        .post('/auth/google')
        .send({ id_token: 'x'.repeat(40) });
      expect([401, 503]).toContain(res.status);
    });

    it('deletes the account', async () => {
      const res = await http()
        .delete('/me')
        .set(bearer())
        .send({ confirm_email: accountEmail, password: 'password456' });
      expect(res.status).toBe(204);
      const login = await http()
        .post('/auth/login')
        .send({ email: accountEmail, password: 'password456' });
      expect(login.status).toBe(401);
    });
  });
});
