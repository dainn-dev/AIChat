import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Anonymous Android app telemetry (`POST /v1/telemetry/events`, see
 * docs/telemetry-api.md). Every field is an enum, a bounded number, or a
 * code identifier pattern: there is no free-text field, so no message
 * content, contact name or exception message can be sent.
 */
export enum TelemetryEventName {
  /** One chat-reader (accessibility) read attempt. */
  Capture = 'capture',
  /** One failed AI call. */
  AiError = 'ai_error',
  /** One uncaught exception, recorded on crash and sent on the next start. */
  Crash = 'crash',
}

/** Known chat apps (Android `SupportedMessenger.platform`), else `other`. */
export enum TelemetryApp {
  Messenger = 'messenger',
  Zalo = 'zalo',
  Whatsapp = 'whatsapp',
  Gmail = 'gmail',
  GoogleChat = 'google_chat',
  Other = 'other',
  /** Nothing was read, so the app in front is unknown. */
  Unknown = 'unknown',
}

export enum TelemetryCaptureResult {
  Found = 'found',
  NothingFound = 'nothing_found',
  UnsupportedApp = 'unsupported_app',
  NotEnabled = 'not_enabled',
  NotConnected = 'not_connected',
  Failed = 'failed',
}

export enum TelemetryAiAction {
  Reply = 'reply',
  Summarize = 'summarize',
  Rewrite = 'rewrite',
  Write = 'write',
  Correct = 'correct',
  Translate = 'translate',
  Chat = 'chat',
}

export enum TelemetryAiError {
  Network = 'network',
  Timeout = 'timeout',
  Unauthorized = 'unauthorized',
  Quota = 'quota',
  SpendCap = 'spend_cap',
  Validation = 'validation',
  Upstream = 'upstream',
  /** The call succeeded but returned nothing usable (e.g. no replies). */
  Empty = 'empty',
  Unknown = 'unknown',
}

export enum TelemetryThread {
  Main = 'main',
  Other = 'other',
}

/** A JVM class name, possibly R8-obfuscated (`a.b.c`) or nested (`A$B`). */
export const CLASS_NAME_PATTERN = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;

/**
 * One JVM stack frame as `StackTraceElement.toString()` prints it without
 * the class loader / module prefix: `pkg.Cls.method(File.kt:12)`,
 * `(Native Method)`, `(Unknown Source)` or R8's `(SourceFile:3)`.
 */
export const FRAME_PATTERN =
  /^[A-Za-z_$][\w$.<>-]*\((?:[\w$.-]+(?::\d+)?|Native Method|Unknown Source(?::\d+)?)\)$/;

export const MAX_EVENTS_PER_BATCH = 50;
export const MAX_FRAMES = 40;
export const MAX_EXCEPTION_CHAIN = 5;

export class TelemetryEventDto {
  @IsEnum(TelemetryEventName)
  name!: TelemetryEventName;

  /** Client time of the event, epoch milliseconds. */
  @IsOptional()
  @IsInt()
  @Min(0)
  at?: number;

  // ── capture ──
  @IsOptional()
  @IsEnum(TelemetryApp)
  app?: TelemetryApp;

  @IsOptional()
  @IsEnum(TelemetryCaptureResult)
  result?: TelemetryCaptureResult;

  /** Messages read (found only), capped by the client at 100. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  messages?: number;

  // ── ai_error ──
  @IsOptional()
  @IsEnum(TelemetryAiAction)
  action?: TelemetryAiAction;

  @IsOptional()
  @IsEnum(TelemetryAiError)
  error?: TelemetryAiError;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(599)
  status?: number;

  // ── crash ──
  /** Exception class names, outermost first, then each `cause`. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_EXCEPTION_CHAIN)
  @MaxLength(200, { each: true })
  @Matches(CLASS_NAME_PATTERN, { each: true })
  exceptions?: string[];

  /** Stack frames of the outermost exception, top first. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FRAMES)
  @MaxLength(300, { each: true })
  @Matches(FRAME_PATTERN, { each: true })
  frames?: string[];

  @IsOptional()
  @IsEnum(TelemetryThread)
  thread?: TelemetryThread;
}

export class TelemetryBatchDto {
  /** Random id generated once per install; not linked to the account. */
  @IsUUID()
  install_id!: string;

  @Matches(/^[0-9A-Za-z.+_-]{1,40}$/)
  app_version!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  sdk_int!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EVENTS_PER_BATCH)
  @ValidateNested({ each: true })
  @Type(() => TelemetryEventDto)
  events!: TelemetryEventDto[];
}

export interface TelemetryBatchResponse {
  /** Events forwarded; the rest lacked the fields their `name` requires. */
  accepted: number;
  dropped: number;
}
