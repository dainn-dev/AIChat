import WebSocket from 'ws';
import {
  SttStreamConfig,
  SttUpstream,
  SttUpstreamEvents,
  SAMPLE_RATE,
  within,
} from './stt-upstream';

const ENDPOINT = 'wss://stt-rt.soniox.com/transcribe-websocket';
const KEEPALIVE_MS = 10_000;
const CLOSE_WAIT_MS = 2500;

export function sonioxConfig(
  cfg: SttStreamConfig,
  apiKey: string,
  model: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    api_key: apiKey,
    model,
    audio_format: 'pcm_s16le',
    sample_rate: SAMPLE_RATE,
    num_channels: 1,
    enable_endpoint_detection: true,
    max_endpoint_delay_ms: cfg.endpointDelayMs,
    enable_speaker_diarization: true,
    enable_language_identification: true,
  };
  if (cfg.mode === 'transcribe') {
    if (cfg.from !== 'auto') out.language_hints = [cfg.from];
  } else if (cfg.twoWay) {
    out.language_hints = [cfg.from, cfg.to];
    out.translation = {
      type: 'two_way',
      language_a: cfg.from,
      language_b: cfg.to,
    };
  } else {
    if (cfg.from !== 'auto') out.language_hints = [cfg.from];
    out.translation = { type: 'one_way', target_language: cfg.to };
  }
  const context: Record<string, unknown> = {};
  if (cfg.terms.length) context.terms = cfg.terms;
  if (cfg.translationTerms.length)
    context.translation_terms = cfg.translationTerms;
  if (Object.keys(context).length) out.context = context;
  return out;
}

interface SonioxToken {
  text: string;
  is_final?: boolean;
  translation_status?: string;
  speaker?: string | number;
  language?: string;
}

export type SonioxEvent =
  | { kind: 'end' }
  | {
      kind: 'original' | 'translation';
      text: string;
      speaker: string | null;
      language: string | null;
    };

/**
 * Groups a response's tokens into ordered events. Runs of the same kind and
 * speaker are merged; `<end>` keeps its position so text after an endpoint
 * starts a new segment. (Ported from `extension/myjavis/stt/soniox.js`.)
 */
export function parseTokens(tokens: SonioxToken[] = []): {
  events: SonioxEvent[];
  provisional: string;
} {
  const events: SonioxEvent[] = [];
  let provisional = '';
  for (const t of tokens) {
    if (t.text === '<end>' || t.text === '<fin>') {
      if (t.is_final) events.push({ kind: 'end' });
      continue;
    }
    const translated = t.translation_status === 'translation';
    if (!t.is_final) {
      if (!translated) provisional += t.text;
      continue;
    }
    const kind = translated ? 'translation' : 'original';
    const speaker = t.speaker === undefined ? null : String(t.speaker);
    const last = events.at(-1);
    if (
      last &&
      last.kind === kind &&
      (translated || last.speaker === speaker)
    ) {
      last.text += t.text;
    } else {
      events.push({
        kind,
        text: t.text,
        speaker,
        language: t.language ?? null,
      });
    }
  }
  return { events, provisional };
}

/** Soniox real-time: transcribes and translates over one socket. */
export class SonioxUpstream implements SttUpstream {
  readonly translates = true;
  private ws?: WebSocket;
  private keepalive?: NodeJS.Timeout;
  private finishing = false;
  private closed?: () => void;

  constructor(
    private readonly cfg: SttStreamConfig,
    private readonly events: SttUpstreamEvents,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly endpoint = ENDPOINT,
  ) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.endpoint);
      this.ws = ws;
      let opened = false;
      let error = '';
      ws.on('open', () => {
        opened = true;
        ws.send(
          JSON.stringify(sonioxConfig(this.cfg, this.apiKey, this.model)),
        );
        this.keepalive = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"keepalive"}');
        }, KEEPALIVE_MS);
        resolve();
      });
      ws.on('message', (data) => {
        let msg: {
          error_code?: number;
          error_message?: string;
          tokens?: SonioxToken[];
        };
        try {
          msg = JSON.parse(String(data)) as typeof msg;
        } catch {
          return;
        }
        if (msg.error_code) {
          error = `soniox ${msg.error_code}: ${msg.error_message ?? ''}`;
          return; // the server closes next
        }
        this.handle(msg.tokens);
      });
      ws.on('error', (err) => {
        error ||= err.message;
        if (!opened) reject(new Error(error));
      });
      ws.on('close', (code) => {
        clearInterval(this.keepalive);
        this.closed?.();
        this.events.provisional('');
        if (!opened) return reject(new Error(error || `closed ${code}`));
        if (!this.finishing) this.events.failed(error || `closed ${code}`);
      });
    });
  }

  private handle(tokens?: SonioxToken[]): void {
    if (!tokens?.length) return;
    const { events, provisional } = parseTokens(tokens);
    for (const ev of events) {
      if (ev.kind === 'end') this.events.endpoint();
      else if (ev.kind === 'original') this.events.original(ev.text, ev);
      else if (ev.text.trim()) this.events.translation(ev.text);
    }
    this.events.provisional(provisional);
  }

  send(pcm: Buffer): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
  }

  async finish(): Promise<void> {
    this.finishing = true;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return this.close();
    const closed = new Promise<void>((r) => (this.closed = r));
    ws.send(''); // empty frame = end of audio
    await within(closed, CLOSE_WAIT_MS);
    this.close();
  }

  close(): void {
    this.finishing = true;
    clearInterval(this.keepalive);
    this.ws?.close();
  }
}
