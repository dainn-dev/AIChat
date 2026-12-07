/** Languages the chat tools accept. Prompts are built server-side (backend ext-prompts.ts). */
export const LANG_NAMES = {
  vi: 'Vietnamese', en: 'English', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
  fr: 'French', de: 'German', es: 'Spanish', pt: 'Portuguese', ru: 'Russian',
  th: 'Thai', id: 'Indonesian',
} as const;
export type Lang = keyof typeof LANG_NAMES;

export const TONES = [
  'Friendly', 'Casual', 'Professional', 'Formal', 'Funny', 'Flirty', 'Mature',
] as const;
export type Tone = (typeof TONES)[number];
export type DraftAction = 'improve' | 'shorten' | 'expand' | 'proofread' | 'translate';
