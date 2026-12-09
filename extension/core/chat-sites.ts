// One registry drives both Chrome injection and the background sender check.
const CHAT_ROUTES = [
  ['googleChat', 'chat.google.com', '/'],
  ['googleChat', 'mail.google.com', '/chat/'],
  ['whatsApp', 'web.whatsapp.com', '/'],
  ['teams', 'teams.microsoft.com', '/'],
  ['teams', 'teams.live.com', '/'],
  ['slack', 'app.slack.com', '/client/'],
  ['messenger', 'www.messenger.com', '/'],
  ['messenger', 'www.facebook.com', '/messages/'],
  ['zalo', 'chat.zalo.me', '/'],
  ['telegram', 'web.telegram.org', '/a/'],
  ['telegram', 'web.telegram.org', '/k/'],
  ['discord', 'discord.com', '/channels/'],
] as const;

export type ChatSite = (typeof CHAT_ROUTES)[number][0];
export const CHAT_MATCHES = CHAT_ROUTES.map(([, host, path]) => `https://${host}${path}*`);

export function chatSite(href: string): ChatSite | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return undefined;
  return CHAT_ROUTES.find(([, host, path]) => url.hostname === host && url.pathname.startsWith(path))?.[0];
}
