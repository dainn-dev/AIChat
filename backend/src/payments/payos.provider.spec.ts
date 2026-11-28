import { createHmac } from 'crypto';
import { parseCreditPacks } from './credit-packs';
import {
  createLinkSignature,
  dataSignature,
  PayOsProvider,
} from './payos.provider';

const KEY = 'checksum-key';
const hmac = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

describe('payOS signing', () => {
  it('signs a payment link over the five fields in alphabetical order', () => {
    expect(
      createLinkSignature(KEY, {
        amountVnd: 29000,
        cancelUrl: 'https://x/cancel',
        description: 'AIChat 100001',
        orderCode: 100001,
        returnUrl: 'https://x/return',
      }),
    ).toBe(
      hmac(
        'amount=29000&cancelUrl=https://x/cancel&description=AIChat 100001' +
          '&orderCode=100001&returnUrl=https://x/return',
      ),
    );
  });

  it('signs webhook data with sorted keys, empty strings for null', () => {
    expect(
      dataSignature(KEY, { orderCode: 1, amount: 2, b: null, a: undefined }),
    ).toBe(hmac('a=&amount=2&b=&orderCode=1'));
  });

  describe('verifyWebhook', () => {
    const provider = new PayOsProvider({
      clientId: 'c',
      apiKey: 'k',
      checksumKey: KEY,
      baseUrl: 'http://invalid',
    });
    const data = {
      orderCode: 100001,
      amount: 29000,
      code: '00',
      reference: 'FT1',
    };

    it('accepts a correctly signed successful transfer', () => {
      expect(
        provider.verifyWebhook({
          code: '00',
          data,
          signature: dataSignature(KEY, data),
        }),
      ).toEqual({ orderCode: 100001, amountVnd: 29000, providerRef: 'FT1' });
    });

    it('rejects a tampered amount, a missing signature and a failed transfer', () => {
      const sig = dataSignature(KEY, data);
      expect(
        provider.verifyWebhook({
          data: { ...data, amount: 1 },
          signature: sig,
        }),
      ).toBeNull();
      expect(provider.verifyWebhook({ data })).toBeNull();
      expect(provider.verifyWebhook(null)).toBeNull();
      const failed = { ...data, code: '01' };
      expect(
        provider.verifyWebhook({
          data: failed,
          signature: dataSignature(KEY, failed),
        }),
      ).toBeNull();
    });
  });

  it('sends the signed body with API headers and maps PAID status', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            code: '00',
            data: {
              checkoutUrl: 'https://pay.payos.vn/web/x',
              qrCode: '000201',
              paymentLinkId: 'pl1',
            },
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            code: '00',
            data: { status: 'PAID', amountPaid: 29000 },
          }),
      });
    const provider = new PayOsProvider(
      {
        clientId: 'cid',
        apiKey: 'akey',
        checksumKey: KEY,
        baseUrl: 'https://api',
      },
      fetchMock as unknown as typeof fetch,
    );

    const link = await provider.createPaymentLink({
      orderCode: 100001,
      amountVnd: 29000,
      description: 'AIChat 100001',
      returnUrl: 'https://x/return',
      cancelUrl: 'https://x/cancel',
      expiresAt: new Date('2026-11-28T10:15:00Z'),
    });
    expect(link).toEqual({
      checkoutUrl: 'https://pay.payos.vn/web/x',
      qrCode: '000201',
      providerRef: 'pl1',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api/v2/payment-requests');
    expect(init.headers).toMatchObject({
      'x-client-id': 'cid',
      'x-api-key': 'akey',
    });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      orderCode: 100001,
      amount: 29000,
      expiredAt: 1795860900,
    });
    expect(body.signature).toHaveLength(64);

    expect(await provider.getStatus(100001)).toEqual({
      status: 'paid',
      amountPaidVnd: 29000,
    });
  });
});

describe('parseCreditPacks', () => {
  it('parses id=credits:price and defaults when unset', () => {
    expect(parseCreditPacks('a=10:5000')).toEqual([
      { id: 'a', credits: 10, priceVnd: 5000 },
    ]);
    expect(parseCreditPacks(undefined).map((p) => p.id)).toEqual([
      'p500',
      'p2000',
    ]);
  });

  it('throws on malformed, too cheap or duplicate packs', () => {
    expect(() => parseCreditPacks('a=10')).toThrow(/CREDIT_PACKS/);
    expect(() => parseCreditPacks('A B=10:5000')).toThrow(/CREDIT_PACKS/);
    expect(() => parseCreditPacks('a=10:500')).toThrow(/CREDIT_PACKS/);
    expect(() => parseCreditPacks('a=10:5000,a=20:9000')).toThrow(/duplicate/);
  });
});
