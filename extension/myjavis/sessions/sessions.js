import { $, el } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { toSrt, toText } from '../lib/export.js';
import { runtimeSettings } from '../lib/backend.js';
import { loadSettings } from '../lib/settings.js';
import { presetFor, PLAIN_LABELS } from '../copilot/presets.js';
import { summarize } from '../copilot/summary.js';
import { reviewSession } from '../copilot/review.js';

const labelsOf = (s) => presetFor(s.copilot)?.labels || PLAIN_LABELS;

function download(session, ext, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const name = session.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'session';
    el('a', { href: url, download: `${name}.${ext}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const section = (title, items) => (items.length ? [el('h3', {}, title), el('ul', {}, ...items.map((i) => el('li', {}, i)))] : []);

function renderReview(r) {
    const box = el('div', {}, el('h3', {}, 'Review'), el('p', {}, r.overall));
    if (r.kind === 'minutes') {
        box.append(...section('Decisions', r.decisions),
            ...section('Action items', r.action_items.map((a) => [a.task, a.owner && `— ${a.owner}`, a.due && `(${a.due})`].filter(Boolean).join(' '))),
            ...section('Open questions', r.open_questions));
    } else {
        for (const q of r.questions) {
            box.append(el('div', { className: 'card' }, el('strong', {}, q.question + (q.score ? ` — ${q.score}/5` : '')),
                el('p', {}, q.answer_summary), el('p', { className: 'dim' }, q.feedback),
                q.stronger_answer ? el('p', {}, `Stronger answer: ${q.stronger_answer}`) : null));
        }
        box.append(...section('Practice', r.practice));
    }
    return box;
}

function renderSession(s) {
    const labels = labelsOf(s);
    const review = el('div', {}, s.review ? renderReview(s.review) : null);
    const transcript = el('pre', { hidden: true, style: 'white-space:pre-wrap;font:inherit' }, toText(s.segments, labels));
    const btn = (text, onclick, className = '') => el('button', { onclick, className }, text);
    const reviewBtn = presetFor(s.copilot) ? btn(s.review ? 'Review again' : 'Review', async () => {
        reviewBtn.disabled = true;
        review.replaceChildren(el('p', { className: 'dim' }, 'Reviewing…'));
        try {
            s.review = await reviewSession(s, await runtimeSettings(loadSettings));
            await db.put('sessions', s);
            review.replaceChildren(renderReview(s.review));
        } catch (err) {
            review.replaceChildren(el('p', { className: 'err' }, err.message));
        }
        reviewBtn.disabled = false;
    }) : null;
    const summaryBox = el('div', {});
    const showSummary = () => summaryBox.replaceChildren(...(s.summary
        ? [el('h3', {}, 'Key points'), el('div', { style: 'white-space:pre-wrap' }, s.summary)] : []));
    showSummary();
    const summaryBtn = btn(s.summary ? 'Summarize again' : 'Summarize', async () => {
        summaryBtn.disabled = true;
        summaryBox.replaceChildren(el('p', { className: 'dim' }, 'Summarizing…'));
        try {
            s.summary = await summarize(s.segments, labels, await runtimeSettings(loadSettings));
            await db.put('sessions', s);
            showSummary();
        } catch (err) {
            showSummary();
            summaryBox.append(el('p', { className: 'err' }, err.message));
        }
        summaryBtn.disabled = false;
    });
    const mins = Math.max(1, Math.round((s.endedAt - s.startedAt) / 60000));
    return el('div', { className: 'card' }, el('h2', {}, s.title),
        el('p', { className: 'dim' }, `${new Date(s.startedAt).toLocaleString()} · ${mins} min · ${s.segments.length} lines`),
        el('div', { className: 'row' },
            btn('Transcript', () => { transcript.hidden = !transcript.hidden; }), summaryBtn, reviewBtn,
            btn('Export TXT', () => download(s, 'txt', `${s.summary ? `${s.summary}\n\n---\n\n` : ''}${toText(s.segments, labels)}`)),
            btn('SRT (both)', () => download(s, 'srt', toSrt(s.segments, 'both'))),
            btn('SRT (translation)', () => download(s, 'translated.srt', toSrt(s.segments, 'translation'))),
            btn('Delete', async () => {
                if (!confirm('Delete this session?')) return;
                await db.remove('sessions', s.id);
                render();
            }, 'danger')),
        summaryBox, review, transcript);
}

async function render() {
    const all = (await db.getAll('sessions')).reverse();
    $('list').replaceChildren(...(all.length ? all.map(renderSession) : [el('p', { className: 'dim' }, 'No sessions yet.')]));
}
render();
