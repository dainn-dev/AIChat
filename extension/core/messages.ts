import { isLang, type Lang, type Settings, type SettingsStore } from './content-api';
import { AppError } from './errors';

/** What the popup shows about the Chippi account. */
export interface AccountStatus {
  signedIn: boolean;
  email: string | null;
  tier: 'free' | 'plus' | 'pro' | 'max' | null;
  /** Max plan with "Use my own keys" on: calls skip the service. */
  ownKeys: boolean;
  /** Today's assists (translate, rewrite, reply); null when unknown. */
  usage: { used: number; limit: number | null } | null;
}

export interface AccountActions {
  status(): Promise<AccountStatus>;
  /** Opens the portal page that hands the extension a sign-in. */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
}

/** Popup → background requests. Content scripts may not send these. */
export type PopupRequest =
  | { type: 'account.status' }
  | { type: 'account.signIn' }
  | { type: 'account.signOut' }
  | { type: 'settings.get' }
  | { type: 'settings.setLang'; lang: Lang }
  | { type: 'settings.setInputLang'; lang: Lang | 'off' };

export type Reply<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

export function dispatchPopup(
  account: AccountActions,
  settings: SettingsStore,
  request: PopupRequest,
): Promise<AccountStatus | Settings | void> {
  switch (request.type) {
    case 'account.status':
      return account.status();
    case 'account.signIn':
      return account.signIn();
    case 'account.signOut':
      return account.signOut();
    case 'settings.get':
      return settings.get();
    case 'settings.setLang':
      if (!isLang(request.lang)) break;
      return settings.update({ targetLang: request.lang });
    case 'settings.setInputLang':
      if (request.lang === 'off') return settings.update({ autoTranslate: false });
      if (!isLang(request.lang)) break;
      // Picking a language here is the consent: the popup says what is sent.
      return settings.update({ draftLang: request.lang, autoTranslate: true, consent: true });
  }
  return Promise.reject(new AppError('BAD_REQUEST', 'Unknown request.'));
}

/** Never throws: errors cross the extension boundary as plain data. */
export async function toReply<T>(work: () => Promise<T>): Promise<Reply<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (err) {
    return err instanceof AppError
      ? { ok: false, code: err.code, message: err.message }
      : { ok: false, code: 'INTERNAL_ERROR', message: 'Unexpected error.' };
  }
}

/** Popup requests are accepted only from this extension's popup page. */
export function isPopupSender(
  sender: { id?: string; url?: string },
  extensionId: string,
  popupUrl: string,
): boolean {
  return (
    sender.id === extensionId && sender.url?.split(/[?#]/)[0] === popupUrl
  );
}
