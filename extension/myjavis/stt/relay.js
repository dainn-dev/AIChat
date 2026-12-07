// Speech through the Chippi relay (/v1/stt/stream): the server holds the
// speech provider and its key. Same callbacks as the Soniox/Deepgram clients.

import { accessToken, BackendError, friendlyMessage, STT_URL } from '../lib/backend.js';
import { parseLines, parseTermPairs } from '../lib/settings.js';

const KEEPALIVE_MS = 10_000;
const MAX_RECONNECT = 5;
const CLOSE_WAIT_MS = 3000;
const FATAL = {
    4000: 'BAD_REQUEST',
    4008: 'START_TIMEOUT',
    4009: 'TOO_MANY_STREAMS',
    4402: 'INSUFFICIENT_BALANCE',
    // Compatibility with the previous quota-based relay.
    4429: 'QUOTA_EXCEEDED',
};
const MESSAGES = {
    TOO_MANY_STREAMS: 'Another live session is already using speech. Stop it first.',
    START_TIMEOUT: 'The speech service did not get the start message in time.',
    INSUFFICIENT_BALANCE: friendlyMessage('INSUFFICIENT_BALANCE', '', { metric: 'stt_seconds' }),
    QUOTA_EXCEEDED: friendlyMessage('QUOTA_EXCEEDED'),
};

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 2000));

/** The `start` message for these settings. */
export function startMessage(token, s) {
    const twoWay = s.translation_type === 'two_way';
    return {
        type: 'start',
        token,
        from: twoWay ? s.language_a : s.source_language,
        to: twoWay ? s.language_b : s.target_language,
        two_way: twoWay,
        terms: parseLines(s.terms).filter((t) => t.length <= 100).slice(0, 100),
        translation_terms: parseTermPairs(s.translation_terms)
            .filter((p) => p.source.length <= 100 && p.target.length <= 100).slice(0, 50),
        endpoint_delay_ms: clamp(s.endpoint_delay, 500, 5000),
    };
}

export class RelayClient {
    /** @param {object} cb onOriginal, onTranslation, onProvisional, onEndpoint, onStatus, onError */
    constructor(cb, { WebSocketImpl = globalThis.WebSocket, getToken = accessToken } = {}) {
        this.cb = cb;
        this._WS = WebSocketImpl;
        this._getToken = getToken;
        this._attempts = 0;
        this._conn = 0;
        this._closing = false;
        this._authRetried = false;
    }

    connect(settings) {
        this._settings = settings;
        void this._open(false);
    }

    async _open(forceToken) {
        this.cb.onStatus('connecting');
        let token;
        try {
            token = await this._getToken({ force: forceToken });
        } catch (err) {
            this.cb.onStatus('error');
            this.cb.onError(err instanceof BackendError ? err.message : `Speech: ${err.message}`);
            return;
        }
        if (this._closing) return this.cb.onStatus('disconnected');
        const conn = ++this._conn;
        const ws = new this._WS(STT_URL);
        ws.binaryType = 'arraybuffer';
        this.ws = ws;
        this._ready = false;
        this._error = null;
        this._reportedErrorCode = null;
        ws.onopen = () => ws.send(JSON.stringify(startMessage(token, this._settings)));
        ws.onmessage = (e) => {
            if (typeof e.data !== 'string') return;
            let msg;
            try { msg = JSON.parse(e.data); } catch { return; }
            this._handle(msg, conn);
        };
        ws.onclose = (e) => this._onClose(e);
    }

    /** Refs restart with each connection; keep them apart in the transcript. */
    _ref(conn, ref) {
        return `${conn}:${ref}`;
    }

    _handle(msg, conn) {
        switch (msg.type) {
            case 'ready':
                this._ready = true;
                this._attempts = 0;
                this._authRetried = false;
                this._byRef = msg.translation_mode === 'by_ref';
                clearInterval(this._keepalive);
                this._keepalive = setInterval(() => this.ws?.readyState === 1
                    && this.ws.send('{"type":"keepalive"}'), KEEPALIVE_MS);
                this.cb.onStatus('connected');
                return;
            case 'provisional':
                return this.cb.onProvisional(String(msg.text || ''));
            case 'original': {
                const meta = { speaker: msg.speaker ?? null, language: msg.language ?? null };
                if (!this._byRef) return this.cb.onOriginal(String(msg.text || ''), meta);
                // A whole utterance; its translation follows under the same ref.
                this.cb.onOriginal(String(msg.text || ''), { ...meta, ref: this._ref(conn, msg.ref) });
                return this.cb.onEndpoint();
            }
            case 'translation':
                if (msg.ref == null) return this.cb.onTranslation(String(msg.text || ''), {});
                return this.cb.onTranslation(msg.error ? '⚠' : String(msg.text || ''), { ref: this._ref(conn, msg.ref) });
            case 'endpoint':
                return this.cb.onEndpoint();
            case 'done':
                return this._done?.();
            case 'error':
                this._error = msg;
                // Translation can report a low wallet without closing speech. Remember that it was shown so a
                // fatal close carrying the same code does not duplicate the message.
                if (msg.code === 'INSUFFICIENT_BALANCE') {
                    this._reportedErrorCode = msg.code;
                    this.cb.onError(friendlyMessage(msg.code, msg.message));
                }
                return;
        }
    }

    _onClose(e) {
        clearInterval(this._keepalive);
        this._closed?.();
        this.cb.onProvisional('');
        this.cb.onEndpoint();
        if (this._closing) return this.cb.onStatus('disconnected');

        if (e.code === 4001 && !this._authRetried) {
            this._authRetried = true;
            return void this._open(true);
        }
        const code = FATAL[e.code] || (e.code === 4001 ? 'UNAUTHORIZED' : null)
            // A normal close may follow a wallet error sent just before stop.
            || (e.code === 1000 && this._error ? this._error.code : null);
        if (code) {
            this.cb.onStatus('error');
            if (this._reportedErrorCode !== code) {
                this.cb.onError(MESSAGES[code] || friendlyMessage(code, this._error?.message));
            }
            return;
        }
        if (this._attempts >= MAX_RECONNECT) {
            this.cb.onStatus('error');
            this.cb.onError('Lost connection to the Chippi speech service.');
            return;
        }
        this._attempts++;
        this.cb.onStatus('connecting');
        this._retry = setTimeout(() => void this._open(false), 1000 * this._attempts);
    }

    sendAudio(pcm) {
        if (this._ready && this.ws?.readyState === 1) this.ws.send(pcm);
    }

    /** Ask the server to flush, wait for `done`, then close. */
    async close() {
        this._closing = true;
        clearTimeout(this._retry);
        const ws = this.ws;
        if (!ws || ws.readyState !== 1 || !this._ready) {
            clearInterval(this._keepalive);
            return ws?.close();
        }
        let timer;
        const finished = new Promise((r) => { this._done = r; this._closed = r; });
        ws.send('{"type":"stop"}');
        await Promise.race([finished, new Promise((r) => { timer = setTimeout(r, CLOSE_WAIT_MS); })]);
        clearTimeout(timer);
        clearInterval(this._keepalive);
        ws.close();
    }
}
