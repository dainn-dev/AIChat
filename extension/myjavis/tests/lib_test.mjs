import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript } from '../lib/transcript.js';
import { toSrt, toText } from '../lib/export.js';
import { DEFAULT_SETTINGS, mergeSettings, purgeOwnKeySettings } from '../lib/settings.js';
import { PcmFramer } from '../audio/pcm.js';
import { SseParser } from '../lib/sse.js';

test('transcript pairs a late translation with the closed segment', () => {
    const t = new Transcript();
    t.addOriginal('tab', 'One.');
    t.endpoint('tab');
    t.addOriginal('tab', ' Two');
    t.addTranslation('tab', 'Một.');
    t.addTranslation('tab', 'Hai');
    assert.deepEqual(t.segments.map((s) => [s.original, s.translation]), [['One.', 'Một.'], ['Two', 'Hai']]);
});

test('transcript: refs match exactly, sources stay apart, speakers split', () => {
    const t = new Transcript();
    t.addOriginal('tab', 'a', { ref: 1 });
    t.addOriginal('tab', 'b', { ref: 2 });
    t.addTranslation('tab', 'B', { ref: 2 });
    t.addTranslation('tab', 'A', { ref: 1 });
    t.addOriginal('mic', 'x', { speaker: '1' });
    t.addOriginal('mic', 'y', { speaker: '2' });
    t.addOriginal('mic', '  ', { speaker: '3' });
    assert.deepEqual(t.segments.map((s) => s.original + s.translation), ['aA', 'bB', 'x', 'y']);
    assert.equal(t.liveText('mic'), 'y');
    assert.equal(t.liveText('tab'), '');
});

test('srt and text export', () => {
    const segs = [{ source: 'tab', original: 'Hi', translation: 'Chào', startMs: 3661001, endMs: 3661500 }];
    assert.equal(toSrt(segs), '1\n01:01:01,001 --> 01:01:02,001\nHi\nChào\n');
    assert.equal(toText(segs, { tab: 'Tab' }), '[01:01:01] Tab: Hi\n    → Chào');
});

test('settings merge keeps known keys only; own-key settings are gone', () => {
    const s = mergeSettings({ font_size: 30, junk: 1, copilot: null, own_keys: true, llm_url: 'https://x' });
    assert.equal(s.font_size, 30);
    assert.equal(s.junk, undefined);
    assert.equal(s.copilot, DEFAULT_SETTINGS.copilot);
    assert.equal(s.own_keys, undefined);
    assert.equal(s.llm_url, undefined);
    for (const k of ['own_keys', 'stt_provider', 'llm_url', 'llm_model', 'vision_model']) assert.ok(!(k in DEFAULT_SETTINGS), k);
});

test('purge deletes stored provider keys and own-key settings, keeps the rest', async () => {
    const store = {
        settings: { font_size: 30, own_keys: true, stt_provider: 'soniox', llm_url: 'https://x', llm_model: 'm' },
        secrets: { soniox_api_key: 'sk', llm_api_key: 'lk' },
    };
    const real = globalThis.chrome;
    globalThis.chrome = { storage: { local: {
        get: async (k) => Object.fromEntries([k].flat().map((x) => [x, store[x]])),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => { delete store[k]; },
    } } };
    try {
        await purgeOwnKeySettings();
        assert.equal(store.secrets, undefined);
        assert.deepEqual(store.settings, { font_size: 30 });
        await purgeOwnKeySettings(); // idempotent
        assert.deepEqual(store.settings, { font_size: 30 });
    } finally {
        globalThis.chrome = real;
    }
});

test('pcm framer clamps and frames', () => {
    const f = new PcmFramer(2);
    assert.equal(f.push([2]).length, 0);
    const [buf] = f.push([-2, 0]);
    assert.deepEqual([...new Int16Array(buf)], [32767, -32768]);
});

test('sse parser survives split UTF-8 and CRLF', () => {
    const p = new SseParser();
    const bytes = new TextEncoder().encode('data: hé\r\n\n: c\ndata:[DONE]\n');
    const cut = 8; // inside é
    assert.deepEqual([...p.feed(bytes.slice(0, cut)), ...p.feed(bytes.slice(cut))], ['hé', '[DONE]']);
});
