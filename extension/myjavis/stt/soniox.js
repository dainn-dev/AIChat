// Soniox real-time STT + translation over one WebSocket.

import { parseLines, parseTermPairs } from '../lib/settings.js';

const ENDPOINT = 'wss://stt-rt.soniox.com/transcribe-websocket';
const MAX_RECONNECT = 5;
const KEEPALIVE_MS = 10_000;
const CLOSE_WAIT_MS = 2500;
const CARRYOVER_CHARS = 500;
const FATAL = {
    400: 'Soniox rejected the configuration',
    401: 'Invalid Soniox API key',
    402: 'Soniox account is out of credits',
    403: 'Soniox key has no access to this model',
};

export function sonioxConfig(s, carryover = '') {
    const cfg = {
        api_key: s.soniox_api_key,
        model: s.soniox_model,
        audio_format: 'pcm_s16le',
        sample_rate: 16000,
        num_channels: 1,
        enable_endpoint_detection: true,
        max_endpoint_delay_ms: Number(s.endpoint_delay) || 2000,
        enable_speaker_diarization: true,
        enable_language_identification: true,
    };
    if (s.translation_type === 'two_way') {
        cfg.language_hints = [s.language_a, s.language_b];
        cfg.translation = { type: 'two_way', language_a: s.language_a, language_b: s.language_b };
    } else {
        if (s.source_language !== 'auto') cfg.language_hints = [s.source_language];
        cfg.translation = { type: 'one_way', target_language: s.target_language };
    }
    const context = {};
    const terms = parseLines(s.terms);
    const pairs = parseTermPairs(s.translation_terms);
    if (terms.length) context.terms = terms;
    if (pairs.length) context.translation_terms = pairs;
    if (carryover) context.text = `Recent conversation: ${carryover}`;
    if (Object.keys(context).length) cfg.context = context;
    return cfg;
}

/**
 * Group a response's tokens into ordered events. Runs of the same kind and
 * speaker are merged, and `<end>` keeps its position so text spoken after an
 * endpoint starts a new segment.
 */
export function parseTokens(tokens) {
    const events = [];
    let provisional = '';
    for (const t of tokens || []) {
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
        const speaker = t.speaker ?? null;
        const last = events.at(-1);
        if (last?.kind === kind && (translated || last.speaker === speaker)) last.text += t.text;
        else events.push({ kind, text: t.text, speaker, language: t.language ?? null });
    }
    return { events, provisional };
}

export class SonioxClient {
    /** @param {object} cb onOriginal, onTranslation, onProvisional, onEndpoint, onStatus, onError */
    constructor(cb) {
        this.cb = cb;
        this.ws = null;
        this._closing = false;
        this._attempts = 0;
        this._recent = '';
    }

    connect(settings) {
        this._settings = settings;
        this._open();
    }

    _open() {
        this.cb.onStatus('connecting');
        const ws = new WebSocket(ENDPOINT);
        this.ws = ws;
        let fatal = null;
        ws.onopen = () => {
            ws.send(JSON.stringify(sonioxConfig(this._settings, this._recent)));
            this._keepalive = setInterval(() => ws.readyState === WebSocket.OPEN
                && ws.send('{"type":"keepalive"}'), KEEPALIVE_MS);
            this.cb.onStatus('connected');
        };
        ws.onmessage = (e) => {
            let msg;
            try { msg = JSON.parse(e.data); } catch { return; }
            if (msg.error_code) {
                if (FATAL[msg.error_code]) fatal = `${FATAL[msg.error_code]}: ${msg.error_message || msg.error_code}`;
                return; // the server closes next; onclose decides
            }
            this._attempts = 0;
            this._handle(msg);
        };
        ws.onclose = (e) => {
            clearInterval(this._keepalive);
            this._closed?.();
            if (this._closing) return this.cb.onStatus('disconnected');
            this.cb.onProvisional('');
            this.cb.onEndpoint();
            if (fatal || this._attempts >= MAX_RECONNECT) {
                this.cb.onStatus('error');
                this.cb.onError(fatal || 'Lost connection to Soniox.');
                return;
            }
            this._attempts++;
            this.cb.onStatus('connecting');
            console.warn('[soniox] closed', e.code, 'retry', this._attempts);
            this._retry = setTimeout(() => this._open(), 1000 * this._attempts);
        };
    }

    _handle(msg) {
        if (!msg.tokens?.length) return;
        const { events, provisional } = parseTokens(msg.tokens);
        for (const ev of events) {
            if (ev.kind === 'end') this.cb.onEndpoint();
            else if (!ev.text.trim() && ev.kind === 'translation') continue;
            else if (ev.kind === 'original') this.cb.onOriginal(ev.text, ev);
            else {
                this._recent = (this._recent + ev.text).slice(-CARRYOVER_CHARS);
                this.cb.onTranslation(ev.text, {});
            }
        }
        this.cb.onProvisional(provisional);
    }

    sendAudio(pcm) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
    }

    /** Ask the server to flush its last tokens, then close. */
    async close() {
        this._closing = true;
        clearTimeout(this._retry);
        const ws = this.ws;
        if (!ws || ws.readyState !== WebSocket.OPEN) return ws?.close();
        const closed = new Promise((r) => { this._closed = r; });
        ws.send(''); // empty frame = end of audio
        await Promise.race([closed, new Promise((r) => setTimeout(r, CLOSE_WAIT_MS))]);
        ws.close();
    }
}
