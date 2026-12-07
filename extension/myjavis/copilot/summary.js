// Key-point summary of a transcript. Works in every mode, including copilot off.

import { api, languages } from '../lib/backend.js';

/** The service takes at most this much dialogue (the latest is kept). */
const SERVICE_CHARS = 120_000;

const PART_CHARS = 16_000;

/** Labelled dialogue split on line boundaries into parts of at most `max` chars. */
export function splitDialogue(segments, labels, max = PART_CHARS) {
    const parts = [];
    let cur = '';
    for (const s of segments) {
        const text = s.original.trim();
        if (!text) continue;
        const line = `${labels[s.source]}: ${text}`;
        if (cur && cur.length + line.length + 1 > max) {
            parts.push(cur);
            cur = '';
        }
        cur = cur ? `${cur}\n${line}` : line;
    }
    if (cur) parts.push(cur);
    return parts;
}

/** The service summarizes long dialogue part by part, then merges the parts. */
export async function summarize(segments, labels, settings) {
    const parts = splitDialogue(segments, labels);
    if (!parts.length) throw new Error('Nothing to summarize yet.');
    const language = languages(settings).reading;
    // Only the latest lines that fit the service limit are sent.
    const lines = parts.join('\n').split('\n');
    let dialogue = '';
    for (let i = lines.length - 1; i >= 0 && dialogue.length + lines[i].length + 1 <= SERVICE_CHARS; i--) {
        dialogue = dialogue ? `${lines[i]}\n${dialogue}` : lines[i];
    }
    return (await api('/v1/live/summary', { dialogue, language })).text.trim();
}
