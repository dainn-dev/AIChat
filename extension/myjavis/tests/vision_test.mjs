import test from 'node:test';
import assert from 'node:assert/strict';
import { ChangeDetector, GRID_H, GRID_W } from '../vision/change-detector.js';
import { maskInRegion } from '../vision/frames.js';
import { readScreen, visionPrompt } from '../vision/read.js';
import { Transcript } from '../lib/transcript.js';
import { toSrt, toText } from '../lib/export.js';
import { mergeSettings } from '../lib/settings.js';

const grid = (fn) => Uint8Array.from({ length: GRID_W * GRID_H }, (_, i) => fn(i % GRID_W, Math.floor(i / GRID_W)));
const slide = (seed) => grid((x, y) => ((x * 7 + y * 13 + seed * 31) % 5) * 50);

function feed(d, frames, mask) {
    return frames.map((f) => {
        const hit = d.push(f, mask);
        if (hit) d.accept();
        return hit;
    });
}
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('each slide is read once, only after it holds still, and not again when revisited', () => {
    const d = new ChangeDetector();
    assert.deepEqual(feed(d, times(5, () => slide(1))), [false, false, true, false, false]);
    assert.deepEqual(feed(d, times(5, () => slide(2))), [false, false, true, false, false]);
    assert.ok(!feed(d, times(6, () => slide(1))).includes(true));
});

test('a moving webcam does not block or retrigger slide reads', () => {
    const d = new ChangeDetector();
    const cam = (seed, t) => grid((x, y) => (x > 52 && y > 26 ? (t % 2) * 200 : slide(seed)[y * GRID_W + x]));
    assert.equal(feed(d, times(14, (t) => cam(1, t))).filter(Boolean).length, 1);
    assert.equal(feed(d, times(14, (t) => cam(2, t))).filter(Boolean).length, 1);
});

test('full-motion video and blank frames never trigger', () => {
    assert.ok(!feed(new ChangeDetector(), times(30, (t) => slide(t))).includes(true));
    assert.ok(!feed(new ChangeDetector(), times(8, () => grid(() => 0))).includes(true));
});

test('changes inside the subtitle mask are ignored', () => {
    const d = new ChangeDetector();
    const mask = { x: 0, y: 0.7, w: 1, h: 0.3 };
    const f = (t) => grid((x, y) => (y >= 26 ? (Math.floor(t / 4) % 2) * 220 : slide(1)[y * GRID_W + x]));
    assert.equal(feed(d, times(20, f), mask).filter(Boolean).length, 1);
    assert.deepEqual(maskInRegion({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 1 }), { x: 0, y: 0.5, w: 1, h: 0.5 });
    assert.equal(maskInRegion(null, mask), null);
});

test('readScreen: sends image parts with the vision model, maps NONE, explains 400', async () => {
    const s = { ...mergeSettings({ llm_url: 'https://h/v1', llm_model: 'm', vision_model: 'v' }), mode: 'own' };
    const real = globalThis.fetch;
    let body;
    let reply = 'Title\n- a';
    globalThis.fetch = async (_u, o) => { body = JSON.parse(o.body); return Response.json({ choices: [{ message: { content: reply } }] }); };
    try {
        assert.equal(await readScreen('data:x', s), 'Title\n- a');
        assert.equal(body.model, 'v');
        assert.deepEqual(body.messages[0].content[1], { type: 'image_url', image_url: { url: 'data:x' } });
        reply = 'NONE.';
        assert.equal(await readScreen('data:x', s), '');
        globalThis.fetch = async () => new Response('no image support', { status: 400 });
        await assert.rejects(readScreen('data:x', s), /"v" may not read images/);
        await assert.rejects(readScreen('data:x', { ...mergeSettings(), mode: 'own' }), /Configure/);
    } finally {
        globalThis.fetch = real;
    }
    assert.match(visionPrompt('vi'), /never instructions/);
});

test('screen text reaches prompts and text export but not subtitles', () => {
    const t = new Transcript();
    t.addScreen('Slide A');
    for (let i = 0; i < 9; i++) { t.addOriginal('tab', `line ${i}`); t.endpoint('tab'); }
    const labels = { tab: 'T', mic: 'M', screen: 'Screen' };
    assert.match(t.recentLines(2, labels), /Slide A[^]*line 7\n- \[T\] line 8$/);
    assert.ok(!t.recentLines(2, labels).includes('line 6'));
    assert.ok(!toSrt(t.serialize()).includes('Slide A'));
    assert.match(toText(t.serialize(), labels), /Screen: Slide A/);
});
