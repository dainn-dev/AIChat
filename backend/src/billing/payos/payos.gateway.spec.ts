import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PayosGateway, payosSignature } from './payos.gateway';

const KEY = 'checksum-test-key';
const config = (payos: Record<string, string | undefined>) =>
  ({
    getOrThrow: () => ({
      payos: { baseUrl: 'https://payos.test', ...payos },
    }),
  }) as unknown as ConfigService;
const keys = { clientId: 'cid', apiKey: 'akey', checksumKey: KEY };

const hmac = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

describe('payosSignature', () => {
  it('signs key-sorted pairs, with null as empty and arrays as JSON', () => {
    expect(payosSignature({ b: 2, a: 'x', c: null, d: undefined }, KEY)).toBe(
      hmac('a=x&b=2&c='),
    );
    expect(payosSignature({ items: [{ q: 1, n: 'a' }] }, KEY)).toBe(
      hmac('items=[{"n":"a","q":1}]'),
    );
  });

  it('matches the create-link string from the PayOS docs', () => {
    const data = {
      orderCode: 123,
      amount: 2000,
      description: 'CP123',
      returnUrl: 'https://r',
      cancelUrl: 'https://c',
    };
    expect(payosSignature(data, KEY)).toBe(
      hmac(
        'amount=2000&cancelUrl=https://c&description=CP123&orderCode=123&returnUrl=https://r',
      ),
    );
  });
});

describe('PayosGateway', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  const reply = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status }),
    );

  it('is disabled without all three keys', async () => {
    const g = new PayosGateway(config({ clientId: 'x', apiKey: 'y' }));
    expect(g.enabled).toBe(false);
    await expect(g.getStatus(1)).rejects.toThrow('not configured');
    expect(g.verifyWebhook({ data: {}, signature: 'x' })).toBeNull();
  });

  it('creates a signed link with the keys only in headers', async () => {
    reply({
      code: '00',
      desc: 'success',
      data: {
        checkoutUrl: 'https://pay.payos.vn/web/abc',
        paymentLinkId: 'abc',
      },
    });
    const g = new PayosGateway(config(keys));
    const res = await g.createLink({
      orderCode: 100001,
      amount: 99000,
      description: 'CP100001',
      returnUrl: 'https://portal/billing/orders/100001',
      cancelUrl: 'https://portal/billing/orders/100001',
      expiresAt: new Date('2026-12-01T00:15:00Z'),
    });
    expect(res).toEqual({
      checkoutUrl: 'https://pay.payos.vn/web/abc',
      paymentLinkId: 'abc',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://payos.test/v2/payment-requests');
    expect(init.headers).toMatchObject({
      'x-client-id': 'cid',
      'x-api-key': 'akey',
    });
    const body = JSON.parse(init.body);
    expect(body.expiredAt).toBe(Date.parse('2026-12-01T00:15:00Z') / 1000);
    expect(body.signature).toBe(
      hmac(
        'amount=99000&cancelUrl=https://portal/billing/orders/100001&description=CP100001&orderCode=100001&returnUrl=https://portal/billing/orders/100001',
      ),
    );
    expect(init.body).not.toContain(KEY);
  });

  it('throws on a PayOS error code even with HTTP 200', async () => {
    reply({ code: '231', desc: 'Đơn thanh toán đã tồn tại', data: null });
    await expect(
      new PayosGateway(config(keys)).createLink({
        orderCode: 1,
        amount: 1,
        description: 'x',
        returnUrl: 'r',
        cancelUrl: 'c',
        expiresAt: new Date(),
      }),
    ).rejects.toThrow('231');
  });

  it('maps link status', async () => {
    const g = new PayosGateway(config(keys));
    reply({
      code: '00',
      data: {
        status: 'PAID',
        amountPaid: 99000,
        transactions: [{ reference: 'FT1' }],
      },
    });
    expect(await g.getStatus(5)).toEqual({
      status: 'paid',
      amountPaid: 99000,
      reference: 'FT1',
    });
    reply({ code: '00', data: { status: 'PROCESSING', amountPaid: 0 } });
    expect((await g.getStatus(5)).status).toBe('pending');
    reply({ code: '00', data: { status: 'CANCELLED' } });
    expect((await g.getStatus(5)).status).toBe('cancelled');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://payos.test/v2/payment-requests/5',
    );
  });

  describe('verifyWebhook', () => {
    const data = {
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      accountNumber: '12345678',
      reference: 'TF230204212323',
      transactionDateTime: '2023-02-04 18:25:00',
      currency: 'VND',
      paymentLinkId: '124c33293c43417ab7879e14c8d9eb18',
      code: '00',
      desc: 'Thành công',
      counterAccountBankId: '',
      counterAccountBankName: '',
      counterAccountName: '',
      counterAccountNumber: '',
      virtualAccountName: '',
      virtualAccountNumber: '',
    };
    const g = () => new PayosGateway(config(keys));

    it('accepts a correctly signed event', () => {
      const signature = payosSignature(data, KEY);
      expect(
        g().verifyWebhook({ code: '00', success: true, data, signature }),
      ).toEqual({
        orderCode: 123,
        amount: 3000,
        reference: 'TF230204212323',
        success: true,
      });
    });

    it('rejects a changed amount, a wrong key or a missing signature', () => {
      const signature = payosSignature(data, KEY);
      expect(
        g().verifyWebhook({ data: { ...data, amount: 3 }, signature }),
      ).toBeNull();
      expect(
        g().verifyWebhook({ data, signature: payosSignature(data, 'other') }),
      ).toBeNull();
      expect(g().verifyWebhook({ data })).toBeNull();
      expect(g().verifyWebhook('junk')).toBeNull();
    });

    it('reads success from the signed data only', () => {
      const failed = { ...data, code: '01' };
      const res = g().verifyWebhook({
        code: '00',
        success: true,
        data: failed,
        signature: payosSignature(failed, KEY),
      });
      expect(res?.success).toBe(false);
    });
  });
});
