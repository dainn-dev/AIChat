import { describe, expect, it, vi } from 'vitest';
import { handleContentRequest, isChatSender, serviceTools, type Settings } from '../core/content-api';

const setup = (consent = true, texts = ['xin chào']) => {
  const post = vi.fn(async (_path: string, _body: unknown) => ({ texts }));
  const tools = serviceTools(post);
  const settings = {
    get: async (): Promise<Settings> => ({ targetLang: 'vi', draftLang: 'en', autoTranslate: false, consent }),
    update: vi.fn(async () => undefined),
  };
  return { post, tools, settings };
};

it('sends nothing before consent', async () => {
  const { post, tools, settings } = setup(false);
  await expect(
    handleContentRequest(tools, settings, { type: 'ai.translate', text: 'a', lang: 'vi' }),
  ).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
  expect(post).not.toHaveBeenCalled();
});

it('translates through the service and returns its answer', async () => {
  const { post, tools, settings } = setup(true, ['xin chào']);
  expect(
    await handleContentRequest(tools, settings, { type: 'ai.translate', text: 'hello', lang: 'vi' }),
  ).toEqual({ texts: ['xin chào'] });
  expect(post).toHaveBeenCalledWith('/v1/ext/translate', { text: 'hello', lang: 'vi', auto: false });
});

it('sends only valid messages, capped, for reply suggestions', async () => {
  const { post, tools, settings } = setup(true, ['A', 'B', 'C']);
  const result = await handleContentRequest(tools, settings, {
    type: 'ai.reply', tone: 'Friendly',
    conversation: [
      { sender: 'them', content: 'hi' },
      { sender: 'system', content: 'x' },
      { sender: 'me', content: 'yo' },
    ],
  } as never);
  expect(result).toEqual({ texts: ['A', 'B', 'C'] });
  expect(post).toHaveBeenCalledWith('/v1/ext/reply', {
    conversation: [{ sender: 'them', content: 'hi' }, { sender: 'me', content: 'yo' }],
    tone: 'Friendly',
  });
});

it.each([
  [{ type: 'ai.translate', text: 'a'.repeat(8001), lang: 'vi' }, 'TEXT_TOO_LONG'],
  [{ type: 'ai.translate', text: 'a', lang: 'xx' }, 'BAD_REQUEST'],
  [{ type: 'ai.tone', text: 'a', tone: 'Evil' }, 'BAD_REQUEST'],
  [{ type: 'ai.draft', text: 'a', action: 'hack', lang: 'vi' }, 'BAD_REQUEST'],
  [{ type: 'ai.reply', tone: 'Friendly', conversation: [] }, 'BAD_REQUEST'],
])('rejects %j without calling the service', async (request, code) => {
  const { post, tools, settings } = setup();
  await expect(handleContentRequest(tools, settings, request as never)).rejects.toMatchObject({ code });
  expect(post).not.toHaveBeenCalled();
});

it('accepts only known draft languages', async () => {
  const { tools, settings } = setup();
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
  ['https://teams.microsoft.com/v2/', true],
  ['https://teams.live.com/v2/', true],
  ['https://app.slack.com/client/T1/C1', true],
  ['https://www.messenger.com/t/1', true],
  ['https://www.facebook.com/messages/t/1', true],
  ['https://chat.zalo.me/', true],
  ['https://web.telegram.org/a/', true],
  ['https://web.telegram.org/k/', true],
  ['https://discord.com/channels/1/2', true],
  ['https://mail.google.com/mail/u/0/', false],
  ['https://chat.google.com.evil.test/', false],
  ['https://www.facebook.com/', false], // messages, not the whole site
  ['https://discord.com/', false], // a channel must be selected
  ['https://app.slack.com/', false], // the workspace client only
  ['http://web.whatsapp.com/', false], // scheme downgrade
  ['https://web.whatsapp.com:8443/', false], // non-default port
  ['https://attacker.com/?u=https://web.whatsapp.com/', false],
])('isChatSender(%s) = %s', (url, expected) => {
  expect(isChatSender({ id: 'ext', url, tab: {} }, 'ext')).toBe(expected);
});

it('isChatSender rejects a matching URL without a sender id or tab', () => {
  const url = 'https://web.whatsapp.com/';
  expect(isChatSender({ id: 'other', url, tab: {} }, 'ext')).toBe(false);
  expect(isChatSender({ id: 'ext', url }, 'ext')).toBe(false);
});

it('auto-translate needs consent to turn on, not to turn off', async () => {
  const store = (consent: boolean) => {
    const s = { targetLang: 'vi', draftLang: 'en', autoTranslate: true, consent } as Settings;
    return { get: async () => s, update: vi.fn(async () => undefined) };
  };
  const tools = serviceTools(vi.fn());
  const no = store(false);
  await expect(handleContentRequest(tools, no, { type: 'settings.setAutoTranslate', on: true }))
    .rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
  await handleContentRequest(tools, no, { type: 'settings.setAutoTranslate', on: false });
  expect(no.update).toHaveBeenCalledWith({ autoTranslate: false });
  const yes = store(true);
  await handleContentRequest(tools, yes, { type: 'settings.setAutoTranslate', on: true });
  expect(yes.update).toHaveBeenCalledWith({ autoTranslate: true });
  await expect(handleContentRequest(tools, yes, { type: 'settings.setAutoTranslate', on: 'yes' as never }))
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

  it('sends auto-translate as auto without a plan gate', async () => {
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
