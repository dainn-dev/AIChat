import test from 'node:test';
import assert from 'node:assert/strict';
import { EarlyScheduler } from '../copilot/early-scheduler.js';
import { chunkText, gatherItems, selectExcerpts, tokenize } from '../copilot/excerpts.js';
import { docxText } from '../copilot/documents.js';
import { parseReview, parseSuggestions } from '../copilot/parse.js';
import { PRESETS } from '../copilot/presets.js';
import { earlyPrompt, reviewPrompt, suggestPrompt } from '../copilot/prompts.js';
import { SilenceFilter, isSilent } from '../copilot/silence.js';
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

test('silence token never leaks', () => {
    const feed = (chunks) => { const f = new SilenceFilter(); return chunks.map((c) => f.push(c)).join(''); };
    assert.equal(feed(['NO', 'NE', '.']), '');
    assert.equal(feed(['No', 'thing yet']), 'Nothing yet');
    assert.equal(feed(['- Ask', ' x']), '- Ask x');
    assert.ok(isSilent(' None.\n'));
});

test('prompts: meeting never mentions interviews; interview is grounded', () => {
    const s = mergeSettings();
    const x = { recent: '', context: '', question: 'q' };
    const m = PRESETS.meeting;
    for (const p of [suggestPrompt(m, s, x), earlyPrompt(m, s, x), reviewPrompt(m, { dialogue: '', hasMic: true, language: 'vi' })]) {
        assert.doesNotMatch(p, /candidate|interview/i);
    }
    assert.match(earlyPrompt(m, s, x), /exactly NONE/);
    assert.match(suggestPrompt(PRESETS.interview, s, x), /Never claim experience/);
    assert.match(reviewPrompt(PRESETS.interview, { dialogue: '', hasMic: false, language: 'vi' }), /null/);
});

test('suggestion and review parsing tolerate noise', () => {
    assert.deepEqual(parseSuggestions('```json\n[{"target":"a","translation":"b"}]\n```', 'both'), [{ target: 'a', translation: 'b' }]);
    assert.deepEqual(parseSuggestions('["a"]', 'translation'), [{ target: '', translation: 'a' }]);
    assert.deepEqual(parseSuggestions('- one\n- two', 'target').map((x) => x.target), ['one', 'two']);
    const r = parseReview('x {"overall":"o","questions":[{"question":"q","score":9},{"question":"w","score":3}]} y', 'scored', true);
    assert.deepEqual(r.questions.map((q) => q.score), [null, 3]);
    assert.equal(parseReview('{"questions":[{"question":"q","score":3}]}', 'scored', false).questions[0].score, null);
    assert.deepEqual(parseReview('{"action_items":[{"task":"t"},{"owner":"z"}]}', 'minutes', true).action_items.length, 1);
    assert.throws(() => parseReview('none', 'scored', true));
});

test('dialogue keeps the newest lines', () => {
    const segs = [{ source: 'tab', original: 'old' }, { source: 'mic', original: 'new' }];
    assert.equal(buildDialogue(segs, { tab: 'A', mic: 'B' }, 8), 'B: new');
});

test('summary: splits long transcripts, merges parts, needs content and an LLM', async () => {
    const labels = { tab: 'A', mic: 'B' };
    const segs = ['one', ' ', 'two', 'three'].map((original) => ({ source: 'tab', original }));
    assert.deepEqual(splitDialogue(segs, labels, 13), ['A: one\nA: two', 'A: three']);
    const s = { ...mergeSettings({ llm_url: 'https://h/v1', llm_model: 'm' }), mode: 'own' };
    await assert.rejects(summarize([], labels, s), /Nothing/);
    await assert.rejects(summarize(segs, labels, { ...mergeSettings(), mode: 'own' }), /LLM/);
    const prompts = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (_u, { body }) => {
        prompts.push(JSON.parse(body).messages[0].content);
        return Response.json({ choices: [{ message: { content: ` S${prompts.length} ` } }] });
    };
    try {
        assert.equal(await summarize(segs, labels, s), 'S1');
        assert.match(prompts[0], /language code vi[^]*A: three/);
        const long = [{ source: 'tab', original: 'x'.repeat(15000) }, { source: 'mic', original: 'y'.repeat(15000) }];
        assert.equal(await summarize(long, labels, s), 'S4');
        assert.match(prompts[3], /Part 1:\nS2[^]*Part 2:\nS3/);
    } finally {
        globalThis.fetch = real;
    }
});
