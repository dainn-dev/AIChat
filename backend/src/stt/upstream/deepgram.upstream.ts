import WebSocket from 'ws';
import {
  SttStreamConfig,
  SttUpstream,
  SttUpstreamEvents,
  SAMPLE_RATE,
  within,
} from './stt-upstream';

const ENDPOINT = 'wss://api.deepgram.com/v1/listen';
const KEEPALIVE_MS = 5000;
const CLOSE_WAIT_MS = 2500;
const MAX_UTTERANCE_CHARS = 400;
// Scripts written without spaces; Hangul is excluded (Korean uses spaces).
const NO_SPACE = /[぀-ヿ㐀-鿿＀-￯]/;

function join(a: string, b: string): string {
  if (!a || !b) return a || b;
  return NO_SPACE.test(a.slice(-1)) || NO_SPACE.test(b[0])
    ? a + b
    : `${a} ${b}`;
}

export function deepgramQuery(cfg: SttStreamConfig, model: string): string {
  // `multi` is the only way to stream without one fixed language.
  const multi = cfg.twoWay || cfg.from === 'auto';
  const q = new URLSearchParams({
    model,
    language: multi ? 'multi' : cfg.from,
    endpointing: multi ? '100' : '300',
    encoding: 'linear16',
    sample_rate: String(SAMPLE_RATE),
    channels: '1',
    interim_results: 'true',
    utterance_end_ms: '1000',
    smart_format: 'true',
  });
  // Keyterm prompting exists on Nova-3 only.
  if (model.startsWith('nova-3')) {
    for (const t of cfg.terms.slice(0, 100)) q.append('keyterm', t);
  }
  return q.toString();
}

interface DeepgramMessage {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: { alternatives?: { transcript?: string; languages?: string[] }[] };
}

/** Joins final pieces into utterances. (Ported from the extension.) */
export class DeepgramSegmenter {
  private buf = '';
  private lang: string | null = null;

  constructor(private readonly max = MAX_UTTERANCE_CHARS) {}

  flush(): { text: string; language: string | null } | null {
    if (!this.buf) return null;
    const out = { text: this.buf, language: this.lang };
    this.buf = '';
    this.lang = null;
    return out;
  }

  /** `provisional: null` = unchanged. */
  handle(msg: DeepgramMessage): {
    provisional: string | null;
    finalized: { text: string; language: string | null } | null;
  } {
    if (msg.type === 'UtteranceEnd') {
      const finalized = this.flush();
      return { provisional: finalized ? '' : null, finalized };
    }
    if (msg.type !== 'Results') return { provisional: null, finalized: null };
    const alt = msg.channel?.alternatives?.[0] ?? {};
    const text = (alt.transcript ?? '').trim();
    if (!msg.is_final)
      return { provisional: join(this.buf, text), finalized: null };
    this.buf = join(this.buf, text);
    if (text && alt.languages?.[0]) this.lang = alt.languages[0];
    const finalized =
      msg.speech_final || this.buf.length >= this.max ? this.flush() : null;
    return { provisional: this.buf, finalized };
  }
}

/** Deepgram streaming: transcribes only; the relay translates utterances. */
export class DeepgramUpstream implements SttUpstream {
  readonly translates = false;
  private ws?: WebSocket;
  private keepalive?: NodeJS.Timeout;
  private finishing = false;
  private closed?: () => void;
  private readonly segmenter = new DeepgramSegmenter();

  constructor(
    private readonly cfg: SttStreamConfig,
    private readonly events: SttUpstreamEvents,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly endpoint = ENDPOINT,
  ) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(
        `${this.endpoint}?${deepgramQuery(this.cfg, this.model)}`,
        {
          headers: { authorization: `Token ${this.apiKey}` },
        },
      );
      this.ws = ws;
      let opened = false;
      let error = '';
      ws.on('open', () => {
        opened = true;
        this.keepalive = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"KeepAlive"}');
        }, KEEPALIVE_MS);
        resolve();
      });
      ws.on('unexpected-response', (_req, res) => {
        error = `deepgram HTTP ${res.statusCode}`;
      });
      ws.on('message', (data) => {
        let msg: DeepgramMessage;
        try {
          msg = JSON.parse(String(data)) as DeepgramMessage;
        } catch {
          return;
        }
        const out = this.segmenter.handle(msg);
        if (out.finalized) this.emit(out.finalized);
        if (out.provisional !== null) this.events.provisional(out.provisional);
      });
      ws.on('error', (err) => {
        error ||= err.message;
        if (!opened) reject(new Error(error));
      });
      ws.on('close', (code) => {
        clearInterval(this.keepalive);
        const pending = this.segmenter.flush();
        if (pending) this.emit(pending);
        this.events.provisional('');
        this.closed?.();
        if (!opened) return reject(new Error(error || `closed ${code}`));
        if (!this.finishing) this.events.failed(error || `closed ${code}`);
      });
    });
  }

  private emit(u: { text: string; language: string | null }): void {
    this.events.original(u.text, { language: u.language, speaker: null });
    this.events.endpoint();
  }

  send(pcm: Buffer): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
  }

  async finish(): Promise<void> {
    this.finishing = true;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return this.close();
    const closed = new Promise<void>((r) => (this.closed = r));
    ws.send('{"type":"CloseStream"}');
    await within(closed, CLOSE_WAIT_MS);
    this.close();
  }

  close(): void {
    this.finishing = true;
    clearInterval(this.keepalive);
    this.ws?.close();
  }
}
