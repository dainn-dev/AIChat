import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../config/configuration';
import {
  CreateLinkInput,
  GatewayStatus,
  PaymentGateway,
  WebhookPayment,
} from '../payment-gateway';

const TIMEOUT_MS = 15_000;

const sortKeys = (obj: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((k) => [k, obj[k]]),
  );

/**
 * PayOS payment-request signature: HMAC-SHA256 (hex) with the checksum key
 * over `key=value` pairs in key order, joined with `&`. Null-like values are
 * empty, arrays are JSON of their key-sorted elements (as in the PayOS docs
 * and SDK). Used for the create-link request and to check webhook `data`.
 */
export function payosSignature(
  data: Record<string, unknown>,
  checksumKey: string,
): string {
  const query = Object.keys(data)
    .sort()
    .filter((k) => data[k] !== undefined)
    .map((k) => {
      let value: unknown = data[k];
      if (Array.isArray(value)) {
        value = JSON.stringify(
          value.map((v) =>
            v && typeof v === 'object'
              ? sortKeys(v as Record<string, unknown>)
              : v,
          ),
        );
      } else if (value && typeof value === 'object') {
        value = JSON.stringify(sortKeys(value as Record<string, unknown>));
      }
      if ([null, undefined, 'null', 'undefined'].includes(value as string)) {
        value = '';
      }
      return `${k}=${String(value)}`;
    })
    .join('&');
  return createHmac('sha256', checksumKey).update(query).digest('hex');
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

const STATUS: Record<string, GatewayStatus> = {
  PAID: 'paid',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
};

interface PayosEnvelope<T> {
  code?: string;
  desc?: string;
  data?: T | null;
}

/**
 * PayOS (https://payos.vn/docs/api/). The client id, API key and checksum key
 * stay on the server; the browser only ever sees the checkout URL.
 */
@Injectable()
export class PayosGateway implements PaymentGateway {
  private readonly logger = new Logger(PayosGateway.name);
  private readonly cfg: BillingConfig['payos'];

  constructor(config: ConfigService) {
    this.cfg = config.getOrThrow<BillingConfig>('billing').payos;
  }

  get enabled(): boolean {
    return Boolean(
      this.cfg.clientId && this.cfg.apiKey && this.cfg.checksumKey,
    );
  }

  async createLink(
    input: CreateLinkInput,
  ): Promise<{ checkoutUrl: string; paymentLinkId: string | null }> {
    const signed = {
      amount: input.amount,
      cancelUrl: input.cancelUrl,
      description: input.description,
      orderCode: input.orderCode,
      returnUrl: input.returnUrl,
    };
    const data = await this.call<{
      checkoutUrl?: string;
      paymentLinkId?: string;
    }>('POST', '/v2/payment-requests', {
      ...signed,
      expiredAt: Math.floor(input.expiresAt.getTime() / 1000),
      signature: payosSignature(signed, this.cfg.checksumKey!),
    });
    if (!data?.checkoutUrl) throw new Error('payos: no checkoutUrl');
    return {
      checkoutUrl: data.checkoutUrl,
      paymentLinkId: data.paymentLinkId ?? null,
    };
  }

  async getStatus(orderCode: number): Promise<{
    status: GatewayStatus;
    amountPaid: number;
    reference: string | null;
  }> {
    const data = await this.call<{
      status?: string;
      amountPaid?: number;
      transactions?: Array<{ reference?: string }>;
    }>('GET', `/v2/payment-requests/${orderCode}`);
    return {
      status: STATUS[data?.status ?? ''] ?? 'pending',
      amountPaid: Number(data?.amountPaid) || 0,
      reference: data?.transactions?.[0]?.reference ?? null,
    };
  }

  verifyWebhook(body: unknown): WebhookPayment | null {
    if (!this.cfg.checksumKey || !body || typeof body !== 'object') return null;
    const { data, signature } = body as {
      data?: unknown;
      signature?: unknown;
    };
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (typeof signature !== 'string') return null;
    const record = data as Record<string, unknown>;
    if (!sameHex(payosSignature(record, this.cfg.checksumKey), signature)) {
      return null;
    }
    const orderCode = Number(record.orderCode);
    const amount = Number(record.amount);
    if (!Number.isSafeInteger(orderCode) || !Number.isFinite(amount)) {
      return null;
    }
    return {
      orderCode,
      amount,
      reference:
        typeof record.reference === 'string' && record.reference
          ? record.reference
          : null,
      // Only the signed `data` counts, never the unsigned top-level fields.
      success: record.code === '00',
    };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T | null> {
    if (!this.enabled) throw new Error('payos: not configured');
    const res = await fetch(`${this.cfg.baseUrl}${path}`, {
      method,
      headers: {
        'x-client-id': this.cfg.clientId!,
        'x-api-key': this.cfg.apiKey!,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res
      .json()
      .catch(() => null)) as PayosEnvelope<T> | null;
    // PayOS reports most errors as HTTP 200 with a non-"00" code.
    if (!res.ok || json?.code !== '00') {
      const reason = `${res.status} ${json?.code ?? ''} ${json?.desc ?? ''}`;
      this.logger.warn(`payos ${method} ${path} failed: ${reason.trim()}`);
      throw new Error(`payos: ${reason.trim()}`);
    }
    return json.data ?? null;
  }
}
