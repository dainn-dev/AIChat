import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { LANGS, type Lang, type Settings } from '../../core/content-api';
import { CaptionsIcon, GearIcon } from '../../ui/icons';
import type { LlmStatus, PopupRequest, Reply } from '../../core/messages';

async function ask<T>(request: PopupRequest): Promise<T> {
  const reply = (await browser.runtime.sendMessage(request)) as Reply<T> | undefined;
  if (!reply?.ok) throw new Error(reply?.code ?? 'NO_REPLY');
  return reply.data;
}

function App() {
  const [status, setStatus] = useState<LlmStatus | null>(null);
  const [lang, setLang] = useState<Lang | null>(null);
  const [inputLang, setInputLang] = useState<Lang | 'off' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    ask<LlmStatus>({ type: 'llm.status' }).then(setStatus, () => setError('Could not read the settings.'));
    ask<Settings>({ type: 'settings.get' }).then((s) => {
      setLang(s.targetLang);
      setInputLang(s.autoTranslate ? s.draftLang : 'off');
    }, () => undefined);
  }, []);

  const change = (next: Lang) =>
    ask<void>({ type: 'settings.setLang', lang: next }).then(
      () => setLang(next),
      () => setError('Could not save the language.'),
    );
  const changeInput = (next: Lang | 'off') =>
    ask<void>({ type: 'settings.setInputLang', lang: next }).then(
      () => setInputLang(next),
      () => setError('Could not save the language.'),
    );
  const openSettings = () => void browser.runtime.openOptionsPage().then(() => window.close());

  return (
    <main>
      <header>
        <img class="logo" src="/icons/48.png" alt="" width="24" height="24" />
        <h1>Chippi Assistant</h1>
        <OpenPanel onError={setError} />
        <button class="ib" title="Settings" aria-label="Settings" onClick={openSettings}>
          <GearIcon size={18} />
        </button>
      </header>
      {status && !status.configured && (
        <p class="error">
          No LLM configured: click ⚙ (Settings), enter the URL, model and API key, then click "Grant access &amp; test".
        </p>
      )}
      {lang && (
        <label>
          Translate messages into
          <select value={lang} onChange={(e) => void change(e.currentTarget.value as Lang)}>
            {Object.entries(LANGS).map(([code, name]) => <option value={code}>{name}</option>)}
          </select>
        </label>
      )}
      {inputLang && (
        <label>
          Translate input into
          <select value={inputLang} onChange={(e) => void changeInput(e.currentTarget.value as Lang | 'off')}>
            <option value="off">Off</option>
            {Object.entries(LANGS).map(([code, name]) => <option value={code}>{name}</option>)}
          </select>
        </label>
      )}
      {inputLang && inputLang !== 'off' && (
        <p class="hint">When you stop typing in a chat, your text is sent to your LLM and replaced by its translation.</p>
      )}
      {error && <p class="error" role="alert">{error}</p>}
    </main>
  );
}

/** windowId is resolved up front: sidePanel.open must run inside the click. */
function OpenPanel({ onError }: { onError: (message: string) => void }) {
  const [windowId, setWindowId] = useState<number | null>(null);
  // Missing until the browser applies the new sidePanel permission.
  const supported = typeof browser.sidePanel?.open === 'function';
  useEffect(() => {
    browser.windows.getCurrent().then((w) => setWindowId(w.id ?? null), () => undefined);
  }, []);
  const open = () => {
    if (windowId === null) return;
    if (!supported) {
      onError('The browser cannot open the side panel yet. Reload the extension (↻) and try again.');
      return;
    }
    browser.sidePanel.open({ windowId }).then(
      () => window.close(),
      () => onError('Cannot open the side panel on this page.'),
    );
  };
  return (
    <button
      class="ib"
      title="Live subtitles & copilot (Alt+Shift+J)"
      aria-label="Live subtitles and copilot"
      disabled={windowId === null}
      onClick={open}
    >
      <CaptionsIcon size={18} />
    </button>
  );
}

render(<App />, document.getElementById('app')!);
