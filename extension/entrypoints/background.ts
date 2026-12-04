import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
// Live subtitles & copilot, and the Chippi sign-in: registers its own listeners.
import '../myjavis/background.js';
import { complete } from '../myjavis/llm/client.js';
import { loadSettings } from '../myjavis/lib/settings.js';
import * as auth from '../myjavis/lib/auth.js';
import { api, BackendError, CONNECT_URL } from '../myjavis/lib/backend.js';
import {
  handleContentRequest,
  isChatSender,
  localTools,
  serviceTools,
  type AiTools,
  type ContentRequest,
  type Settings,
  type SettingsStore,
} from '../core/content-api';
import { AppError } from '../core/errors';
import { SYSTEM } from '../core/prompts';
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

  /** Own LLM (Max plan, "Use my own keys"), shared with MyJavis. */
  const ownLlm: AiTools = localTools(async (prompt, maxTokens) => {
    const s = await loadSettings();
    if (!s.llm_url || !s.llm_model) throw new AppError('LLM_NOT_CONFIGURED', 'LLM not configured.');
    try {
      return await complete(s, prompt, { maxTokens, temperature: 0.4, system: SYSTEM });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new AppError('LLM_ERROR', message.slice(0, 200));
    }
  });
  const service: AiTools = serviceTools((path, body) =>
    api(path, body).catch(asAppError) as Promise<{ texts: string[] }>,
  );
  const tools = async (): Promise<AiTools> => {
    await locked;
    return (await auth.account()).ownKeys ? ownLlm : service;
  };
  // Picked per call: signing in or switching keys applies at once.
  const chatTools: AiTools = {
    translate: async (...a) => (await tools()).translate(...a),
    tone: async (...a) => (await tools()).tone(...a),
    draft: async (...a) => (await tools()).draft(...a),
    reply: async (...a) => (await tools()).reply(...a),
  };

  const accountStatus = async (): Promise<AccountStatus> => {
    await locked;
    const a = await auth.account();
    if (!a.signedIn) return { ...a, usage: null };
    // Today's allowance for the popup; the account shows even if this fails.
    const me = (await api('/me').catch(() => null)) as
      | { usage?: { metrics?: Record<string, { used: number; limit: number | null }> } }
      | null;
    return { ...a, usage: me?.usage?.metrics?.assist ?? null };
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
