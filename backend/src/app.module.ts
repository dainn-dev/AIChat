import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { ObservabilityModule } from './observability/observability.module';
import { ScreenshotsModule } from './screenshots/screenshots.module';
import { StorageModule } from './storage/storage.module';
import { UsageModule } from './usage/usage.module';
import { KeyboardModule } from './keyboard/keyboard.module';
import { ExtensionModule } from './extension/extension.module';
import { LiveModule } from './live/live.module';
import { SttModule } from './stt/stt.module';
import { TelemetryModule } from './telemetry/telemetry.module';
import { LegalModule } from './legal/legal.module';
import { BillingModule } from './billing/billing.module';
import { MemoryModule } from './memory/memory.module';
import { ShareModule } from './share/share.module';
import { MemoriesModule } from './memories/memories.module';
import { ConversationsModule } from './conversations/conversations.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { AiReportsModule } from './ai/reports/ai-reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnv,
    }),
    DatabaseModule,
    RateLimitModule,
    StorageModule,
    ObservabilityModule,
    HealthModule,
    UsageModule,
    AiModule,
    AiReportsModule,
    AuthModule,
    MemoryModule.register(),
    MemoriesModule,
    ConversationsModule,
    KeyboardModule,
    ExtensionModule,
    LiveModule,
    SttModule,
    BillingModule,
    TelemetryModule,
    LegalModule,
    ScreenshotsModule,
    ShareModule,
  ],
})
export class AppModule {}
