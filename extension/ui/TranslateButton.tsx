import { useState } from 'preact/hooks';
import { AskError, getSettings, messageOf, translate } from './client';
import { Consent } from './Consent';
import { TranslateIcon } from './icons';
import { onUserClick } from './mount';

export function TranslateButton({ text }: { text: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);

  async function run() {
    if (busy) return;
    if (result) return setResult('');
    setBusy(true);
    setError('');
    setConsent(false);
    try {
      const { targetLang } = await getSettings();
      setResult(await translate(text, targetLang));
    } catch (err) {
      if (err instanceof AskError && err.code === 'CONSENT_REQUIRED') setConsent(true);
      else setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const label = result ? 'Hide translation' : 'Translate message';
  return (
    <span>
      <button class="icon" title={label} aria-label={label} disabled={busy} onClick={onUserClick(() => void run())}>
        <TranslateIcon />
        {busy && '…'}
      </button>
      {consent && <Consent onAccept={() => void run()} onError={(e) => setError(messageOf(e))} />}
      {result && <div class="result">{result}</div>}
      {error && <p class="error" role="alert">{error}</p>}
    </span>
  );
}
