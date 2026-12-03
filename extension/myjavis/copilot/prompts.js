import { SILENCE_TOKEN } from './silence.js';

const tags = (preset) => preset.docs.map((d) => `[${d.label}]`).join(' and ');

function returnFormat(s) {
    const noFence = 'No markdown fences, no extra text — ONLY the JSON array.';
    if (s.suggestion_type === 'both') {
        return 'Return ONLY a JSON array with exactly 1 object with two string keys: "target" and "translation".\n'
            + `"target" is the answer in the language being spoken (${spoken(s)}).\n`
            + `"translation" is the same answer in language code ${reading(s)}.\n${noFence}`;
    }
    const lang = s.suggestion_type === 'target' ? `the language being spoken (${spoken(s)})` : `language code ${reading(s)}`;
    return `Return ONLY a JSON array with exactly 1 string, written in ${lang}.\n${noFence}`;
}

function spoken(s) {
    const code = s.translation_type === 'two_way' ? s.language_a : s.source_language;
    return code === 'auto' ? 'detect it from the dialogue' : `language code ${code}`;
}

function reading(s) {
    return s.translation_type === 'two_way' ? s.language_b : s.target_language;
}

/** @param {{ recent: string, context: string, question: string, draft?: string }} x */
export function suggestPrompt(preset, s, x) {
    const meeting = preset.id === 'meeting';
    const focus = [
        x.question && `Latest dialogue line:\n${x.question}`,
        x.draft && `My draft or notes:\n${x.draft}`,
    ].filter(Boolean).join('\n\n') || 'General help with my next contribution.';
    const role = meeting
        ? 'You are me, a participant in a live meeting. Suggest what I could say next, in first person: '
            + 'answer a question or request directed at me, or ask one useful clarifying question.\n'
            + `Use the ${tags(preset)} excerpts below when relevant. Never invent facts, numbers or commitments `
            + 'that are not in the excerpts or the dialogue.\nKeep it concise, spoken tone, under ~60 words.'
        : 'You are the candidate in a job interview. Speak in first person as if answering the interviewer directly.\n'
            + `Use the [SUMMARY], [STORY], ${tags(preset)} excerpts below. If a [STORY] fits the question, answer with its `
            + 'Situation→Action→Result. Never claim experience that is not in the excerpts. [JD] describes the job, not your experience.\n'
            + 'Be concrete (real examples from the excerpts), not generic theory.\nKeep it concise, spoken tone, under ~80 words.';
    return `${role}\n\n${returnFormat(s)}\n\nRecent dialogue:\n${x.recent}\n\nExcerpts:\n${x.context}\n\nRespond to:\n${focus}\n`;
}

/** Streamed hints while the other side is still speaking. */
export function earlyPrompt(preset, s, x) {
    const meeting = preset.id === 'meeting';
    const lang = s.suggestion_type === 'target' ? spoken(s) : `language code ${reading(s)}`;
    const rules = meeting
        ? [`If the remark is a question or request directed at me, give 2-3 short talking points, each under 20 words, in ${lang}.`,
            `Ground points in the ${tags(preset)} excerpts when relevant; never invent facts or commitments.`,
            `If nothing in it is directed at me or needs my input, reply with exactly ${SILENCE_TOKEN}.`]
        : [`Give 2-3 short talking points, each under 20 words, in ${lang}.`,
            `Ground points in the [SUMMARY]/[STORY]/${preset.docs.map((d) => `[${d.label}]`).join('/')} excerpts when relevant; never invent experience that is not there.`,
            'If the question is too vague to answer, give one line on what to listen for or clarify.'];
    rules.push('Plain text only — one point per line starting with "- ". No JSON, no preamble.');
    const intro = meeting ? 'You are assisting me during a live meeting. The latest remark'
        : 'You are coaching a candidate during a live interview. The interviewer\'s question';
    return `${intro} may be INCOMPLETE — it is still being transcribed. Answer based only on what is clear so far.\nRules:\n`
        + `${rules.map((r) => `- ${r}`).join('\n')}\n\nExcerpts (may be empty):\n${x.context}\n\n`
        + `Recent dialogue (may be empty):\n${x.recent}\n\nSaid so far (may be incomplete):\n${x.question}\n`;
}

export function reviewPrompt(preset, { dialogue, hasMic, language }) {
    const { tab, mic } = preset.labels;
    const lang = `Write in language code ${language}.`;
    if (preset.review === 'minutes') {
        return `You are writing minutes for a finished meeting transcript. Lines are labelled ${tab}/${mic}; "Screen" lines describe what was shown on screen.`
            + `${hasMic ? '' : ' My microphone was not captured, so only assign action items to me when others said so.'} ${lang}\n`
            + 'Return ONLY a JSON object:\n{"overall":"<3–5 sentence summary>","decisions":["<decision made>"],'
            + '"action_items":[{"task":"<what>","owner":"<who, or empty>","due":"<when, or empty>"}],'
            + '"open_questions":["<unresolved question>"]}\n'
            + `Only include items actually discussed; use empty arrays when there are none. No markdown fences.\n\nTranscript:\n${dialogue}`;
    }
    return `You are an interview coach reviewing a finished interview transcript. Lines are labelled ${tab}/${mic}; "Screen" lines describe what was shown on screen.`
        + `${hasMic ? '' : ' No candidate audio was captured: set every "score" to null and make "feedback" describe how to approach the question.'} ${lang}\n`
        + 'Return ONLY a JSON object:\n{"overall":"<3–5 sentences>","questions":[{"question":"<condensed>",'
        + '"answer_summary":"<≤40 words>","score":<1–5 integer>,"feedback":"<≤60 words>","stronger_answer":"<first person, ≤90 words>"}],'
        + '"practice":["<question to rehearse>"]}\n'
        + `Only include questions actually asked. No markdown fences.\n\nTranscript:\n${dialogue}`;
}
