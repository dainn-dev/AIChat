import { describe, expect, it, vi } from 'vitest';
import { handleContentRequest, isChatSender, localTools, serviceTools, type Settings } from '../core/content-api';

const setup = (consent = true, reply = 'xin chào') => {
  const complete = vi.fn(async (_prompt: string, _maxTokens: number) => reply);
  const tools = localTools(complete);
  const settings = {
    get: async (): Promise<Settings> => ({ targetLang: 'vi', draftLang: 'en', autoTranslate: false, consent }),
    update: vi.fn(async () => undefined),
  };
  return { complete, tools, settings };
};

it('sends nothing before consent', async () => {
  const { complete, tools, settings } = setup(false);
  await expect(
    handleContentRequest(tools, settings, { type: 'ai.translate', text: 'a', lang: 'vi' }),
  ).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
  expect(complete).not.toHaveBeenCalled();
});

it('translates into the requested language and strips quotes', async () => {
  const { complete, tools, settings } = setup(true, '"xin chào"');
  expect(
    await handleContentRequest(tools, settings, { type: 'ai.translate', text: 'hello', lang: 'vi' }),
  ).toEqual({ texts: ['xin chào'] });
  expect(complete.mock.calls[0]![0]).toMatch(/into Vietnamese/);
});

it('builds the reply prompt only from valid messages and parses the list', async () => {
  const { complete, tools, settings } = setup(true, 'Sure:\n```json\n["A", "B", "C", "D"]\n```');
  const result = await handleContentRequest(tools, settings, {
    type: 'ai.reply', tone: 'Friendly',
    conversation: [
      { sender: 'them', content: 'hi' },
      { sender: 'system', content: 'x' },
      { sender: 'me', content: 'yo' },
    ],
  } as never);
  expect(result).toEqual({ texts: ['A', 'B', 'C'] });
  const prompt = complete.mock.calls[0]![0] as string;
  expect(prompt).toContain('Them: hi\nMe: yo');
  expect(prompt).not.toContain('system');
});

it('falls back to a plain list of replies', async () => {
  const { complete, tools, settings } = setup(true, '1. Ok\n2. "Later"\n- Fine');
  expect(
    await handleContentRequest(tools, settings, {
      type: 'ai.reply', tone: 'Casual', conversation: [{ sender: 'them', content: 'hi' }],
    }),
  ).toEqual({ texts: ['Ok', 'Later', 'Fine'] });
});

it.each([
  [{ type: 'ai.translate', text: 'a'.repeat(8001), lang: 'vi' }, 'TEXT_TOO_LONG'],
  [{ type: 'ai.translate', text: 'a', lang: 'xx' }, 'BAD_REQUEST'],
  [{ type: 'ai.tone', text: 'a', tone: 'Evil' }, 'BAD_REQUEST'],
  [{ type: 'ai.draft', text: 'a', action: 'hack', lang: 'vi' }, 'BAD_REQUEST'],
  [{ type: 'ai.reply', tone: 'Friendly', conversation: [] }, 'BAD_REQUEST'],
])('rejects %j without calling the LLM', async (request, code) => {
  const { complete, tools, settings } = setup();
  await expect(handleContentRequest(tools, settings, request as never)).rejects.toMatchObject({ code });
  expect(complete).not.toHaveBeenCalled();
});

it('accepts only known draft languages', async () => {
  const { complete, tools, settings } = setup();
  await handleContentRequest(tools, settings, { type: 'settings.setDraftLang', lang: 'ja' });
  expect(settings.update).toHaveBeenCalledWith({ draftLang: 'ja' });
  await expect(
    handleContentRequest(tools, settings, { type: 'settings.setDraftLang', lang: 'xx' as never }),
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

it.each([
  ['https://chat.google.com/u/0/app', true],
  ['https://mail.google.com/chat/u/0/', true],
  ['https://web.whatsapp.com/', true],
  ['https://mail.google.com/mail/u/0/', false],
  ['https://chat.google.com.evil.test/', false],
])('isChatSender(%s) = %s', (url, expected) => {
  expect(isChatSender({ id: 'ext', url, tab: {} }, 'ext')).toBe(expected);
});

it('auto-translate needs consent to turn on, not to turn off', async () => {
  const store = (consent: boolean) => {
    const s = { targetLang: 'vi', draftLang: 'en', autoTranslate: true, consent } as Settings;
    return { get: async () => s, update: vi.fn(async () => undefined) };
  };
  const complete = localTools(vi.fn());
  const no = store(false);
  await expect(handleContentRequest(complete, no, { type: 'settings.setAutoTranslate', on: true }))
    .rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
  await handleContentRequest(complete, no, { type: 'settings.setAutoTranslate', on: false });
  expect(no.update).toHaveBeenCalledWith({ autoTranslate: false });
  const yes = store(true);
  await handleContentRequest(complete, yes, { type: 'settings.setAutoTranslate', on: true });
  expect(yes.update).toHaveBeenCalledWith({ autoTranslate: true });
  await expect(handleContentRequest(complete, yes, { type: 'settings.setAutoTranslate', on: 'yes' as never }))
    .rejects.toMatchObject({ code: 'BAD_REQUEST' });
});

describe('serviceTools', () => {
  const post = () => vi.fn(async (_path: string, _body: unknown) => ({ texts: ['ok'] }));

  it('sends each tool to its /v1/ext endpoint, with no prompt built here', async () => {
    const p = post();
    const tools = serviceTools(p);
    await tools.translate('hi', 'vi');
    await tools.tone('hi', 'Formal');
    await tools.draft('hi', 'shorten', 'en', false);
    await tools.reply([{ sender: 'them', content: 'hi' }], 'Casual');
    expect(p.mock.calls).toEqual([
      ['/v1/ext/translate', { text: 'hi', lang: 'vi', auto: false }],
      ['/v1/ext/tone', { text: 'hi', tone: 'Formal' }],
      ['/v1/ext/draft', { text: 'hi', action: 'shorten', lang: 'en' }],
      ['/v1/ext/reply', { conversation: [{ sender: 'them', content: 'hi' }], tone: 'Casual' }],
    ]);
  });

  it('sends auto-translate as auto, where the plan check lives', async () => {
    const p = post();
    const { tools, settings } = setup();
    await handleContentRequest(serviceTools(p), settings, {
      type: 'ai.draft', text: 'xin chào', action: 'translate', lang: 'en', auto: true,
    });
    expect(p).toHaveBeenCalledWith('/v1/ext/translate', { text: 'xin chào', lang: 'en', auto: true });
    void tools;
  });

  it('still checks consent before anything is sent', async () => {
    const p = post();
    const { settings } = setup(false);
    await expect(
      handleContentRequest(serviceTools(p), settings, { type: 'ai.translate', text: 'a', lang: 'vi' }),
    ).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(p).not.toHaveBeenCalled();
  });
});
