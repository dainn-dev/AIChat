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
const TOPUP_VND = 100_000;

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
    description: `CW${orderCode}`,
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

/** Wallet billing against a migrated Postgres, with the PayOS gateway faked. */
describe('Billing (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let access: string;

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
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${access}` });

  it('publishes wallet pricing and keeps the old plans route as an empty compatibility alias', async () => {
    const config = await http().get('/v1/billing/config').expect(200);
    expect(config.body).toMatchObject({
      currency: 'VND',
      enabled: true,
      min_topup_vnd: 10_000,
      max_topup_vnd: 10_000_000,
      topup_step_vnd: 1_000,
      price_book_version: '2026-12-04',
      min_charge_vnd: 10,
    });
    expect(config.body.prices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sku: 'translate.message',
          unit: 'request',
          base_vnd: 20,
          min_fee_vnd: 10,
          input_vnd_per_1k: 70,
        }),
        expect.objectContaining({
          sku: 'speech.translate',
          unit: 'second',
          vnd_per_second: 3,
        }),
      ]),
    );

    const legacy = await http().get('/v1/billing/plans').expect(200);
    expect(legacy.body).toMatchObject({ currency: 'VND', plans: [] });
  });

  it('requires auth for itemized usage and scopes entries to their owner', async () => {
    await http().get('/v1/billing/usage').expect(401);
    const me = await http().get('/me').set(auth()).expect(200);
    const [eventRow] = await db.query(
      `INSERT INTO usage_events
        (user_id, sku, surface, status, held_vnd, charged_vnd, shadow_charge_vnd,
         price_version, usd_vnd_rate, chars_in, input_tokens, output_tokens, provider_calls, settled_at)
       VALUES ($1, 'translate.message', 'extension', 'settled', 30, 22, 22,
               '2026-12-04', 26500, 200, 50, 10, 1, now()) RETURNING id`,
      [me.body.user.id],
    );
    const page = await http().get('/v1/billing/usage').set(auth()).expect(200);
    expect(page.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: eventRow.id,
          charged_vnd: 22,
          size: { chars: 200 },
        }),
      ]),
    );
    const detail = await http()
      .get(`/v1/billing/usage/${eventRow.id}`)
      .set(auth())
      .expect(200);
    expect(detail.body).toMatchObject({
      input_tokens: 50,
      output_tokens: 10,
      provider_calls: 1,
    });
    expect(detail.body).not.toHaveProperty('provider_cost_micro_usd');
  });

  it('validates arbitrary top-up amounts and needs a token', async () => {
    await http()
      .post('/v1/billing/checkout')
      .send({ amount: TOPUP_VND })
      .expect(401);

    const belowMinimum = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ amount: 9_000 });
    expect(belowMinimum.status).toBe(400);
    expect(belowMinimum.body.error.code).toBe('INVALID_TOPUP_AMOUNT');

    const wrongStep = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ amount: 10_500 });
    expect(wrongStep.status).toBe(400);
    expect(wrongStep.body.error.code).toBe('INVALID_TOPUP_AMOUNT');

    await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ amount: TOPUP_VND, tier: 'plus' })
      .expect(400);
  });

  let orderCode: number;

  it('credits an exact top-up through the signed webhook exactly once', async () => {
    const checkout = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ amount: TOPUP_VND });
    expect(checkout.status).toBe(201);
    orderCode = checkout.body.order_code;
    expect(checkout.body.checkout_url).toBe(`https://pay.test/${orderCode}`);

    // The same payable amount reuses its pending link.
    const again = await http()
      .post('/v1/billing/checkout')
      .set(auth())
      .send({ amount: TOPUP_VND });
    expect(again.body.order_code).toBe(orderCode);

    const before = await http().get('/v1/billing').set(auth()).expect(200);
    expect(before.body.balance_vnd).toBe(0);
    expect(before.body.orders[0]).toMatchObject({
      order_code: orderCode,
      amount_vnd: TOPUP_VND,
      status: 'pending',
    });
    expect(before.body.transactions).toEqual([]);

    const forged = await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, TOPUP_VND, 'wrong-key'));
    expect(forged.status).toBe(400);
    expect(forged.body.error.code).toBe('INVALID_SIGNATURE');

    // An underpayment is acknowledged to PayOS but cannot mint wallet funds.
    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, TOPUP_VND - 1_000))
      .expect(200);
    expect((await http().get('/v1/billing').set(auth())).body.balance_vnd).toBe(
      0,
    );

    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, TOPUP_VND))
      .expect(200, { success: true });

    const after = await http().get('/v1/billing').set(auth()).expect(200);
    expect(after.body.balance_vnd).toBe(TOPUP_VND);
    expect(after.body.orders[0]).toMatchObject({
      status: 'paid',
      amount_vnd: TOPUP_VND,
      checkout_url: null,
    });
    expect(after.body.transactions).toEqual([
      expect.objectContaining({
        delta_vnd: TOPUP_VND,
        balance_after_vnd: TOPUP_VND,
        reason: 'topup',
      }),
    ]);

    // A repeated event changes neither the balance nor the ledger.
    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(orderCode, TOPUP_VND))
      .expect(200);
    const repeat = await http().get('/v1/billing').set(auth()).expect(200);
    expect(repeat.body.balance_vnd).toBe(TOPUP_VND);
    expect(repeat.body.transactions).toHaveLength(1);

    const me = await http().get('/me').set(auth()).expect(200);
    expect(me.body.usage.wallet).toEqual({
      currency: 'VND',
      balance_vnd: TOPUP_VND,
    });
    expect(me.body.usage.replies_limit).toBeNull();
  });

  it('acknowledges events for unknown orders (the PayOS test event)', async () => {
    await http()
      .post('/v1/billing/payos/webhook')
      .send(event(123, 3_000))
      .expect(200);
  });

  it('keeps the top-up order when the account is deleted', async () => {
    const me = await http().get('/me').set(auth());
    await http()
      .delete('/me')
      .set(auth())
      .send({ confirm_email: me.body.user.email, password: 'password123' })
      .expect(204);
    const [row] = await db.query(
      `SELECT user_id, status, amount_vnd FROM wallet_topup_orders WHERE order_code = $1`,
      [orderCode],
    );
    expect(row).toEqual({
      user_id: null,
      status: 'paid',
      amount_vnd: TOPUP_VND,
    });
  });
});
