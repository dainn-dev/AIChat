import type { SiteAdapter } from '../adapters/types';
import { IDLE_MS, shouldTranslate, type LastTranslation } from '../core/auto-translate';
import { LANGS, type Settings } from '../core/content-api';
import { replaceText } from '../core/inserter';
import { readText } from '../core/text';
import { askAi, getSettings, messageOf } from './client';

/** What the user sees above the input. `lang` is the language's own name. */
export type AutoState =
  | { state: 'idle' }
  | { state: 'waiting'; lang: string; run: number }
  | { state: 'busy'; lang: string }
  | { state: 'done'; lang: string }
  | { state: 'error'; message: string };

const SETTINGS_TTL_MS = 2000;
const DONE_MS = 2500;

/**
 * Translates the chat input into the popup's "Translate input into" language
 * once the user stops typing. Off unless enabled there. Returns a stop function.
 */
export function startAutoTranslate(adapter: SiteAdapter, onState: (s: AutoState) => void): () => void {
  if (adapter.manualOnly) return () => undefined;
  const last = new WeakMap<HTMLElement, LastTranslation>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hide: ReturnType<typeof setTimeout> | undefined;
  // Bumped by trusted input: a result for older text is dropped.
  let run = 0;
  let cfg: { at: number; value: Promise<Settings | null> } | undefined;

  const settings = () => {
    if (!cfg || Date.now() - cfg.at > SETTINGS_TTL_MS) {
      cfg = { at: Date.now(), value: getSettings().catch(() => null) };
    }
    return cfg.value;
  };
  const show = (s: AutoState) => {
    clearTimeout(hide);
    onState(s);
    if (s.state === 'done') hide = setTimeout(() => onState({ state: 'idle' }), DONE_MS);
  };
  const enabled = (s: Settings | null): s is Settings => Boolean(s?.autoTranslate && s.consent);

  async function translate(composer: HTMLElement, id: number) {
    const text = readText(composer);
    const s = await settings();
    if (id !== run) return;
    if (!enabled(s) || !shouldTranslate(text, last.get(composer))) return show({ state: 'idle' });
    const lang = LANGS[s.draftLang];
    const chat = adapter.chatKey();
    show({ state: 'busy', lang });
    try {
      const { texts } = await askAi({ type: 'ai.draft', text, action: 'translate', lang: s.draftLang, auto: true });
      const output = texts[0];
      // The user typed on, or switched chats: their newer text wins.
      if (id !== run || adapter.chatKey() !== chat || !output || readText(composer) !== text) return;
      // Before inserting: the insert's own input events must find it.
      last.set(composer, { source: text, output });
      const result = await replaceText(composer, output, () => adapter.chatKey() === chat);
      if (result === 'ok') show({ state: 'done', lang });
      else if (result === 'changed') show({ state: 'idle' });
      else show({ state: 'error', message: `Could not insert the translation (code: ${result}).` });
    } catch (err) {
      if (id === run) show({ state: 'error', message: messageOf(err) });
    }
  }

  const onInput = (e: Event) => {
    // Page scripts must not be able to schedule a paid translation via dispatchEvent.
    if (!e.isTrusted || (e as InputEvent).isComposing) return;
    const composer = adapter.composers().find((c) => c.contains(e.target as Node));
    if (!composer) return;
    const id = ++run;
    clearTimeout(timer);
    timer = setTimeout(() => void translate(composer, id), IDLE_MS);
    void settings().then((s) => {
      if (id !== run) return;
      const text = readText(composer);
      if (enabled(s) && shouldTranslate(text, last.get(composer))) {
        show({ state: 'waiting', lang: LANGS[s.draftLang], run: id });
      } else show({ state: 'idle' });
    });
  };
  document.addEventListener('input', onInput, true);
  // IMEs (Vietnamese ibus/Unikey…) mark every keystroke as composing.
  document.addEventListener('compositionend', onInput, true);
  return () => {
    clearTimeout(timer);
    clearTimeout(hide);
    run++;
    document.removeEventListener('input', onInput, true);
    document.removeEventListener('compositionend', onInput, true);
  };
}
