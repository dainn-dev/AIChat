import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { LANGS, type Lang, type Settings } from '../../core/content-api';
import { CaptionsIcon, GearIcon } from '../../ui/icons';
import type { AccountStatus, PopupRequest, Reply } from '../../core/messages';
import { BILLING_URL } from '../../myjavis/lib/backend.js';

async function ask<T>(request: PopupRequest): Promise<T> {
  const reply = (await browser.runtime.sendMessage(request)) as Reply<T> | undefined;
  if (!reply?.ok) throw new Error(reply?.code ?? 'NO_REPLY');
  return reply.data;
}

const openTab = (url: string) => void browser.tabs.create({ url }).then(() => window.close());

function App() {
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [lang, setLang] = useState<Lang | null>(null);
  const [inputLang, setInputLang] = useState<Lang | 'off' | null>(null);
  const [error, setError] = useState('');

  const loadAccount = () =>
    ask<AccountStatus>({ type: 'account.status' }).then(setAccount, () => setError('Could not read the account.'));
  useEffect(() => {
    void loadAccount();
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
  const signIn = () => void ask<void>({ type: 'account.signIn' }).then(() => window.close(), () => setError('Could not open the sign-in page.'));
  const signOut = () => void ask<void>({ type: 'account.signOut' }).then(loadAccount, () => setError('Could not sign out.'));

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

      {account && !account.signedIn && (
        <section class="account">
          <p>Sign in to translate chats, suggest replies and run live subtitles.</p>
          <button class="primary" onClick={signIn}>Sign in</button>
        </section>
      )}
      {account?.signedIn && (
        <section class="account">
          <div class="who">
            <span class="email" title={account.email ?? ''}>{account.email}</span>
            {account.wallet ? (
              <span class="plan">
                {account.wallet.balance_vnd.toLocaleString('vi-VN')}₫
                {account.lastChargeVnd != null ? ` · last −${account.lastChargeVnd.toLocaleString('vi-VN')}₫` : ''}
              </span>
            ) : null}
          </div>
          <div class="links">
            <button class="link" onClick={() => openTab(BILLING_URL)}>Wallet</button>
            <button class="link" onClick={signOut}>Sign out</button>
          </div>
        </section>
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
          <select
            value={inputLang}
            onChange={(e) => void changeInput(e.currentTarget.value as Lang | 'off')}
          >
            <option value="off">Off</option>
            {Object.entries(LANGS).map(([code, name]) => <option value={code}>{name}</option>)}
          </select>
        </label>
      )}
      {inputLang && inputLang !== 'off' ? (
        <p class="hint">When you stop typing in a chat, your text is sent for translation and replaced by the result.</p>
      ) : null}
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
