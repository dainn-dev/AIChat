/**
 * The public `/v1/stt/stream` protocol (docs/extension-api.md). Provider
 * names, models and their errors never appear in it.
 */

/** Close codes (4000–4999 are application codes). */
export const SttClose = {
  Done: 1000,
  ServerShutdown: 1001,
  BadRequest: 4000,
  Unauthorized: 4001,
  StartTimeout: 4008,
  TooManyStreams: 4009,
  InsufficientBalance: 4402,
  /** @deprecated Wallet billing no longer has a monthly quota. */
  QuotaExceeded: 4429,
  Unavailable: 4502,
} as const;

export type SttServerEvent =
  /**
   * The stream is open; send audio. `remaining_seconds` is null under wallet
   * billing (there is no monthly plan quota).
   * `translation_mode`: `running` = originals arrive in pieces and
   * translations as running text without `ref`; `by_ref` = each original is
   * a whole utterance, translated later under its `ref`.
   */
  | {
      type: 'ready';
      remaining_seconds: number | null;
      translation_mode: 'running' | 'by_ref';
    }
  | { type: 'provisional'; text: string }
  | {
      type: 'original';
      ref: number;
      text: string;
      language: string | null;
      speaker: string | null;
    }
  /**
   * A translation. With `ref`, the whole translation of that original;
   * without, the next piece of a running translation. `error` marks a
   * failed one (text is empty).
   */
  | { type: 'translation'; text: string; ref?: number; error?: string }
  | { type: 'endpoint' }
  /** After `stop`: everything was delivered; the socket closes next. */
  | { type: 'done'; used_seconds: number }
  | { type: 'error'; code: string; message: string };

/** Text frames a client may send; audio goes in binary frames. */
export type SttClientMessage =
  | { type: 'start' }
  | { type: 'keepalive' }
  | { type: 'stop' };
