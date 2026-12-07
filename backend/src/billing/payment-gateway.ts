/** Injection token for the {@link PaymentGateway} (PayOS in production). */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export type GatewayStatus = 'pending' | 'paid' | 'cancelled' | 'expired';

export interface CreateLinkInput {
  orderCode: number;
  /** VND. */
  amount: number;
  description: string;
  returnUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

/** A payment the gateway reports in a signed webhook. */
export interface WebhookPayment {
  orderCode: number;
  amount: number;
  /** Bank transaction reference. */
  reference: string | null;
  /** The transfer went through (`data.code === '00'`). */
  success: boolean;
}

/**
 * The payment provider, behind a token so tests and other providers can stand
 * in. Every method throws on a transport or provider error.
 */
export interface PaymentGateway {
  /** False without credentials: checkout is then unavailable. */
  readonly enabled: boolean;
  createLink(
    input: CreateLinkInput,
  ): Promise<{ checkoutUrl: string; paymentLinkId: string | null }>;
  /** The link's current state, asked of the provider directly. */
  getStatus(orderCode: number): Promise<{
    status: GatewayStatus;
    amountPaid: number;
    reference: string | null;
  }>;
  /** The webhook's payment if its signature is valid, else null. */
  verifyWebhook(body: unknown): WebhookPayment | null;
}
