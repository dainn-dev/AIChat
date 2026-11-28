import { BadGatewayException, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  CreatePaymentLinkInput,
  PaymentLink,
  PaymentProvider,
  ProviderPaymentStatus,
  VerifiedPayment,
} from './payment-provider.interface';

/** HMAC-SHA256 hex, the signature payOS uses everywhere. */
export function hmacSha256(key: string, data: string): string {
  return createHmac('sha256', key).update(data).digest('hex');
}

/**
 * payOS "create payment link" signature: these five fields, alphabetical,
 * as `key=value&...` (payOS API docs, "Tạo link thanh toán").
 */
export function createLinkSignature(
  key: string,
  i: Pick<
    CreatePaymentLinkInput,
    'amountVnd' | 'description' | 'orderCode' | 'returnUrl' | 'cancelUrl'
  >,
): string {
  return hmacSha256(
    key,
    `amount=${i.amountVnd}&cancelUrl=${i.cancelUrl}&description=${i.description}` +
      `&orderCode=${i.orderCode}&returnUrl=${i.returnUrl}`,
  );
}

/**
 * payOS webhook / response `data` signature: every key of `data` sorted
 * alphabetically, `key=value` joined by `&`; null/undefined become an empty
 * string, nested values are JSON.
 */
export function dataSignature(
  key: string,
  data: Record<string, unknown>,
): string {
  const query = Object.keys(data)
    .sort()
    .map((k) => {
      const v = data[k];
      const value =
        v === null || v === undefined || v === 'null' || v === 'undefined'
          ? ''
          : typeof v === 'object'
            ? JSON.stringify(v)
            : String(v);
      return `${k}=${value}`;
    })
    .join('&');
  return hmacSha256(key, query);
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

interface PayOsEnvelope<T> {
  code?: string;
  desc?: string;
  data?: T | null;
  signature?: string;
}

/**
 * payOS (https://payos.vn) VietQR checkout over its REST API: no SDK, so the
 * signing rules are explicit and unit-tested. `checksumKey` signs requests and
 * verifies webhooks; `clientId` + `apiKey` authenticate API calls.
 */
export class PayOsProvider implements PaymentProvider {
  readonly name = 'payos';
  private readonly logger = new Logger(PayOsProvider.name);

  constructor(
    private readonly cfg: {
      clientId: string;
      apiKey: string;
      checksumKey: string;
      baseUrl: string;
    },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLink> {
    const body = {
      orderCode: input.orderCode,
      amount: input.amountVnd,
      description: input.description,
      returnUrl: input.returnUrl,
      cancelUrl: input.cancelUrl,
      expiredAt: Math.floor(input.expiresAt.getTime() / 1000),
      signature: createLinkSignature(this.cfg.checksumKey, input),
    };
    const res = await this.call<{
      checkoutUrl?: string;
      qrCode?: string;
      paymentLinkId?: string;
    }>('POST', '/v2/payment-requests', body);
    if (!res?.checkoutUrl) {
      throw new BadGatewayException(
        'Payment provider did not return a checkout.',
      );
    }
    return {
      checkoutUrl: res.checkoutUrl,
      qrCode: res.qrCode ?? null,
      providerRef: res.paymentLinkId ?? null,
    };
  }

  async getStatus(
    orderCode: number,
  ): Promise<{ status: ProviderPaymentStatus; amountPaidVnd: number }> {
    const res = await this.call<{ status?: string; amountPaid?: number }>(
      'GET',
      `/v2/payment-requests/${orderCode}`,
    );
    const raw = (res?.status ?? '').toUpperCase();
    const status: ProviderPaymentStatus =
      raw === 'PAID'
        ? 'paid'
        : raw === 'CANCELLED'
          ? 'cancelled'
          : raw === 'EXPIRED'
            ? 'expired'
            : 'pending';
    return { status, amountPaidVnd: Number(res?.amountPaid ?? 0) };
  }

  verifyWebhook(body: unknown): VerifiedPayment | null {
    const env = body as PayOsEnvelope<Record<string, unknown>> | null;
    const data = env?.data;
    if (
      !env ||
      typeof env.signature !== 'string' ||
      !data ||
      typeof data !== 'object'
    ) {
      return null;
    }
    const expected = dataSignature(this.cfg.checksumKey, data);
    if (!safeEqualHex(expected, env.signature)) {
      this.logger.warn('payOS webhook with a bad signature ignored');
      return null;
    }
    // `code` "00" is a successful transfer; anything else is not money in.
    if (String(data.code ?? env.code) !== '00') return null;
    const orderCode = Number(data.orderCode);
    const amountVnd = Number(data.amount);
    if (!Number.isSafeInteger(orderCode) || !Number.isSafeInteger(amountVnd)) {
      return null;
    }
    return {
      orderCode,
      amountVnd,
      providerRef:
        typeof data.reference === 'string'
          ? data.reference
          : typeof data.paymentLinkId === 'string'
            ? data.paymentLinkId
            : null,
    };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
        method,
        headers: {
          'x-client-id': this.cfg.clientId,
          'x-api-key': this.cfg.apiKey,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      this.logger.error(
        `payOS ${method} ${path} failed`,
        err instanceof Error ? err.message : String(err),
      );
      throw new BadGatewayException('Payment provider is unavailable.');
    }
    const json = (await res
      .json()
      .catch(() => null)) as PayOsEnvelope<T> | null;
    if (!res.ok || json?.code !== '00') {
      this.logger.error(
        `payOS ${method} ${path} → HTTP ${res.status} code=${json?.code ?? '?'}`,
      );
      throw new BadGatewayException('Payment provider rejected the request.');
    }
    return json.data ?? null;
  }
}
