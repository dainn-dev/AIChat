import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
// Live subtitles & copilot: registers its own listeners.
import '../myjavis/background.js';
import { complete } from '../myjavis/llm/client.js';
import { loadSettings } from '../myjavis/lib/settings.js';
import {
  handleContentRequest,
  isChatSender,
  type Complete,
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
  type PopupRequest,
} from '../core/messages';

// Not `settings`: MyJavis (myjavis/lib/settings.js) owns that key.
const SETTINGS_KEY = 'aichat_settings';
const DEFAULTS: Settings = { targetLang: 'vi', draftLang: 'en', autoTranslate: false, consent: false };

export default defineBackground(() => {
  // Content scripts run inside chat pages; keep the LLM key out of their reach.
  // Every storage access waits for this.
  const locked = browser.storage.local.setAccessLevel({
    accessLevel: 'TRUSTED_CONTEXTS',
  });
  // Tokens of the former AIChat-server sign-in.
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

  /** The LLM from the extension's Settings (shared with MyJavis). */
  const llm = async () => {
    await locked;
    const s = await loadSettings();
    return { s, configured: Boolean(s.llm_url && s.llm_model) };
  };
  const completeWithLlm: Complete = async (prompt, maxTokens) => {
    const { s, configured } = await llm();
    if (!configured) throw new AppError('LLM_NOT_CONFIGURED', 'LLM not configured.');
    try {
      return await complete(s, prompt, { maxTokens, temperature: 0.4, system: SYSTEM });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new AppError('LLM_ERROR', message.slice(0, 200));
    }
  };

  const popupUrl = browser.runtime.getURL('/popup.html');
  browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const { id } = browser.runtime;
    if (isPopupSender(sender, id, popupUrl)) {
      const status = async () => {
        const { s, configured } = await llm();
        return { configured, model: configured ? String(s.llm_model) : '' };
      };
      void toReply(() =>
        dispatchPopup(status, settings, request as PopupRequest),
      ).then(sendResponse);
    } else if (isChatSender(sender, id)) {
      void toReply(() =>
        handleContentRequest(completeWithLlm, settings, request as ContentRequest),
      ).then(sendResponse);
    } else {
      return false;
    }
    return true; // keep the channel open for the async reply
  });
});
