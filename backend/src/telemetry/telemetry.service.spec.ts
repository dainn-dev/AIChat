import 'reflect-metadata';
import * as Sentry from '@sentry/node';
import { PosthogService } from '../observability/posthog.service';
import {
  TelemetryBatchDto,
  TelemetryEventName,
  TelemetryThread,
} from './dto/telemetry-events.dto';
import { TelemetryService } from './telemetry.service';

jest.mock('@sentry/node', () => ({ captureEvent: jest.fn() }));

describe('TelemetryService', () => {
  const capture = jest.fn();
  const service = new TelemetryService({
    capture,
  } as unknown as PosthogService);

  beforeEach(() => {
    capture.mockReset();
    (Sentry.captureEvent as jest.Mock).mockReset();
  });

  const crashBatch: TelemetryBatchDto = {
    install_id: '3f1c2b9e-8d7a-4c6b-9e5f-1a2b3c4d5e6f',
    app_version: '0.8.5',
    sdk_int: 34,
    events: [
      {
        name: TelemetryEventName.Crash,
        exceptions: ['java.lang.RuntimeException', 'java.io.IOException'],
        frames: [
          'com.aichat.keyboard.X.top(X.kt:10)',
          'java.lang.Thread.run(Native Method)',
        ],
        thread: TelemetryThread.Main,
      },
    ],
  };

  it('sends a crash to Sentry with the cause chain and frames, oldest call first', () => {
    service.ingest(crashBatch);

    const event = (Sentry.captureEvent as jest.Mock).mock.calls[0][0];
    expect(event.release).toBe('android@0.8.5');
    const values = event.exception.values;
    // Outermost exception last (Sentry's "main" exception), with the stack.
    expect(values.map((v: { type: string }) => v.type)).toEqual([
      'java.io.IOException',
      'java.lang.RuntimeException',
    ]);
    expect(values[1].stacktrace.frames).toEqual([
      {
        function: 'java.lang.Thread.run',
        filename: 'Native Method',
        in_app: false,
      },
      {
        function: 'com.aichat.keyboard.X.top',
        filename: 'X.kt',
        lineno: 10,
        in_app: true,
      },
    ]);
    expect(capture).toHaveBeenCalledWith(
      crashBatch.install_id,
      'app_crash',
      expect.objectContaining({
        exception: 'java.lang.RuntimeException',
        top_frame: 'com.aichat.keyboard.X.top(X.kt:10)',
      }),
    );
  });

  it('does not send non-crash events to Sentry', () => {
    service.ingest({
      ...crashBatch,
      events: [
        {
          name: TelemetryEventName.Capture,
          app: undefined,
          result: undefined,
        },
      ],
    });
    expect(Sentry.captureEvent).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
