import { Module } from '@nestjs/common';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

/**
 * Anonymous app telemetry. `PosthogService` comes from the global
 * `ObservabilityModule`; `JwtAuthGuard` needs only the global `JwtModule` and
 * `ConfigService`, so nothing is imported.
 */
@Module({
  controllers: [TelemetryController],
  providers: [TelemetryService],
})
export class TelemetryModule {}
