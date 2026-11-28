/** Injection token for the active {@link PaymentProvider}. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CreatePaymentLinkInput {
  /** Positive integer, unique per order (payOS `orderCode`). */
  orderCode: number;
  amountVnd: number;
  /** Shown in the bank transfer note; payOS allows 25 characters. */
  description: string;
  returnUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

export interface PaymentLink {
  checkoutUrl: string;
  /** VietQR payload (EMVCo string) the app can render as a QR code. */
  qrCode: string | null;
  providerRef: string | null;
}

export type ProviderPaymentStatus =
  | 'paid'
  | 'pending'
  | 'cancelled'
  | 'expired';

/** A verified "money received" notification. */
export interface VerifiedPayment {
  orderCode: number;
  amountVnd: number;
  providerRef: string | null;
}

/**
 * A bank-transfer checkout provider (payOS today). Implementations never
 * trust unsigned input: {@link verifyWebhook} returns null for anything whose
 * signature does not check out.
 */
export interface PaymentProvider {
  readonly name: string;
  createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLink>;
  /** Authenticated status lookup, the fallback when a webhook is missed. */
  getStatus(
    orderCode: number,
  ): Promise<{ status: ProviderPaymentStatus; amountPaidVnd: number }>;
  verifyWebhook(body: unknown): VerifiedPayment | null;
}
