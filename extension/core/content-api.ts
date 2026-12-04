import type { ChatMessage } from '../adapters/types';
import { AppError } from './errors';
import {
  draftPrompt, extractResult, LANG_NAMES, parseReplies, replyPrompt, tonePrompt, translatePrompt,
  type DraftAction, type Lang, type Tone,
} from './prompts';

export { TONES, type DraftAction, type Lang, type Tone } from './prompts';

/** Your own LLM: no backend limit, but keep requests reasonable. */
export const TEXT_MAX = 8000;

export const LANGS: Record<Lang, string> = {
  vi: 'Tiếng Việt', en: 'English', ja: '日本語', ko: '한국어', zh: '中文',
  fr: 'Français', de: 'Deutsch', es: 'Español', pt: 'Português', ru: 'Русский',
  th: 'ไทย', id: 'Bahasa Indonesia',
};
export const isLang = (v: unknown): v is Lang =>
  typeof v === 'string' && Object.hasOwn(LANG_NAMES, v);

export interface Settings {
  /** Messages you read are translated into this. */
  targetLang: Lang;
  /** Drafts you write are translated into this. */
  draftLang: Lang;
  /** Translate the chat input into `draftLang` once you stop typing. */
  autoTranslate: boolean;
  /** The user agreed that text is sent to their LLM (on click, or as auto-translate). */
  consent: boolean;
}

/** Content script → background. */
export type ContentRequest =
  | { type: 'settings.get' }
  | { type: 'consent.accept' }
  | { type: 'settings.setDraftLang'; lang: Lang }
  | { type: 'settings.setAutoTranslate'; on: boolean }
  | { type: 'ai.translate'; text: string; lang: Lang }
  | { type: 'ai.reply'; conversation: ChatMessage[]; tone: Tone }
  | { type: 'ai.tone'; text: string; tone: Tone }
  | { type: 'ai.draft'; text: string; action: DraftAction; lang: Lang };

export interface AiResult { texts: string[] }

/** Sends one prompt to the LLM configured in Settings; returns its text. */
export type Complete = (prompt: string, maxTokens: number) => Promise<string>;

export interface SettingsStore {
  get(): Promise<Settings>;
  update(patch: Partial<Settings>): Promise<void>;
}

const CHAT_PAGES = [
  /^https:\/\/web\.whatsapp\.com\//,
  /^https:\/\/chat\.google\.com\//,
  /^https:\/\/mail\.google\.com\/chat\//,
];

export function isChatSender(
  sender: { id?: string; url?: string; tab?: unknown },
  extensionId: string,
): boolean {
  return (
    sender.id === extensionId &&
    sender.tab !== undefined &&
    CHAT_PAGES.some((page) => page.test(sender.url ?? ''))
  );
}

const TONE_SET = new Set<string>(['Friendly', 'Casual', 'Professional', 'Formal', 'Funny', 'Flirty', 'Mature']);
const ACTIONS = new Set<string>(['improve', 'shorten', 'expand', 'proofread', 'translate']);
const MESSAGE_MAX = 4000;
const CONTEXT_MAX = 20;

// Room for models that think before answering, so the result is not cut off.
const tokensFor = (text: string) => Math.min(4000, 800 + Math.ceil(text.length * 2));
const REASONING_ONLY = 'The model sent its reasoning instead of a result. Try again, or choose a model without reasoning in Settings.';

/** Every field is re-checked: requests come from scripts inside chat pages. */
export async function handleContentRequest(
  complete: Complete,
  settings: SettingsStore,
  request: ContentRequest,
): Promise<Settings | AiResult | void> {
  if (request.type === 'settings.get') return settings.get();
  if (request.type === 'consent.accept') return settings.update({ consent: true });
  if (request.type === 'settings.setDraftLang') {
    if (!isLang(request.lang)) throw new AppError('BAD_REQUEST', 'Unknown language.');
    return settings.update({ draftLang: request.lang });
  }
  if (request.type === 'settings.setAutoTranslate') {
    if (typeof request.on !== 'boolean') throw new AppError('BAD_REQUEST', 'Bad value.');
    // Turning it on sends typed text later, without a click: needs consent.
    if (request.on && !(await settings.get()).consent) throw new AppError('CONSENT_REQUIRED', 'Consent required.');
    return settings.update({ autoTranslate: request.on });
  }
  if (!(await settings.get()).consent) {
    throw new AppError('CONSENT_REQUIRED', 'Consent required.');
  }
  if ('text' in request && (typeof request.text !== 'string' || !request.text.trim())) {
    throw new AppError('BAD_REQUEST', 'Empty text.');
  }
  if ('text' in request && request.text.length > TEXT_MAX) {
    throw new AppError('TEXT_TOO_LONG', 'Text too long.');
  }
  if ('lang' in request && !isLang(request.lang)) throw new AppError('BAD_REQUEST', 'Unknown language.');
  if ('tone' in request && !TONE_SET.has(request.tone)) throw new AppError('BAD_REQUEST', 'Unknown tone.');

  const one = async (prompt: string, text: string): Promise<AiResult> => {
    const out = extractResult(await complete(prompt, tokensFor(text)));
    if (out === null) throw new AppError('LLM_ERROR', REASONING_ONLY);
    return { texts: [out || text] };
  };
  switch (request.type) {
    case 'ai.translate':
      return one(translatePrompt(request.text, request.lang), request.text);
    case 'ai.tone':
      return one(tonePrompt(request.text, request.tone), request.text);
    case 'ai.draft':
      if (!ACTIONS.has(request.action)) throw new AppError('BAD_REQUEST', 'Unknown action.');
      return one(draftPrompt(request.text, request.action, request.lang), request.text);
    case 'ai.reply': {
      const conversation = (Array.isArray(request.conversation) ? request.conversation : [])
        .filter((m) => (m?.sender === 'me' || m?.sender === 'them') && typeof m.content === 'string' && m.content)
        .slice(-CONTEXT_MAX)
        .map(({ sender, content }) => ({ sender, content: content.slice(0, MESSAGE_MAX) }));
      if (!conversation.length) throw new AppError('BAD_REQUEST', 'No messages.');
      const texts = parseReplies(await complete(replyPrompt(conversation, request.tone), 1200));
      if (!texts.length) throw new AppError('LLM_ERROR', REASONING_ONLY);
      return { texts };
    }
    default:
      throw new AppError('BAD_REQUEST', 'Unknown request.');
  }
}
