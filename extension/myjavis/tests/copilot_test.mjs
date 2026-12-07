import test from 'node:test';
import assert from 'node:assert/strict';
import { EarlyScheduler } from '../copilot/early-scheduler.js';
import { chunkText, gatherItems, selectExcerpts, tokenize } from '../copilot/excerpts.js';
import { docxText } from '../copilot/documents.js';
import { PRESETS } from '../copilot/presets.js';
import { isSilent } from '../copilot/silence.js';
import { buildDialogue } from '../copilot/review.js';
import { splitDialogue, summarize } from '../copilot/summary.js';
import { mergeSettings } from '../lib/settings.js';
import { strToU8, zipSync } from '../vendor/fflate.mjs';

function scheduler() {
    const log = [];
    let now = 0;
    const s = new EarlyScheduler({ now: () => now, fire: (t) => log.push(t), cancel: () => log.push('CANCEL') });
    return { s, log, tick: (ms) => { now += ms; } };
}

test('scheduler fires once per stable text', () => {
    const { s, log, tick } = scheduler();
    for (let i = 0; i < 6; i++) { s.observe('tell me about caching'); tick(600); }
    s.done();
    for (let i = 0; i < 6; i++) { s.observe('tell me about caching'); tick(600); }
    assert.deepEqual(log, ['tell me about caching']);
});

test('scheduler ignores short fragments and cancels on rewrite', () => {
    const { s, log } = scheduler();
    s.observe('hi there'); s.observe('hi there');
    s.observe('tell me about caching'); s.observe('tell me about caching');
    s.observe('sell me about caching');
    assert.deepEqual(log, ['tell me about caching', 'CANCEL']);
});

test('endpoint replaces an in-flight partial with the final question', () => {
    const { s, log } = scheduler();
    s.observe('tell me about caching'); s.observe('tell me about caching');
    s.endpoint('Tell me about caching in Redis');
    assert.deepEqual(log, ['tell me about caching', 'CANCEL', 'tell me about caching in redis']);
    s.endpoint('');
    assert.equal(log.length, 3);
});

test('scheduler caps fires per minute', () => {
    const { s, log, tick } = scheduler();
    for (let i = 0; i < 30; i++) { s.endpoint(`question number ${i} goes here`); s.done(); tick(100); }
    assert.equal(log.length, 20);
});

test('chunking: bounds, overlap and space-less scripts', () => {
    assert.deepEqual(chunkText('aaaa bbbb cccc dddd', 9, 0), ['aaaa bbbb', 'cccc dddd']);
    assert.ok(chunkText('aaaa bbbb cccc dddd eeee', 14, 5)[1].startsWith('bbbb') || chunkText('aaaa bbbb cccc dddd eeee', 14, 5)[1].startsWith('cccc'));
    const jp = chunkText('漢'.repeat(3000) + '字');
    assert.ok(jp.length >= 2 && jp.every((c) => c.length <= 1200));
    const long = chunkText(Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' '));
    assert.ok(long.every((c) => c.length <= 1200));
    assert.ok(long.at(-1).endsWith('word1999'));
    assert.deepEqual(chunkText('  '), []);
});

test('tokenize handles CJK bigrams, Vietnamese and stopwords', () => {
    assert.ok(tokenize('分散システム').has('分散'));
    assert.ok(tokenize('hệ thống').has('hệ'));
    assert.ok(tokenize('C# and the').has('c#') && !tokenize('C# and the').has('the'));
});

test('excerpts rank by overlap, dedupe, lead with the summary', () => {
    const items = [{ label: 'JD', text: 'Needs Go' }, { label: 'CV', text: 'Built a Kafka pipeline' }, { label: 'STORY', text: 'built a kafka pipeline' }];
    assert.equal(selectExcerpts('kafka experience?', items, { summary: 'Senior dev' }), '[SUMMARY] Senior dev\n---\n[CV] Built a Kafka pipeline');
    assert.equal(selectExcerpts('分散', [{ label: 'CV', text: '分散システム設計' }, { label: 'JD', text: 'x' }]), '[CV] 分散システム設計');
});

test('documents and profile stay within their preset', () => {
    const docs = [{ docType: 'cv', chunks: ['c'] }, { docType: 'brief', chunks: ['b'] }];
    const s = mergeSettings({ profile_stories: 'one\n\ntwo' });
    assert.deepEqual(gatherItems(PRESETS.interview, docs, s).map((i) => i.text), ['c', 'one', 'two']);
    assert.deepEqual(gatherItems(PRESETS.meeting, docs, s).map((i) => i.text), ['b']);
});

test('docx extraction', () => {
    const xml = '<w:document><w:p><w:r><w:t xml:space="preserve">A &amp; B</w:t><w:tab/><w:t>C&#233;</w:t></w:r></w:p><w:p><w:tbl/><w:t>D</w:t></w:p></w:document>';
    assert.equal(docxText(zipSync({ 'word/document.xml': strToU8(xml) })), 'A & B Cé\nD\n');
    assert.throws(() => docxText(zipSync({ 'x.txt': strToU8('') })), /DOCX/);
});

test('silence token is recognised in any case and punctuation', () => {
    assert.ok(isSilent(' None.\n'));
    assert.ok(isSilent('NONE!'));
    assert.ok(!isSilent('Nothing yet'));
});

test('dialogue keeps the newest lines', () => {
    const segs = [{ source: 'tab', original: 'old' }, { source: 'mic', original: 'new' }];
    assert.equal(buildDialogue(segs, { tab: 'A', mic: 'B' }, 8), 'B: new');
});

test('summary: splits long transcripts on line boundaries and needs content', async () => {
    const labels = { tab: 'A', mic: 'B' };
    const segs = ['one', ' ', 'two', 'three'].map((original) => ({ source: 'tab', original }));
    assert.deepEqual(splitDialogue(segs, labels, 13), ['A: one\nA: two', 'A: three']);
    await assert.rejects(summarize([], labels, mergeSettings()), /Nothing/);
});
