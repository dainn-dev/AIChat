import { browser } from 'wxt/browser';
import type { AiResult, ContentRequest, Lang, Settings } from '../core/content-api';
import type { Reply } from '../core/messages';

const ERRORS: Record<string, string> = {
  TEXT_TOO_LONG: 'The text is too long.',
  RELOADED: 'The extension was updated. Reload the page.',
};

/** The background already formats service and wallet errors for display. */
const FROM_BACKGROUND = new Set([
  'NOT_SIGNED_IN', 'UNAUTHORIZED', 'INSUFFICIENT_BALANCE',
  'UPGRADE_REQUIRED', 'QUOTA_EXCEEDED', 'SPEND_CAP_EXCEEDED',
  'AI_BAD_OUTPUT', 'UPSTREAM_ERROR', 'NETWORK_ERROR', 'CONSENT_REQUIRED',
]);

export class AskError extends Error {
  constructor(
    readonly code: string,
    detail = '',
  ) {
    super(
      ERRORS[code] ??
        (FROM_BACKGROUND.has(code) && detail ? detail : 'Something went wrong. Please try again.'),
    );
  }
}
export const messageOf = (err: unknown) =>
  err instanceof AskError ? err.message : 'Something went wrong. Please try again.';

async function send<T>(request: ContentRequest): Promise<T> {
  let reply: Reply<T> | undefined;
  try {
    reply = (await browser.runtime.sendMessage(request)) as Reply<T> | undefined;
  } catch {
    throw new AskError('RELOADED');
  }
  if (!reply) throw new AskError('NO_REPLY');
  if (!reply.ok) throw new AskError(reply.code, reply.message);
  return reply.data;
}

export const getSettings = () => send<Settings>({ type: 'settings.get' });
export const acceptConsent = () => send<void>({ type: 'consent.accept' });
export const setDraftLang = (lang: Lang) =>
  send<void>({ type: 'settings.setDraftLang', lang });
export const setAutoTranslate = (on: boolean) =>
  send<void>({ type: 'settings.setAutoTranslate', on });
export const askAi = (request: ContentRequest) => send<AiResult>(request);

/** In memory only. Holds promises, so double clicks share one paid call. */
const CACHE_MAX = 200;
const cache = new Map<string, Promise<string>>();

export function translate(text: string, lang: Lang): Promise<string> {
  const key = `${lang}\n${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = askAi({ type: 'ai.translate', text, lang }).then(
    (r) => r.texts[0] ?? '',
  );
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return pending;
}
