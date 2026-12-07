import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { User } from '../auth/entities/user.entity';
import { UsageEvent } from '../usage/entities/usage-event.entity';
import { UsageModule } from '../usage/usage.module';
import { MailModule } from '../mail/mail.module';
import { WalletModule } from '../wallet/wallet.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { WalletTopupOrder } from './entities/wallet-topup-order.entity';
import { PAYMENT_GATEWAY } from './payment-gateway';
import { PayosGateway } from './payos/payos.gateway';

/** VND wallet top-ups through PayOS. */
@Module({
  imports: [
    TypeOrmModule.forFeature([WalletTopupOrder, User, UsageEvent]),
    UsageModule,
    AuthModule,
    MailModule,
    WalletModule,
  ],
  controllers: [BillingController],
  providers: [
    BillingService,
    PayosGateway,
    { provide: PAYMENT_GATEWAY, useExisting: PayosGateway },
  ],
  exports: [BillingService],
})
export class BillingModule {}
