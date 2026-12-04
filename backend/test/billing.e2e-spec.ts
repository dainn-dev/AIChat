import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import {
  PAYMENT_GATEWAY,
  PaymentGateway,
} from '../src/billing/payment-gateway';
import { payosSignature } from '../src/billing/payos/payos.gateway';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

const KEY = 'e2e-checksum-key';

/** PayOS stand-in: real signature checks, no network. */
const gateway: PaymentGateway = {
  enabled: true,
  createLink: jest.fn(async ({ orderCode }: { orderCode: number }) => ({
    checkoutUrl: `https://pay.test/${orderCode}`,
    paymentLinkId: `pl-${orderCode}`,
  })),
  getStatus: jest.fn(async () => ({
    status: 'pending' as const,
    amountPaid: 0,
    reference: null,
  })),
  verifyWebhook(body: unknown) {
    const { data, signature } = body as {
      data: Record<string, unknown>;
      signature: string;
    };
    if (!data || payosSignature(data, KEY) !== signature) return null;
    return {
      orderCode: Number(data.orderCode),
      amount: Number(data.amount),
      reference: (data.reference as string) ?? null,
      success: data.code === '00',
    };
  },
};

const event = (orderCode: number, amount: number, key = KEY) => {
  const data = {
    orderCode,
    amount,
    description: `CP${orderCode}`,
    reference: `FT${orderCode}`,
    code: '00',
    desc: 'Thành công',
  };
  return {
    code: '00',
    desc: 'success',
    success: true,
    data,
    signature: payosSignature(data, key),
  };
};

/** Phase 4 billing against a migrated Postgres, with the PayOS gateway faked. */
describe('Billing (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let access: string;
  let refresh: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_GATEWAY)
      .useValue(gateway)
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
    db = app.get(DataSource);

    const res = await http()
      .post('/auth/signup')
      .send({
        email: `billing-${Date.now()}@example.com`,
        password: 'password123',
      });
    access = res.body.access_token;
    refresh = res.body.refresh_token;
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${access}` });

  it('lists plans publicly', async () => {
    const res = await http().get('/v1/billing/plans');
    expect(res.status).toBe(200);
    expect(res.body.currency).toBe('VND');
    expect(res.body.plans).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tier: 'plus', period: 'month', days: 30 }),
      ]),
    );
  });

  it('validates the checkout body and needs a token', async () => {
    expect(
      (
        await http()
          .post('/v1/billing/checkout')
          .send({ tier: 'plus', period: 'month' })
      ).status,
    ).toBe(401);
    const bad = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ tier: 'free', period: 'month' });
    expect(bad.status).toBe(400);
  });

  let orderCode: number;
  let amount: number;

  it('pays a checkout through the signed webhook, once', async () => {
    const checkout = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ tier: 'plus', period: 'month' });
    expect(checkout.status).toBe(201);
    orderCode = checkout.body.order_code;
    expect(checkout.body.checkout_url).toBe(`https://pay.test/${orderCode}`);

    // The same checkout again reuses the pending link.
    const again = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ tier: 'plus', period: 'month' });
    expect(again.body.order_code).toBe(orderCode);

    const before = await http().get('/v1/billing').set(auth());
    amount = before.body.orders[0].amount;
    expect(before.body).toMatchObject({ tier: 'free', tier_expires_at: null });
    expect(before.body.orders[0]).toMatchObject({
      order_code: orderCode,
      status: 'pending',
    });

    const forged = await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, amount, 'wrong-key'));
    expect(forged.status).toBe(400);
    expect(forged.body.error.code).toBe('INVALID_SIGNATURE');

    const paid = await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, amount));
    expect(paid.status).toBe(200);
    expect(paid.body).toEqual({ success: true });

    const after = await http().get('/v1/billing').set(auth());
    expect(after.body.tier).toBe('plus');
    const end = Date.parse(after.body.tier_expires_at);
    expect(end - Date.now()).toBeGreaterThan(29.9 * 24 * 3600 * 1000);
    expect(after.body.orders[0]).toMatchObject({
      status: 'paid',
      checkout_url: null,
    });

    // A repeated event changes nothing.
    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, amount))
      .expect(200);
    const repeat = await http().get('/v1/billing').set(auth());
    expect(repeat.body.tier_expires_at).toBe(after.body.tier_expires_at);
  });

  it('acknowledges events for unknown orders (the PayOS test event)', async () => {
    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(123, 3000))
      .expect(200);
  });

  it('puts the paid tier in refreshed tokens and lapses it after the end date', async () => {
    const rotated = await http()
      .post('/auth/refresh')
      .send({ refresh_token: refresh });
    expect(rotated.status).toBe(200);
    const claims = JSON.parse(
      Buffer.from(
        rotated.body.access_token.split('.')[1],
        'base64url',
      ).toString(),
    );
    expect(claims.tier).toBe('plus');
    access = rotated.body.access_token;

    const me = await http().get('/me').set(auth());
    await db.query(
      `UPDATE users SET tier_expires_at = now() - interval '1 minute' WHERE id = $1`,
      [me.body.user.id],
    );
    const lapsed = await http().get('/me').set(auth());
    expect(lapsed.body.tier).toBe('free');
    expect(lapsed.body.user.tier_expires_at).toBeNull();
  });

  it('keeps the payment record when the account is deleted', async () => {
    const me = await http().get('/me').set(auth());
    await http()
      .delete('/me')
      .set(auth())
      .send({ confirm_email: me.body.user.email, password: 'password123' })
      .expect(204);
    const [row] = await db.query(
      `SELECT user_id, status FROM payment_orders WHERE order_code = $1`,
      [orderCode],
    );
    expect(row).toEqual({ user_id: null, status: 'paid' });
  });
});
