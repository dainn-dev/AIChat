import { TermPair } from '../../live/live-prompts';

/** Audio the relay accepts: 16 kHz, mono, signed 16-bit little-endian PCM. */
export const SAMPLE_RATE = 16_000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2;

export interface SttStreamConfig {
  /** Spoken language or `auto`; with `twoWay`, one language of the pair. */
  from: string;
  /** Target language; with `twoWay`, the other language of the pair. */
  to: string;
  /** `transcribe` disables translation; `translate` can be one- or two-way. */
  mode: 'transcribe' | 'translate';
  twoWay: boolean;
  /** Words to recognize (names, jargon). */
  terms: string[];
  /** Glossary for the translation. */
  translationTerms: TermPair[];
  /** Silence that ends an utterance. */
  endpointDelayMs: number;
}

export interface SttOriginalMeta {
  language: string | null;
  speaker: string | null;
}

/** What a provider reports, already in the relay's terms. */
export interface SttUpstreamEvents {
  original(text: string, meta: SttOriginalMeta): void;
  /** A translated piece (only from providers that translate). */
  translation(text: string): void;
  /** The not-yet-final text of the current utterance ('' clears it). */
  provisional(text: string): void;
  endpoint(): void;
  /**
   * The provider connection ended without `finish`. `detail` is logged and
   * never sent to the client.
   */
  failed(detail: string): void;
}

/**
 * One provider connection. Implementations never reach the client directly:
 * the relay session maps their events onto the public protocol, so clients
 * cannot tell which provider runs.
 */
export interface SttUpstream {
  /** Whether `translation` events come from the provider itself. */
  readonly translates: boolean;
  /** Resolves once audio can be sent; rejects if the provider refuses. */
  open(): Promise<void>;
  send(pcm: Buffer): void;
  /** Flushes the last results, then closes. */
  finish(): Promise<void>;
  /** Closes at once. */
  close(): void;
}

export type SttUpstreamFactory = (
  config: SttStreamConfig,
  events: SttUpstreamEvents,
) => SttUpstream;

/** Waits at most `ms` for `p`. */
export const within = (p: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);
