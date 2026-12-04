import { expect, it } from 'vitest';
import { shouldTranslate } from '../core/auto-translate';
import { dispatchPopup } from '../core/messages';
import type { Settings } from '../core/content-api';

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
