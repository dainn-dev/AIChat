import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { PosthogService } from '../observability/posthog.service';
import {
  TelemetryBatchDto,
  TelemetryBatchResponse,
  TelemetryEventDto,
  TelemetryEventName,
} from './dto/telemetry-events.dto';

/** `pkg.Cls.method(File.kt:12)` → parts for a Sentry stack frame. */
const FRAME_PARTS = /^(.*)\((?:([^:)]+)(?::(\d+))?)\)$/;

/**
 * Forwards anonymous app telemetry (docs/telemetry-api.md).
 *
 * Privacy: events go to PostHog under the client's random `install_id`, never
 * the account id, and with `$process_person_profile: false` so no person
 * profile is built. Nothing is stored in our database. Crashes also go to
 * Sentry so they are grouped by stack.
 */
@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);

  constructor(private readonly posthog: PosthogService) {}

  ingest(batch: TelemetryBatchDto): TelemetryBatchResponse {
    let accepted = 0;
    for (const event of batch.events) {
      const props = this.properties(event);
      if (!props) continue;
      accepted++;
      this.posthog.capture(batch.install_id, `app_${event.name}`, {
        ...props,
        app_version: batch.app_version,
        sdk_int: batch.sdk_int,
        platform: 'android',
        ...(event.at !== undefined ? { client_at: event.at } : {}),
        $process_person_profile: false,
      });
      if (event.name === TelemetryEventName.Crash) {
        this.reportCrash(batch, event);
      }
    }
    const dropped = batch.events.length - accepted;
    if (dropped > 0) {
      this.logger.warn(`Dropped ${dropped} incomplete telemetry event(s)`);
    }
    return { accepted, dropped };
  }

  /** The fields each event type needs, or null when they are missing. */
  private properties(e: TelemetryEventDto): Record<string, unknown> | null {
    switch (e.name) {
      case TelemetryEventName.Capture:
        if (!e.app || !e.result) return null;
        return {
          app: e.app,
          result: e.result,
          ...(e.messages !== undefined ? { messages: e.messages } : {}),
        };
      case TelemetryEventName.AiError:
        if (!e.action || !e.error) return null;
        return {
          action: e.action,
          error: e.error,
          ...(e.status !== undefined ? { status: e.status } : {}),
        };
      case TelemetryEventName.Crash:
        if (!e.exceptions?.length) return null;
        return {
          exception: e.exceptions[0],
          exceptions: e.exceptions,
          top_frame: e.frames?.[0] ?? null,
          thread: e.thread ?? null,
        };
      default:
        return null;
    }
  }

  private reportCrash(batch: TelemetryBatchDto, e: TelemetryEventDto): void {
    const exceptions = e.exceptions ?? [];
    // Sentry wants frames oldest call first; JVM traces print the top first.
    const frames = [...(e.frames ?? [])].reverse().map((frame) => {
      const m = FRAME_PARTS.exec(frame);
      const lineno = m?.[3] ? Number(m[3]) : undefined;
      return {
        function: m?.[1] ?? frame,
        filename: m?.[2],
        ...(lineno !== undefined ? { lineno } : {}),
        in_app: frame.startsWith('com.aichat.'),
      };
    });
    Sentry.captureEvent({
      level: 'fatal',
      platform: 'java',
      release: `android@${batch.app_version}`,
      tags: {
        surface: 'android',
        sdk_int: String(batch.sdk_int),
        thread: e.thread ?? 'unknown',
      },
      // Sentry lists the cause chain innermost last; values are outermost
      // first here, so reverse (Sentry shows the last value as the "main" one).
      exception: {
        values: exceptions
          .map((type, i) => ({
            type,
            value: '',
            ...(i === 0 && frames.length ? { stacktrace: { frames } } : {}),
          }))
          .reverse(),
      },
    });
  }
}
