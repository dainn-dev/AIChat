import { ServiceUnavailableException } from '@nestjs/common';
import {
  CreatePaymentLinkInput,
  PaymentLink,
  PaymentProvider,
  ProviderPaymentStatus,
  VerifiedPayment,
} from './payment-provider.interface';
import { PayOsProvider } from './payos.provider';

/**
 * Local/test stand-in (no payOS keys, not production). Checkout links point
 * nowhere; webhooks are verified exactly like payOS, with the fixed
 * {@link STUB_CHECKSUM_KEY}, so the whole flow is testable without network.
 */
export const STUB_CHECKSUM_KEY = 'stub-checksum-key';

export class StubPaymentProvider implements PaymentProvider {
  readonly name = 'stub';
  private readonly verifier = new PayOsProvider({
    clientId: 'stub',
    apiKey: 'stub',
    checksumKey: STUB_CHECKSUM_KEY,
    baseUrl: 'http://invalid.local',
  });

  createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLink> {
    return Promise.resolve({
      checkoutUrl: `https://pay.invalid/stub/${input.orderCode}`,
      qrCode: null,
      providerRef: `stub-${input.orderCode}`,
    });
  }

  getStatus(): Promise<{
    status: ProviderPaymentStatus;
    amountPaidVnd: number;
  }> {
    return Promise.resolve({ status: 'pending', amountPaidVnd: 0 });
  }

  verifyWebhook(body: unknown): VerifiedPayment | null {
    return this.verifier.verifyWebhook(body);
  }
}

/** Production without payOS keys: refuse to sell instead of faking it. */
export class DisabledPaymentProvider implements PaymentProvider {
  readonly name = 'disabled';

  createPaymentLink(): Promise<PaymentLink> {
    return Promise.reject(
      new ServiceUnavailableException({
        code: 'PAYMENTS_UNAVAILABLE',
        message: 'Buying credits is not available right now.',
      }),
    );
  }

  getStatus(): Promise<{
    status: ProviderPaymentStatus;
    amountPaidVnd: number;
  }> {
    return Promise.resolve({ status: 'pending', amountPaidVnd: 0 });
  }

  verifyWebhook(): VerifiedPayment | null {
    return null;
  }
}
