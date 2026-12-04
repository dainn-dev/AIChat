import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { User } from '../auth/entities/user.entity';
import { MailModule } from '../mail/mail.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PaymentOrder } from './entities/payment-order.entity';
import { PAYMENT_GATEWAY } from './payment-gateway';
import { PayosGateway } from './payos/payos.gateway';

/** Prepaid plans through PayOS (phase 4). */
@Module({
  imports: [
    TypeOrmModule.forFeature([PaymentOrder, User]),
    AuthModule,
    MailModule,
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
