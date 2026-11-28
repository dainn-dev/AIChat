import { Logger, Module, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentsConfig } from '../config/configuration';
import { UsageModule } from '../usage/usage.module';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from './payment-provider.interface';
import {
  CreditsController,
  PaymentsWebhookController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { PayOsProvider } from './payos.provider';
import {
  DisabledPaymentProvider,
  StubPaymentProvider,
} from './stub-payment.provider';

/** payOS with all three keys; else the stub (dev/test) or disabled (production). */
const paymentProviderFactory: Provider = {
  provide: PAYMENT_PROVIDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService): PaymentProvider => {
    const cfg = config.getOrThrow<PaymentsConfig>('payments');
    const logger = new Logger('PaymentsModule');
    switch (cfg.provider) {
      case 'payos':
        return new PayOsProvider({
          clientId: cfg.payosClientId!,
          apiKey: cfg.payosApiKey!,
          checksumKey: cfg.payosChecksumKey!,
          baseUrl: cfg.payosBaseUrl,
        });
      case 'stub':
        logger.warn('payOS keys not set; using the stub payment provider.');
        return new StubPaymentProvider();
      default:
        logger.warn(
          'payOS keys not set in production; buying credits is disabled.',
        );
        return new DisabledPaymentProvider();
    }
  },
};

@Module({
  imports: [UsageModule],
  controllers: [CreditsController, PaymentsWebhookController],
  providers: [PaymentsService, paymentProviderFactory],
  exports: [PaymentsService],
})
export class PaymentsModule {}
