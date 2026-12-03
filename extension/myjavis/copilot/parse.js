// Tolerant parsing of LLM replies.

function slice(text, open, close) {
    const a = text.indexOf(open);
    const b = text.lastIndexOf(close);
    return a >= 0 && b > a ? text.slice(a, b + 1) : null;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => list(v).map(str).filter(Boolean);

/** @returns {{ target: string, translation: string }[]} */
export function parseSuggestions(raw, type) {
    let rows;
    try { rows = JSON.parse(slice(raw, '[', ']')); } catch { rows = null; }
    if (!Array.isArray(rows)) {
        rows = raw.split('\n').map((l) => l.replace(/^\s*(```\w*|[-•])\s*/, '').trim()).filter(Boolean).slice(0, 6);
    }
    return rows.map((r) => {
        if (r && typeof r === 'object') return { target: str(r.target), translation: str(r.translation) };
        return type === 'translation' ? { target: '', translation: str(r) } : { target: str(r), translation: '' };
    }).filter((r) => r.target || r.translation);
}

export function parseReview(raw, kind, hasMic) {
    const json = slice(raw, '{', '}');
    let v;
    try { v = JSON.parse(json); } catch { v = null; }
    if (!v) throw new Error('The review reply was not valid JSON — try again.');
    const base = { kind, overall: str(v.overall) };
    if (kind === 'minutes') {
        return {
            ...base,
            decisions: strings(v.decisions),
            action_items: list(v.action_items)
                .map((a) => ({ task: str(a?.task), owner: str(a?.owner), due: str(a?.due) })).filter((a) => a.task),
            open_questions: strings(v.open_questions),
        };
    }
    return {
        ...base,
        questions: list(v.questions).map((q) => ({
            question: str(q?.question), answer_summary: str(q?.answer_summary),
            score: hasMic && Number.isInteger(q?.score) && q.score >= 1 && q.score <= 5 ? q.score : null,
            feedback: str(q?.feedback), stronger_answer: str(q?.stronger_answer),
        })).filter((q) => q.question),
        practice: strings(v.practice).slice(0, 5),
    };
}
