import { presetFor } from './presets.js';
import { api, languages } from '../lib/backend.js';

const MAX_DIALOGUE_CHARS = 16_000;

/** Labelled dialogue, keeping the most recent lines within the limit. */
export function buildDialogue(segments, labels, max = MAX_DIALOGUE_CHARS) {
    const lines = [];
    let used = 0;
    for (const s of [...segments].reverse()) {
        const line = `${labels[s.source]}: ${s.original.trim()}`;
        if (used + line.length > max && lines.length) break;
        used += line.length + 1;
        lines.unshift(line);
    }
    return lines.join('\n');
}

export async function reviewSession(session, settings) {
    const preset = presetFor(session.copilot);
    const hasMic = session.segments.some((s) => s.source === 'mic');
    const res = await api('/v1/live/review', {
        preset: preset.id,
        dialogue: buildDialogue(session.segments, preset.labels),
        has_mic: hasMic,
        language: languages(settings).reading,
    });
    return res.review;
}
