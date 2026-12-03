import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTokens, sonioxConfig } from '../stt/soniox.js';
import { DeepgramClient, DeepgramSegmenter, deepgramQuery } from '../stt/deepgram.js';
import { mergeSettings } from '../lib/settings.js';

const O = (text, extra = {}) => ({ text, is_final: true, translation_status: 'original', speaker: '1', ...extra });
const T = (text) => ({ text, is_final: true, translation_status: 'translation' });

test('soniox tokens keep order around <end> and split by speaker', () => {
    const { events, provisional } = parseTokens([O('Hi '), O('there'), T('Chào'), { text: '<end>', is_final: true },
        O('Yo', { speaker: '2' }), { text: ' maybe', is_final: false, translation_status: 'original' },
        { text: ' x', is_final: false, translation_status: 'translation' }]);
    assert.deepEqual(events.map((e) => [e.kind, e.text]),
        [['original', 'Hi there'], ['translation', 'Chào'], ['end', undefined], ['original', 'Yo']]);
    assert.equal(provisional, ' maybe');
});

test('soniox config: one-way, two-way and context', () => {
    const one = sonioxConfig(mergeSettings({ translation_terms: 'a = b\nbad', terms: 'Kafka' }), 'prev');
    assert.deepEqual(one.translation, { type: 'one_way', target_language: 'vi' });
    assert.equal(one.language_hints, undefined);
    assert.deepEqual(one.context, { terms: ['Kafka'], translation_terms: [{ source: 'a', target: 'b' }], text: 'Recent conversation: prev' });
    assert.deepEqual(sonioxConfig(mergeSettings({ translation_type: 'two_way' })).language_hints, ['en', 'vi']);
});

test('deepgram query picks multi for auto-detect', () => {
    assert.match(deepgramQuery(mergeSettings()), /language=multi/);
    assert.match(deepgramQuery(mergeSettings({ source_language: 'ja' })), /language=ja/);
});

test('deepgram segmenter joins fragments and flushes on speech_final', () => {
    const s = new DeepgramSegmenter();
    const r = (transcript, o = {}) => ({ type: 'Results', channel: { alternatives: [{ transcript }] }, ...o });
    assert.equal(s.handle(r('hello')).provisional, 'hello');
    assert.equal(s.handle(r('hello', { is_final: true })).provisional, 'hello');
    assert.equal(s.handle(r('world', { is_final: true, speech_final: true })).finalized.text, 'hello world');
    s.handle(r('こん', { is_final: true }));
    s.handle(r('にちは', { is_final: true }));
    assert.equal(s.handle({ type: 'UtteranceEnd' }).finalized.text, 'こんにちは');
});

test('deepgram emits translations in utterance order', async () => {
    const got = [];
    const cb = { onOriginal() {}, onEndpoint() {}, onProvisional() {}, onError() {}, onStatus() {}, onTranslation: (t, { ref }) => got.push([t, ref]) };
    const c = new DeepgramClient(cb, (t) => new Promise((r) => setTimeout(() => r(t.toUpperCase()), t === 'slow' ? 30 : 1)));
    c._emit({ text: 'slow' });
    c._emit({ text: 'fast' });
    await c._tail;
    assert.deepEqual(got, [['SLOW', 1], ['FAST', 2]]);
});
