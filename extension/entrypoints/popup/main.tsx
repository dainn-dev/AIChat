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

const PLAN_NAMES = { free: 'Free', plus: 'Plus', pro: 'Pro', max: 'Max' } as const;
/** Plans with auto-translate (backend src/common/plans.ts). */
const AUTO_TRANSLATE = new Set(['plus', 'pro', 'max']);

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

  const autoLocked = account !== null && !account.ownKeys && !AUTO_TRANSLATE.has(account.tier ?? '');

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

      {account && !account.signedIn && !account.ownKeys && (
        <section class="account">
          <p>Sign in to translate chats, suggest replies and run live subtitles.</p>
          <button class="primary" onClick={signIn}>Sign in</button>
        </section>
      )}
      {account?.signedIn && (
        <section class="account">
          <div class="who">
            <span class="email" title={account.email ?? ''}>{account.email}</span>
            <span class="plan">{PLAN_NAMES[account.tier ?? 'free']}</span>
          </div>
          {account.ownKeys ? (
            <p class="hint">Using your own API keys.</p>
          ) : account.usage ? (
            <Usage used={account.usage.used} limit={account.usage.limit} />
          ) : null}
          <div class="links">
            <button class="link" onClick={() => openTab(BILLING_URL)}>
              {account.tier === 'free' ? 'Upgrade' : 'Plan & billing'}
            </button>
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
            disabled={autoLocked && inputLang === 'off'}
            onChange={(e) => void changeInput(e.currentTarget.value as Lang | 'off')}
          >
            <option value="off">Off</option>
            {Object.entries(LANGS).map(([code, name]) => <option value={code}>{name}</option>)}
          </select>
        </label>
      )}
      {autoLocked && account?.signedIn ? (
        <p class="hint">
          Auto-translate as you type comes with Plus.{' '}
          <button class="link" onClick={() => openTab(BILLING_URL)}>Upgrade</button>
        </p>
      ) : inputLang && inputLang !== 'off' ? (
        <p class="hint">When you stop typing in a chat, your text is sent for translation and replaced by the result.</p>
      ) : null}
      {error && <p class="error" role="alert">{error}</p>}
    </main>
  );
}

function Usage({ used, limit }: { used: number; limit: number | null }) {
  if (limit === null) return <p class="hint">Unlimited assists (fair use).</p>;
  return (
    <div class="usage">
      <progress max={limit} value={Math.min(used, limit)} />
      <span class="hint">{used} / {limit} assists today</span>
    </div>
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
