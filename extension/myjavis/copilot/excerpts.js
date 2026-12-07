// Chunking + lexical excerpt selection (on-device, no embeddings).

export const CHUNK_CHARS = 1200;
export const OVERLAP_CHARS = 150;

/** Word-boundary chunks; each starts with the tail of the previous one. */
export function chunkText(text, max = CHUNK_CHARS, overlap = OVERLAP_CHARS) {
    // Space-less scripts (CJK) form giant "words" — cut those to fit.
    const words = String(text).split(/\s+/).filter(Boolean)
        .flatMap((w) => (w.length > max ? w.match(new RegExp(`.{1,${max}}`, 'gsu')) : [w]));
    const out = [];
    let cur = '';
    for (const w of words) {
        if (cur && cur.length + 1 + w.length > max) {
            out.push(cur);
            let tail = overlap > 0 ? cur.slice(-overlap) : '';
            if (tail.length < cur.length) tail = tail.includes(' ') ? tail.slice(tail.indexOf(' ') + 1) : '';
            cur = tail && tail.length + 1 + w.length <= max ? `${tail} ${w}` : w;
        } else {
            cur = cur ? `${cur} ${w}` : w;
        }
    }
    if (cur) out.push(cur);
    return [...new Set(out)];
}

const CJK = /[぀-ヿ㐀-鿿]+/gu;
const STOP = new Set(('the and for you your are was were with that this have has had can could would will what when where '
    + 'how why who tell about from not but did does our they them there then than some any into me my').split(' '));

/** Words plus CJK bigrams. */
export function tokenize(text) {
    const t = String(text).normalize('NFC').toLowerCase();
    const out = new Set();
    for (const run of t.match(CJK) || []) {
        if (run.length === 1) out.add(run);
        for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
    }
    for (const w of t.replace(CJK, ' ').match(/[\p{L}\p{N}+#]+/gu) || []) {
        // Two-letter ASCII words are mostly noise; keep C#, Go-like and accented ones.
        if ((w.length >= 3 || /[^a-z]/.test(w)) && !STOP.has(w)) out.add(w);
    }
    return out;
}

function score(queryTokens, text) {
    const tokens = tokenize(text);
    let n = 0;
    for (const t of queryTokens) if (tokens.has(t)) n++;
    return n;
}

/**
 * Best excerpts for a query within a character budget.
 * @param {{ label: string, text: string }[]} items candidates
 * @param {string} summary always first when present
 * @returns {string} prompt-ready block, each excerpt tagged `[LABEL]`
 */
export function selectExcerpts(query, items, { summary = '', budget = 3000 } = {}) {
    const q = tokenize(query);
    const ranked = items.map((it) => ({ ...it, score: score(q, it.text) })).sort((a, b) => b.score - a.score);
    const out = summary.trim() ? [`[SUMMARY] ${summary.trim()}`] : [];
    const kept = [];
    let used = out.join('').length;
    for (const it of ranked) {
        if (it.score === 0 && out.length) break; // no padding with irrelevant text
        if (used + it.text.length > budget && out.length) continue;
        const lower = it.text.toLowerCase();
        if (kept.some((k) => k.includes(lower) || lower.includes(k))) continue;
        kept.push(lower);
        used += it.text.length;
        out.push(`[${it.label}] ${it.text}`);
    }
    return out.join('\n---\n');
}

/** Candidate excerpts for a preset from stored documents + profile settings. */
export function gatherItems(preset, documents, settings) {
    const items = [];
    for (const { type, label } of preset.docs) {
        const doc = documents.find((d) => d.docType === type);
        for (const text of doc?.chunks || []) items.push({ label, text });
    }
    if (preset.hasProfile) {
        for (const text of settings.profile_stories.split(/\n\s*\n/)) {
            if (text.trim()) items.push({ label: 'STORY', text: text.trim() });
        }
    }
    return items;
}
