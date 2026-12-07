import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
// Live subtitles & copilot, and the Chippi sign-in: registers its own listeners.
import '../myjavis/background.js';
import * as auth from '../myjavis/lib/auth.js';
import { api, BackendError, CONNECT_URL } from '../myjavis/lib/backend.js';
import {
  handleContentRequest,
  isChatSender,
  serviceTools,
  type AiTools,
  type ContentRequest,
  type Settings,
  type SettingsStore,
} from '../core/content-api';
import { AppError } from '../core/errors';
import {
  dispatchPopup,
  isPopupSender,
  toReply,
  type AccountStatus,
  type PopupRequest,
} from '../core/messages';

// Not `settings`: MyJavis (myjavis/lib/settings.js) owns that key.
const SETTINGS_KEY = 'aichat_settings';
const DEFAULTS: Settings = { targetLang: 'vi', draftLang: 'en', autoTranslate: false, consent: false };

/** Service errors cross to the chat page as a code plus the words to show. */
const asAppError = (err: unknown): never => {
  if (err instanceof BackendError) throw new AppError(err.code, err.message);
  throw err;
};

export default defineBackground(() => {
  // Content scripts run inside chat pages; keep tokens and keys out of their
  // reach. Every storage access waits for this.
  const locked = browser.storage.local.setAccessLevel({
    accessLevel: 'TRUSTED_CONTEXTS',
  });
  // Tokens of the former AIChat-server sign-in (now `chippi_auth`).
  void locked.then(() => browser.storage.local.remove('session'));

  const settings: SettingsStore = {
    async get() {
      await locked;
      const values = await browser.storage.local.get(SETTINGS_KEY);
      return { ...DEFAULTS, ...(values[SETTINGS_KEY] as Partial<Settings>) };
    },
    async update(patch) {
      const next = { ...(await settings.get()), ...patch };
      await browser.storage.local.set({ [SETTINGS_KEY]: next });
    },
  };

  // Every chat tool goes through the Chippi service, which charges the wallet.
  const chatTools: AiTools = serviceTools(async (path, body) => {
    await locked;
    return api(path, body).catch(asAppError) as Promise<{ texts: string[] }>;
  });

  const accountStatus = async (): Promise<AccountStatus> => {
    await locked;
    const a = await auth.account();
    if (!a.signedIn) return { ...a, wallet: null };
    // Wallet balance for the popup; the account still renders if this fails.
    const me = (await api('/me').catch(() => null)) as
      | { usage?: { wallet?: { currency: 'VND'; balance_vnd: number } } }
      | null;
    return { ...a, wallet: me?.usage?.wallet ?? null };
  };

  const popupUrl = browser.runtime.getURL('/popup.html');
  browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const { id } = browser.runtime;
    if (isPopupSender(sender, id, popupUrl)) {
      void toReply(() =>
        dispatchPopup(
          {
            status: accountStatus,
            signIn: async () => void (await browser.tabs.create({ url: CONNECT_URL })),
            signOut: async () => {
              await locked;
              await auth.signOut();
            },
          },
          settings,
          request as PopupRequest,
        ),
      ).then(sendResponse);
    } else if (isChatSender(sender, id)) {
      void toReply(() =>
        handleContentRequest(chatTools, settings, request as ContentRequest),
      ).then(sendResponse);
    } else {
      return false;
    }
    return true; // keep the channel open for the async reply
  });
});
