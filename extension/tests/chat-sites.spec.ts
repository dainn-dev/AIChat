import { describe, expect, it } from 'vitest';
import { CHAT_MATCHES, chatSite } from '../core/chat-sites';

describe('chatSite', () => {
  it.each([
    ['https://chat.google.com/u/0/app', 'googleChat'],
    ['https://mail.google.com/chat/u/0/', 'googleChat'],
    ['https://web.whatsapp.com/', 'whatsApp'],
    ['https://teams.microsoft.com/v2/', 'teams'],
    ['https://teams.live.com/v2/', 'teams'],
    ['https://app.slack.com/client/T1/C1', 'slack'],
    ['https://www.messenger.com/t/1', 'messenger'],
    ['https://www.facebook.com/messages/t/1', 'messenger'],
    ['https://chat.zalo.me/', 'zalo'],
    ['https://web.telegram.org/a/', 'telegram'],
    ['https://web.telegram.org/k/', 'telegram'],
    ['https://discord.com/channels/1/2', 'discord'],
  ] as const)('%s -> %s', (url, site) => {
    expect(chatSite(url)).toBe(site);
  });

  it.each([
    'https://mail.google.com/mail/u/0/', // Gmail inbox, not the chat frame
    'https://chat.google.com.evil.test/', // lookalike host
    'https://www.facebook.com/', // the whole site, not Messenger
    'http://web.whatsapp.com/', // not https
    'https://web.whatsapp.com:8443/', // non-default port
    'https://attacker.com/?u=https://web.whatsapp.com/', // query-string spoof
    'https://user@web.whatsapp.com/', // userinfo
    'not a url',
  ])('%s -> undefined', (url) => {
    expect(chatSite(url)).toBeUndefined();
  });

  it('every CHAT_MATCHES pattern round-trips through chatSite on a plausible URL', () => {
    for (const pattern of CHAT_MATCHES) {
      const url = pattern.replace(/\*$/, '');
      expect(chatSite(url)).toBeDefined();
    }
  });
});
