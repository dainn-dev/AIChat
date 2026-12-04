// Key-point summary of a transcript. Works in every mode, including copilot off.

import { complete } from '../llm/client.js';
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

const RULES = 'Plain text only, no markdown headings or bold. Start with one sentence on what it is about, '
    + 'then 3–10 key points, one per line starting with "- ", most important first. '
    + 'Lines labelled "Screen" describe slides or diagrams that were shown; include their points. '
    + 'Keep concrete names, numbers, dates and decisions. Only include what was actually said. '
    + 'The text comes from speech recognition, so read past small errors.';

export function summaryPrompt(dialogue, language) {
    return `Summarize the key points of this transcript in language code ${language}. ${RULES}\n\nTranscript:\n${dialogue}`;
}

export function mergePrompt(summaries, language) {
    return 'These are summaries of consecutive parts of one recording. Merge them into a single summary '
        + `in language code ${language}, removing repetition. ${RULES}\n\n`
        + summaries.map((s, i) => `Part ${i + 1}:\n${s}`).join('\n\n');
}

/** Long transcripts are summarized part by part, then merged. */
export async function summarize(segments, labels, settings) {
    const parts = splitDialogue(segments, labels);
    if (!parts.length) throw new Error('Nothing to summarize yet.');
    const language = languages(settings).reading;
    if (settings.mode !== 'own') {
        // The service splits and merges long dialogue itself.
        const lines = parts.join('\n').split('\n');
        let dialogue = '';
        for (let i = lines.length - 1; i >= 0 && dialogue.length + lines[i].length + 1 <= SERVICE_CHARS; i--) {
            dialogue = dialogue ? `${lines[i]}\n${dialogue}` : lines[i];
        }
        return (await api('/v1/live/summary', { dialogue, language })).text.trim();
    }
    if (!settings.llm_url || !settings.llm_model) throw new Error('Configure the LLM in Settings first.');
    const ask = (prompt) => complete(settings, prompt, { maxTokens: 1500, temperature: 0.2 });
    const summaries = [];
    for (const part of parts) summaries.push((await ask(summaryPrompt(part, language))).trim());
    return summaries.length === 1 ? summaries[0] : (await ask(mergePrompt(summaries, language))).trim();
}
