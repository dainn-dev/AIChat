// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { SiteAdapter } from '../adapters/types';
import { IDLE_MS, shouldTranslate } from '../core/auto-translate';
import { dispatchPopup } from '../core/messages';
import type { Settings } from '../core/content-api';
import { startAutoTranslate } from '../ui/auto-translate';
import { askAi, getSettings } from '../ui/client';

vi.mock('../ui/client', () => ({
  askAi: vi.fn(),
  getSettings: vi.fn(),
  messageOf: vi.fn(),
}));

it.each(['input', 'compositionend'])('only trusted %s events schedule a translation', async (type) => {
  vi.useFakeTimers();
  vi.mocked(getSettings).mockResolvedValue({
    targetLang: 'vi', draftLang: 'en', autoTranslate: true, consent: true,
  });
  vi.mocked(askAi).mockResolvedValue({ texts: [] });

  const composer = document.createElement('div');
  composer.contentEditable = 'true';
  composer.textContent = 'xin chào';
  document.body.append(composer);
  const adapter: SiteAdapter = {
    composers: () => [composer],
    chatKey: () => 'chat',
    messageElements: () => [],
    textOf: () => '',
    senderOf: () => null,
    mount: () => {},
  };
  const stop = startAutoTranslate(adapter, vi.fn());
  const makeEvent = () => type === 'input'
    ? new InputEvent('input', { bubbles: true })
    : new CompositionEvent('compositionend', { bubbles: true });

  try {
    composer.dispatchEvent(makeEvent());
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(askAi).not.toHaveBeenCalled();
    expect(getSettings).not.toHaveBeenCalled();

    // Happy DOM cannot generate native input; emulate the browser's trusted flag.
    const trusted = makeEvent();
    Object.defineProperty(trusted, 'isTrusted', { value: true });
    composer.dispatchEvent(trusted);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(askAi).toHaveBeenCalledExactlyOnceWith({
      type: 'ai.draft', text: 'xin chào', action: 'translate', lang: 'en', auto: true,
    });
  } finally {
    stop();
    composer.remove();
    vi.clearAllMocks();
    vi.useRealTimers();
  }
});

it('does not read settings or request translations on manual-only sites', async () => {
  vi.useFakeTimers();
  const composer = document.createElement('div');
  composer.textContent = 'xin chào';
  document.body.append(composer);
  const stop = startAutoTranslate({
    manualOnly: true,
    composers: () => [composer],
    chatKey: () => 'chat',
    messageElements: () => [],
    textOf: () => '',
    senderOf: () => null,
    mount: () => {},
  }, vi.fn());
  try {
    const event = new InputEvent('input', { bubbles: true });
    Object.defineProperty(event, 'isTrusted', { value: true });
    composer.dispatchEvent(event);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(getSettings).not.toHaveBeenCalled();
    expect(askAi).not.toHaveBeenCalled();
  } finally {
    stop();
    composer.remove();
    vi.clearAllMocks();
    vi.useRealTimers();
  }
});

it.each([
  ['xin chào', undefined, true],
  ['  ', undefined, false],
  ['😀 123 !!', undefined, false],
  ['hello', { source: 'xin chào', output: 'hello' }, false], // our own insert
  ['xin chào', { source: 'xin chào', output: 'hello' }, false], // Ctrl+Z
  ['hello\n', { source: 'xin chào', output: 'hello' }, false],
  ['hello friend', { source: 'xin chào', output: 'hello' }, true],
])('shouldTranslate(%j, %j) = %s', (text, last, expected) => {
  expect(shouldTranslate(text, last)).toBe(expected);
});

it('the popup turns auto-translate on (with consent) and off', async () => {
  let s: Settings = { targetLang: 'vi', draftLang: 'en', autoTranslate: false, consent: false };
  const store = { get: async () => s, update: async (p: Partial<Settings>) => void (s = { ...s, ...p }) };
  const llm = {
    status: async () => ({
      signedIn: true,
      email: 'a@b.c',
      tier: 'free' as const,
      wallet: { currency: 'VND' as const, balance_vnd: 10_000 },
    }),
    signIn: async () => undefined,
    signOut: async () => undefined,
  };
  await dispatchPopup(llm, store, { type: 'settings.setInputLang', lang: 'ja' });
  expect(s).toMatchObject({ draftLang: 'ja', autoTranslate: true, consent: true });
  await dispatchPopup(llm, store, { type: 'settings.setInputLang', lang: 'off' });
  expect(s).toMatchObject({ draftLang: 'ja', autoTranslate: false });
  await expect(dispatchPopup(llm, store, { type: 'settings.setInputLang', lang: 'xx' as never })).rejects.toThrow();
});
