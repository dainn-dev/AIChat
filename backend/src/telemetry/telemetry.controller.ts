import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  TelemetryBatchDto,
  TelemetryBatchResponse,
} from './dto/telemetry-events.dto';
import { TelemetryService } from './telemetry.service';

/**
 * Anonymous Android app telemetry (docs/telemetry-api.md). The bearer token
 * only keeps anonymous internet traffic out; the account is never attached to
 * the forwarded events (no `@CurrentUser()` here on purpose).
 */
@Controller('v1/telemetry')
@UseGuards(JwtAuthGuard)
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService) {}

  @Post('events')
  @HttpCode(HttpStatus.ACCEPTED)
  events(@Body() dto: TelemetryBatchDto): TelemetryBatchResponse {
    return this.telemetry.ingest(dto);
  }
}
