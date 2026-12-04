import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WalletModule } from '../wallet/wallet.module';
import { SpendCounter } from './entities/spend-counter.entity';
import { UsageCounter } from './entities/usage-counter.entity';
import { UsageService } from './usage.service';

/**
 * Cross-cutting wallet metering and historical usage module (WS-6). Exports
 * {@link UsageService} so AI, screenshot/OCR, keyboard and speech flows can
 * charge/refund actions and report usage without importing each other.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([UsageCounter, SpendCounter]),
    WalletModule,
  ],
  providers: [UsageService],
  exports: [UsageService],
})
export class UsageModule {}
