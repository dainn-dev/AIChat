import { IDLE_MS } from '../core/auto-translate';
import type { AutoState } from './auto-translate';
import { TranslateIcon } from './icons';

/** Above the chat input: shows that auto-translate is on and what it does. */
export function AutoChip({ s }: { s: AutoState }) {
  if (s.state === 'idle') return null;
  if (s.state === 'error') {
    return <div class="chip error" role="alert">⚠ Auto-translate: {s.message}</div>;
  }
  const text =
    s.state === 'waiting' ? `→ ${s.lang} when you pause`
      : s.state === 'busy' ? `Translating to ${s.lang}…`
        : `✓ Translated to ${s.lang}`;
  return (
    <div class={`chip ${s.state}`} role="status">
      <TranslateIcon size={13} />
      <span>{text}</span>
      {/* Restarted on every keystroke: fills up as the pause runs out. */}
      {s.state === 'waiting' && <i key={s.run} class="timer" style={`animation-duration:${IDLE_MS}ms`} />}
    </div>
  );
}
