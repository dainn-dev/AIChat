import { Module } from '@nestjs/common';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

/**
 * Anonymous app telemetry. `PosthogService` comes from the global
 * `ObservabilityModule`; `JwtAuthGuard` uses the global `AccessTokenModule`.
 */
@Module({
  controllers: [TelemetryController],
  providers: [TelemetryService],
})
export class TelemetryModule {}
