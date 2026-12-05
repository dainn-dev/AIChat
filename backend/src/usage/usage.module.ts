import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { WalletModule } from '../wallet/wallet.module';
import { SpendCounter } from './entities/spend-counter.entity';
import { UsageEvent } from './entities/usage-event.entity';
import { UsageCounter } from './entities/usage-counter.entity';
import { UsageContext } from './usage-context';
import { UsageService } from './usage.service';
import { UsageHoldSweeper } from './usage-hold-sweeper';

/**
 * Cross-cutting wallet metering and historical usage module (WS-6). Exports
 * {@link UsageService} so AI, screenshot/OCR, keyboard and speech flows can
 * charge/refund actions and report usage without importing each other.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forFeature([UsageCounter, SpendCounter, UsageEvent]),
    WalletModule,
  ],
  providers: [UsageService, UsageContext, UsageHoldSweeper],
  exports: [UsageService, UsageContext],
})
export class UsageModule {}
