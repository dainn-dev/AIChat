import { complete } from '../llm/client.js';
import { presetFor } from './presets.js';
import { reviewPrompt } from './prompts.js';
import { parseReview } from './parse.js';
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
    if (settings.mode !== 'own') {
        const res = await api('/v1/live/review', {
            preset: preset.id,
            dialogue: buildDialogue(session.segments, preset.labels),
            has_mic: hasMic,
            language: languages(settings).reading,
        });
        return res.review;
    }
    if (!settings.llm_url || !settings.llm_model) throw new Error('Configure the LLM in Settings first.');
    const raw = await complete(settings, reviewPrompt(preset, {
        dialogue: buildDialogue(session.segments, preset.labels),
        hasMic,
        language: settings.translation_type === 'two_way' ? settings.language_b : settings.target_language,
    }), { maxTokens: 4000 });
    return parseReview(raw, preset.review, hasMic);
}
