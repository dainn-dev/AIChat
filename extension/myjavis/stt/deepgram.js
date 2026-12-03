// Deepgram streaming STT. Transcribes only; each finished utterance is
// translated through the injected `translate` function.

const ENDPOINT = 'wss://api.deepgram.com/v1/listen';
const KEEPALIVE_MS = 5000;
const MAX_RECONNECT = 5;
const CLOSE_WAIT_MS = 2500;
const TRANSLATE_WAIT_MS = 8000;
const MAX_UTTERANCE_CHARS = 400;
// Scripts written without spaces; Hangul is excluded (Korean uses spaces).
const NO_SPACE = /[぀-ヿ㐀-鿿＀-￯]/;

function join(a, b) {
    if (!a || !b) return a || b;
    return NO_SPACE.test(a.slice(-1)) || NO_SPACE.test(b[0]) ? a + b : `${a} ${b}`;
}

export function deepgramQuery(s) {
    // `multi` is the only way to stream without one fixed language.
    const multi = s.translation_type === 'two_way' || s.source_language === 'auto';
    const q = new URLSearchParams({
        model: s.deepgram_model,
        language: multi ? 'multi' : s.source_language,
        endpointing: multi ? '100' : '300',
        encoding: 'linear16', sample_rate: '16000', channels: '1',
        interim_results: 'true', utterance_end_ms: '1000', smart_format: 'true',
    });
    return q.toString();
}

export class DeepgramSegmenter {
    constructor(maxChars = MAX_UTTERANCE_CHARS) {
        this._max = maxChars;
        this._buf = '';
        this._lang = null;
    }

    flush() {
        if (!this._buf) return null;
        const out = { text: this._buf, language: this._lang };
        this._buf = '';
        this._lang = null;
        return out;
    }

    /** @returns {{ provisional: string|null, finalized: object|null }} null = unchanged */
    handle(msg) {
        if (msg?.type === 'UtteranceEnd') {
            const finalized = this.flush();
            return { provisional: finalized ? '' : null, finalized };
        }
        if (msg?.type !== 'Results') return { provisional: null, finalized: null };
        const alt = msg.channel?.alternatives?.[0] || {};
        const text = (alt.transcript || '').trim();
        if (!msg.is_final) return { provisional: join(this._buf, text), finalized: null };
        this._buf = join(this._buf, text);
        if (text && alt.languages?.[0]) this._lang = alt.languages[0];
        const finalized = msg.speech_final || this._buf.length >= this._max ? this.flush() : null;
        return { provisional: this._buf, finalized };
    }
}

export class DeepgramClient {
    constructor(cb, translate) {
        this.cb = cb;
        this._translate = translate;
        this._segmenter = new DeepgramSegmenter();
        this._tail = Promise.resolve(); // emit translations in utterance order
        this._ref = 0;
        this._attempts = 0;
        this._closing = false;
    }

    connect(settings) {
        this._settings = settings;
        this._open();
    }

    _open() {
        this.cb.onStatus('connecting');
        let opened = false;
        const ws = new WebSocket(`${ENDPOINT}?${deepgramQuery(this._settings)}`, ['token', this._settings.deepgram_api_key]);
        this.ws = ws;
        ws.onopen = () => {
            opened = true;
            this._keepalive = setInterval(() => ws.readyState === WebSocket.OPEN
                && ws.send('{"type":"KeepAlive"}'), KEEPALIVE_MS);
            this.cb.onStatus('connected');
        };
        ws.onmessage = (e) => {
            let msg;
            try { msg = JSON.parse(e.data); } catch { return; }
            this._attempts = 0;
            const out = this._segmenter.handle(msg);
            if (out.finalized) this._emit(out.finalized);
            if (out.provisional !== null) this.cb.onProvisional(out.provisional);
        };
        ws.onclose = (e) => {
            clearInterval(this._keepalive);
            this._closed?.();
            const pending = this._segmenter.flush();
            if (pending) this._emit(pending);
            this.cb.onProvisional('');
            if (this._closing) return this.cb.onStatus('disconnected');
            const refused = !opened && this._attempts === 0;
            if (refused || this._attempts >= MAX_RECONNECT) {
                this.cb.onStatus('error');
                this.cb.onError(refused
                    ? `Deepgram refused the connection (${e.code}). Check the API key, model and language.`
                    : 'Lost connection to Deepgram.');
                return;
            }
            this._attempts++;
            this.cb.onStatus('connecting');
            this._retry = setTimeout(() => this._open(), 1000 * this._attempts);
        };
    }

    _emit({ text, language }) {
        const ref = ++this._ref;
        this.cb.onOriginal(text, { language, ref });
        this.cb.onEndpoint();
        const job = this._translate(text).then((t) => ({ t }), (err) => ({ err }));
        this._tail = this._tail.then(() => job).then(({ t, err }) => {
            if (err) this.cb.onError(`Translation failed: ${err.message}`);
            this.cb.onTranslation(err ? '⚠' : t, { ref });
        });
    }

    sendAudio(pcm) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
    }

    async close() {
        this._closing = true;
        clearTimeout(this._retry);
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        if (this.ws?.readyState === WebSocket.OPEN) {
            const closed = new Promise((r) => { this._closed = r; });
            this.ws.send('{"type":"CloseStream"}');
            await Promise.race([closed, wait(CLOSE_WAIT_MS)]);
        }
        this.ws?.close();
        const pending = this._segmenter.flush();
        if (pending) this._emit(pending);
        await Promise.race([this._tail, wait(TRANSLATE_WAIT_MS)]);
    }
}
