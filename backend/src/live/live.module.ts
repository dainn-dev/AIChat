import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { UsageModule } from '../usage/usage.module';
import { LiveController } from './live.controller';
import { LiveService } from './live.service';

/** Live sessions of the browser extension (`/v1/live/*`). */
@Module({
  imports: [AuthModule, AiModule, UsageModule],
  controllers: [LiveController],
  providers: [LiveService],
  exports: [LiveService],
})
export class LiveModule {}
