// The Chippi service path: relay protocol, sign-in refresh, request bodies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayClient, startMessage } from '../stt/relay.js';
import { mergeSettings } from '../lib/settings.js';
import { Transcript } from '../lib/transcript.js';
import { BackendError, copilotBody, friendlyMessage, useLocalAuth, api, apiStream } from '../lib/backend.js';
import { summarize } from '../copilot/summary.js';
import { readScreen } from '../vision/read.js';
import { presetFor } from '../copilot/presets.js';

// ── Fake chrome.storage for auth.js ─────────────────────────
const store = {};
globalThis.chrome = {
    storage: {
        local: {
            get: async (k) => (typeof k === 'string' ? { [k]: store[k] } : Object.fromEntries(k.map((x) => [x, store[x]]))),
            set: async (o) => Object.assign(store, o),
            remove: async (k) => { delete store[k]; },
        },
    },
};
const auth = await import('../lib/auth.js');
const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const token = (exp, tier = 'plus') => jwt({ sub: 'u1', email: 'an@example.com', tier, exp: Math.floor(Date.now() / 1000) + exp }) + 'x'.repeat(20);

// ── Relay ───────────────────────────────────────────────────
class FakeWs {
    static last;
    constructor(url) { this.url = url; this.sent = []; this.readyState = 1; FakeWs.last = this; queueMicrotask(() => this.onopen?.()); }
    send(d) { this.sent.push(d); }
    close() { this.readyState = 3; }
    emit(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
    end(code) { this.readyState = 3; this.onclose({ code }); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
/** Ends a client a test left open, so its keepalive timer does not hold the run. */
const shut = (c) => { c._closing = true; clearInterval(c._keepalive); clearTimeout(c._retry); };
const recorder = () => {
    const out = { events: [], errors: [], status: [] };
    const t = new Transcript();
    out.transcript = t;
    out.cb = {
        onOriginal: (text, meta) => { out.events.push(['o', text]); t.addOriginal('tab', text, meta); },
        onTranslation: (text, meta) => { out.events.push(['t', text]); t.addTranslation('tab', text, meta); },
        onProvisional: () => {},
        onEndpoint: () => t.endpoint('tab'),
        onStatus: (s) => out.status.push(s),
        onError: (m) => out.errors.push(m),
    };
    return out;
};

test('relay start message: languages, glossary within limits, clamped pause', () => {
    const s = mergeSettings({ translation_type: 'two_way', language_a: 'en', language_b: 'vi',
        terms: `Kafka\n${'x'.repeat(101)}`, translation_terms: 'deploy = triển khai', endpoint_delay: 99999 });
    assert.deepEqual(startMessage('tok', s), {
        type: 'start', token: 'tok', from: 'en', to: 'vi', two_way: true, terms: ['Kafka'],
        translation_terms: [{ source: 'deploy', target: 'triển khai' }], endpoint_delay_ms: 5000,
    });
    assert.equal(startMessage('t', mergeSettings()).from, 'auto');
});

test('relay: by_ref utterances get their own translation, refs kept apart per connection', async () => {
    const r = recorder();
    const c = new RelayClient(r.cb, { WebSocketImpl: FakeWs, getToken: async () => 'tok' });
    c.connect(mergeSettings());
    await tick(); await tick();
    assert.equal(JSON.parse(FakeWs.last.sent[0]).token, 'tok');
    c.sendAudio(new Uint8Array(4)); // before ready: dropped
    assert.equal(FakeWs.last.sent.length, 1);
    FakeWs.last.emit({ type: 'ready', remaining_seconds: null, translation_mode: 'by_ref' });
    c.sendAudio(new Uint8Array(4));
    assert.equal(FakeWs.last.sent.length, 2);
    FakeWs.last.emit({ type: 'original', ref: 1, text: 'Hello', language: 'en', speaker: null });
    FakeWs.last.emit({ type: 'original', ref: 2, text: 'Bye', language: 'en', speaker: null });
    FakeWs.last.emit({ type: 'translation', ref: 2, text: 'Tạm biệt' });
    FakeWs.last.emit({ type: 'translation', ref: 1, text: 'Xin chào' });
    assert.deepEqual(r.transcript.segments.map((s) => [s.original, s.translation]), [['Hello', 'Xin chào'], ['Bye', 'Tạm biệt']]);
    assert.deepEqual(r.status, ['connecting', 'connected']);
    shut(c);
});

test('relay: running translations append; wallet exhaustion and auth closes', async () => {
    const r = recorder();
    let force = [];
    const c = new RelayClient(r.cb, { WebSocketImpl: FakeWs, getToken: async (o) => { force.push(o.force); return 'tok'; } });
    c.connect(mergeSettings());
    await tick(); await tick();
    FakeWs.last.emit({ type: 'ready', remaining_seconds: null, translation_mode: 'running' });
    assert.deepEqual(r.errors, []);
    FakeWs.last.emit({ type: 'original', ref: 1, text: 'Hel', language: null, speaker: null });
    FakeWs.last.emit({ type: 'original', ref: 2, text: 'lo', language: null, speaker: null });
    FakeWs.last.emit({ type: 'translation', text: 'Xin ' });
    FakeWs.last.emit({ type: 'translation', text: 'chào' });
    assert.deepEqual(r.transcript.segments.map((s) => [s.original, s.translation]), [['Hello', 'Xin chào']]);

    // Expired token: one reconnect with a refreshed token.
    FakeWs.last.end(4001);
    await tick(); await tick();
    assert.deepEqual(force, [false, true]);
    // Wallet exhaustion: no reconnect, one add-funds message even though the server sends an error before closing.
    FakeWs.last.emit({ type: 'error', code: 'INSUFFICIENT_BALANCE', message: 'x' });
    assert.equal(r.errors.length, 1);
    FakeWs.last.end(4402);
    assert.equal(r.status.at(-1), 'error');
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], /wallet balance[^]*Add funds/);
});

test('relay: close sends stop and waits for done', async () => {
    const r = recorder();
    const c = new RelayClient(r.cb, { WebSocketImpl: FakeWs, getToken: async () => 'tok' });
    c.connect(mergeSettings());
    await tick(); await tick();
    FakeWs.last.emit({ type: 'ready', remaining_seconds: null, translation_mode: 'running' });
    const ws = FakeWs.last;
    const closing = c.close();
    assert.equal(ws.sent.at(-1), '{"type":"stop"}');
    ws.emit({ type: 'done', used_seconds: 3 });
    await closing;
    assert.equal(ws.readyState, 3);
});

test('relay: signed out reports a sign-in message without opening a socket', async () => {
    const r = recorder();
    FakeWs.last = null;
    const c = new RelayClient(r.cb, { WebSocketImpl: FakeWs, getToken: async () => { throw new BackendError('NOT_SIGNED_IN'); } });
    c.connect(mergeSettings());
    await tick();
    assert.equal(FakeWs.last, null);
    assert.match(r.errors[0], /Sign in to Chippi/);
});

// ── Sign-in ─────────────────────────────────────────────────

test('auth: one refresh for concurrent callers; revoked refresh signs out', async () => {
    const real = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async (url, o) => {
        calls++;
        assert.match(url, /\/auth\/refresh$/);
        assert.equal(JSON.parse(o.body).refresh_token, 'r'.repeat(30));
        await tick();
        return Response.json({ access_token: token(900), refresh_token: 'n'.repeat(30) });
    };
    try {
        await auth.signIn({ access_token: token(10), refresh_token: 'r'.repeat(30) });
        const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()]);
        assert.equal(calls, 1);
        assert.equal(a, b);
        assert.equal(store.chippi_auth.refresh_token, 'n'.repeat(30));
        // Fresh token: no refresh.
        await auth.accessToken();
        assert.equal(calls, 1);

        globalThis.fetch = async () => new Response('{}', { status: 401 });
        assert.equal(await auth.accessToken({ force: true }), null);
        assert.equal(store.chippi_auth, undefined);
        assert.equal((await auth.account()).signedIn, false);
    } finally {
        globalThis.fetch = real;
    }
});

test('auth: refuses junk sign-ins; a stale own_keys setting is ignored', async () => {
    await assert.rejects(auth.signIn({ access_token: 'x', refresh_token: 'y' }));
    await assert.rejects(auth.signIn({ access_token: 'a'.repeat(40), refresh_token: 'b'.repeat(40) }));
    await auth.signIn({ access_token: token(900, 'free'), refresh_token: 'r'.repeat(30) });
    store.settings = { own_keys: true };
    assert.deepEqual(await auth.account(), { signedIn: true, email: 'an@example.com', tier: 'free' });
    delete store.settings;
});

// ── Service calls ───────────────────────────────────────────

test('api: bearer token, one retry with a refreshed token on 401, wallet errors', async () => {
    const seen = [];
    useLocalAuth({ accessToken: async ({ force }) => (force ? 'fresh' : 'stale'), account: async () => ({}) });
    const real = globalThis.fetch;
    globalThis.fetch = async (url, o) => {
        seen.push(o.headers.Authorization);
        if (o.headers.Authorization === 'Bearer stale') return new Response('{}', { status: 401 });
        return Response.json({ error: { code: 'INSUFFICIENT_BALANCE', message: 'x', details: { metric: 'assist', required_vnd: 50 } } }, { status: 402 });
    };
    try {
        await assert.rejects(api('/v1/live/summary', {}), (err) => {
            assert.equal(err.code, 'INSUFFICIENT_BALANCE');
            assert.match(err.message, /wallet balance[^]*50₫[^]*Add funds/);
            return true;
        });
        assert.deepEqual(seen, ['Bearer stale', 'Bearer fresh']);
    } finally {
        globalThis.fetch = real;
        useLocalAuth(null);
    }
});

test('apiStream: deltas, then an error event becomes a BackendError', async () => {
    useLocalAuth({ accessToken: async () => 't', account: async () => ({}) });
    const real = globalThis.fetch;
    globalThis.fetch = async () => new Response('data: {"delta":"- a"}\n\ndata: {"error":{"code":"UPSTREAM_ERROR","message":"x"}}\n\n');
    const got = [];
    try {
        await assert.rejects(apiStream('/v1/live/hints', {}, { onEvent: (e) => got.push(e) }), { code: 'UPSTREAM_ERROR' });
        assert.deepEqual(got, [{ delta: '- a' }]);
    } finally {
        globalThis.fetch = real;
        useLocalAuth(null);
    }
});

test('copilot body fits the server limits and picks languages', () => {
    const s = mergeSettings({ translation_type: 'two_way', language_a: 'en', language_b: 'vi', suggestion_type: 'both' });
    const body = copilotBody(presetFor('meeting'), s, { question: 'q'.repeat(5000), recent: 'r', context: 'c'.repeat(13000) });
    assert.equal(body.preset, 'meeting');
    assert.equal(body.spoken, 'en');
    assert.equal(body.reading, 'vi');
    assert.equal(body.question.length, 4000);
    assert.equal(body.context.length, 12000);
    assert.equal('draft' in body, false);
});

test('summary and screen reading always go to the service', async () => {
    useLocalAuth({ accessToken: async () => 't', account: async () => ({}) });
    const real = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, o) => {
        calls.push([url.replace(/^https?:\/\/[^/]+/, ''), JSON.parse(o.body)]);
        return Response.json({ text: ' Key points ' });
    };
    try {
        const s = mergeSettings();
        assert.equal(await summarize([{ source: 'tab', original: 'hi' }], { tab: 'Others', mic: 'Me' }, s), 'Key points');
        assert.equal(await readScreen('data:image/jpeg;base64,AA==', s), 'Key points');
        assert.deepEqual(calls, [
            ['/v1/live/summary', { dialogue: 'Others: hi', language: 'vi' }],
            ['/v1/live/vision', { image: 'data:image/jpeg;base64,AA==', language: 'vi' }],
        ]);
    } finally {
        globalThis.fetch = real;
        useLocalAuth(null);
    }
});

test('friendly messages direct wallet and legacy billing errors to add funds', () => {
    assert.match(friendlyMessage('INSUFFICIENT_BALANCE', '', { metric: 'vision', required_vnd: 500 }), /screen read[^]*500₫[^]*billing/);
    assert.match(friendlyMessage('UPGRADE_REQUIRED', '', { required_tier: 'plus' }), /wallet[^]*billing/);
    assert.match(friendlyMessage('NOT_SIGNED_IN'), /Sign in/);
});
