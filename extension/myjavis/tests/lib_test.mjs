import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript } from '../lib/transcript.js';
import { toSrt, toText } from '../lib/export.js';
import { DEFAULT_SETTINGS, mergeSettings, missingConfig } from '../lib/settings.js';
import { PcmFramer } from '../audio/pcm.js';
import { chatUrl, complete, completeStream, SseParser } from '../llm/client.js';
import { cleanTranslation, translationPrompt } from '../llm/translate.js';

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

test('settings merge keeps known keys only and secrets separate', () => {
    const s = mergeSettings({ font_size: 30, junk: 1, copilot: null }, { llm_api_key: 'k' });
    assert.equal(s.font_size, 30);
    assert.equal(s.junk, undefined);
    assert.equal(s.copilot, DEFAULT_SETTINGS.copilot);
    assert.equal(s.llm_api_key, 'k');
    assert.match(missingConfig(s), /Soniox/);
    assert.equal(missingConfig({ ...s, soniox_api_key: 'x' }), null);
    assert.match(missingConfig({ ...s, soniox_api_key: 'x', copilot: 'meeting' }), /LLM/);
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

test('llm client: url, parameter fallback, streaming, errors', async () => {
    assert.equal(chatUrl('https://h/v1/'), 'https://h/v1/chat/completions');
    assert.equal(chatUrl('https://h/v1/chat/completions'), 'https://h/v1/chat/completions');
    const real = globalThis.fetch;
    const bodies = [];
    const s = { llm_url: 'https://h/v1', llm_model: 'm', llm_api_key: 'k' };
    try {
        globalThis.fetch = async (_u, { body }) => {
            bodies.push(JSON.parse(body));
            if (bodies.length === 1) return new Response("Unsupported 'max_tokens'", { status: 400 });
            if (bodies.length === 2) return new Response("bad 'temperature'", { status: 400 });
            return Response.json({ choices: [{ message: { content: 'ok' } }] });
        };
        assert.equal(await complete(s, 'p'), 'ok');
        assert.equal(bodies[2].max_completion_tokens, 400);
        assert.ok(!('temperature' in bodies[2]) && !('max_tokens' in bodies[2]));
        globalThis.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}\n\ndata: [DONE]\n\n');
        const d = [];
        assert.equal(await completeStream(s, 'p', { onDelta: (x) => d.push(x) }), 'ab');
        assert.deepEqual(d, ['a', 'b']);
        // A gateway that streams although `stream` was not requested.
        globalThis.fetch = async () => new Response('data: {"id":"x","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{"content":"xin "}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"chào"}}]}\n\ndata: [DONE]');
        assert.equal(await complete(s, 'p'), 'xin chào');
        globalThis.fetch = async () => new Response('data: {"error":{"message":"overloaded"}}\n\n');
        await assert.rejects(complete(s, 'p'), /overloaded/);
        globalThis.fetch = async () => new Response('nope', { status: 401 });
        await assert.rejects(complete(s, 'p'), /401/);
    } finally {
        globalThis.fetch = real;
    }
});

test('translation prompt and cleanup', () => {
    const p = translationPrompt('hi', mergeSettings({ source_language: 'en', translation_terms: 'x = y' }));
    assert.match(p, /from en into vi/);
    assert.match(p, /x = y/);
    assert.equal(cleanTranslation(' "a" '), 'a');
});

test('complete: SSE body after a BOM or id line', async () => {
    const { complete } = await import('../llm/client.js');
    const chunk = (d) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: d }] })}\n\n`;
    for (const prefix of ['﻿', 'id: 1\n', '\n']) {
        globalThis.fetch = async () => new Response(prefix + chunk({ role: 'assistant' }) + chunk({ content: 'Hi' }));
        assert.equal(await complete({ llm_url: 'http://x', llm_model: 'm' }, 'p'), 'Hi');
    }
});
