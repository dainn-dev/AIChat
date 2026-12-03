import { parseTermPairs } from '../lib/settings.js';
import { complete } from './client.js';

export function translationPrompt(text, s) {
    const direction = s.translation_type === 'two_way'
        ? `The text is in ${s.language_a} or ${s.language_b}. Translate it into the other language.`
        : `Translate the text${s.source_language === 'auto' ? '' : ` from ${s.source_language}`} into ${s.target_language}.`;
    const pairs = parseTermPairs(s.translation_terms);
    const terms = pairs.length
        ? `\nAlways translate these terms exactly as given:\n${pairs.map((p) => `${p.source} = ${p.target}`).join('\n')}\n` : '';
    return `You translate live speech-to-text subtitles. ${direction} `
        + 'The text may be a fragment of a longer sentence or contain recognition errors; '
        + `translate naturally and keep it concise.${terms}\n`
        + `Reply with ONLY the translation — no quotes, notes or explanations.\n\nText:\n${text}`;
}

export function cleanTranslation(raw) {
    const t = raw.trim();
    return /^".*"$/s.test(t) && t.length > 1 ? t.slice(1, -1).trim() : t;
}

export async function translate(text, s) {
    return cleanTranslation(await complete(s, translationPrompt(text, s), { temperature: 0.2 }));
}
