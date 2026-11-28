import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { dataSignature } from '../src/payments/payos.provider';
import { STUB_CHECKSUM_KEY } from '../src/payments/stub-payment.provider';
import { utcDateKey } from '../src/usage/usage.service';

/**
 * Prepaid credits end to end (docs/credits-api.md), on the stub payment
 * provider (no payOS keys in tests). The stub verifies webhooks exactly like
 * payOS, with a fixed checksum key, so signing here exercises the real path.
 */
describe('Credits & payOS payments (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const conversation = [{ sender: 'them', content: 'tối nay rảnh không?' }];

  const signup = async (): Promise<{ token: string; userId: string }> => {
    const email = `credits-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const res = await http()
      .post('/auth/signup')
      .send({ email, password: 'password123' });
    expect(res.status).toBe(201);
    return { token: res.body.access_token, userId: res.body.user.id };
  };

  const webhook = (data: Record<string, unknown>, key = STUB_CHECKSUM_KEY) =>
    http()
      .post('/v1/payments/payos/webhook')
      .send({
        code: '00',
        desc: 'success',
        success: true,
        data,
        signature: dataSignature(key, data),
      });

  const paidData = (orderCode: number, amount: number) => ({
    orderCode,
    amount,
    description: `AIChat ${orderCode}`,
    accountNumber: '12345678',
    reference: `FT${orderCode}`,
    transactionDateTime: '2026-11-28 10:00:00',
    currency: 'VND',
    paymentLinkId: `stub-${orderCode}`,
    code: '00',
    desc: 'Thành công',
    counterAccountBankId: '',
    counterAccountBankName: '',
    counterAccountName: null,
    counterAccountNumber: null,
    virtualAccountName: '',
    virtualAccountNumber: '',
  });

  /** Uses up today's free reply quota (Free = 20/day). */
  const exhaustFreeQuota = (userId: string) =>
    db.query(
      `INSERT INTO usage_counters (user_id, metric, usage_date, count)
       VALUES ($1, 'reply', $2, 20)
       ON CONFLICT (user_id, metric, usage_date) DO UPDATE SET count = 20`,
      [userId, utcDateKey()],
    );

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

  it('lists the packs and a zero balance', async () => {
    const { token } = await signup();
    const res = await http().get('/v1/credits').set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.balance).toBe(0);
    expect(res.body.packs).toEqual(
      expect.arrayContaining([{ id: 'p500', credits: 500, price_vnd: 29000 }]),
    );
    expect(res.body.payments_available).toBe(true);
  });

  it('buys a pack: checkout, signed webhook, credits granted exactly once', async () => {
    const { token } = await signup();
    const created = await http()
      .post('/v1/credits/orders')
      .set(auth(token))
      .send({ pack_id: 'p500' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      pack_id: 'p500',
      credits: 500,
      amount_vnd: 29000,
      status: 'pending',
    });
    expect(created.body.checkout_url).toContain(
      String(created.body.order_code),
    );
    const { id, order_code: orderCode } = created.body;

    // Paid twice (payOS retries): credited once.
    expect((await webhook(paidData(orderCode, 29000))).body).toEqual({
      success: true,
    });
    await webhook(paidData(orderCode, 29000));

    const order = await http().get(`/v1/credits/orders/${id}`).set(auth(token));
    expect(order.body.status).toBe('paid');
    expect(order.body.paid_at).toEqual(expect.any(String));
    expect(
      (await http().get('/v1/credits').set(auth(token))).body.balance,
    ).toBe(500);
  });

  it('ignores a bad signature, an underpayment and an unknown order', async () => {
    const { token } = await signup();
    const { body } = await http()
      .post('/v1/credits/orders')
      .set(auth(token))
      .send({ pack_id: 'p500' });

    await webhook(paidData(body.order_code, 29000), 'wrong-key');
    await webhook(paidData(body.order_code, 10000));
    // payOS's webhook-URL check sends orderCode 123: answered 200, no effect.
    const probe = await webhook(paidData(123, 29000));
    expect(probe.status).toBe(200);

    const order = await http()
      .get(`/v1/credits/orders/${body.id}`)
      .set(auth(token));
    expect(order.body.status).toBe('pending');
    expect(
      (await http().get('/v1/credits').set(auth(token))).body.balance,
    ).toBe(0);
  });

  it('spends a credit once the free quota is used up, and 429s at zero', async () => {
    const { token, userId } = await signup();
    await exhaustFreeQuota(userId);

    const blocked = await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({ conversation, tone: 'Friendly' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('QUOTA_EXCEEDED');

    const { body } = await http()
      .post('/v1/credits/orders')
      .set(auth(token))
      .send({ pack_id: 'p500' });
    await webhook(paidData(body.order_code, 29000));

    const res = await http()
      .post('/v1/keyboard/reply')
      .set(auth(token))
      .send({ conversation, tone: 'Friendly' });
    expect(res.status).toBe(200);
    expect(res.body.usage).toMatchObject({ replies_used: 20, credits: 499 });

    const ledger: Array<{ reason: string; delta: number }> = await db.query(
      `SELECT reason, delta FROM credit_ledger WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    expect(ledger).toEqual([
      { reason: 'purchase', delta: 500 },
      { reason: 'consume', delta: -1 },
    ]);
  });

  it('keeps orders owner-scoped and rejects unknown packs', async () => {
    const a = await signup();
    const b = await signup();
    const { body } = await http()
      .post('/v1/credits/orders')
      .set(auth(a.token))
      .send({ pack_id: 'p500' });

    const foreign = await http()
      .get(`/v1/credits/orders/${body.id}`)
      .set(auth(b.token));
    expect(foreign.status).toBe(404);

    const unknown = await http()
      .post('/v1/credits/orders')
      .set(auth(a.token))
      .send({ pack_id: 'free-money' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('UNKNOWN_PACK');

    expect((await http().get('/v1/credits')).status).toBe(401);
  });

  it('serves the payOS return and cancel pages', async () => {
    const ret = await http().get('/v1/payments/return');
    expect(ret.status).toBe(200);
    expect(ret.headers['content-type']).toContain('text/html');
    expect((await http().get('/v1/payments/cancel')).status).toBe(200);
  });
});
