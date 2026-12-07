import { useEffect, useState } from 'preact/hooks';
import type { VoiceCommand, VoiceStatus } from '../voice/protocol';
import { PlayIcon, VoiceIcon } from './icons';
import { onUserClick } from './mount';

/**
 * Voice translation switch on call pages. Phase 0: switching on makes the
 * other side hear only Chippi; "Test sound" plays a tone into the call.
 */
export function VoiceButton({ send, subscribe }: {
  send: (cmd: VoiceCommand) => void;
  subscribe: (fn: (s: VoiceStatus) => void) => () => void;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  useEffect(() => subscribe(setStatus), [subscribe]);

  if (!status) return null;
  const { active, senders, muted, playing, error } = status;
  const line = !active ? ''
    : senders === 0 ? 'On · join the call: then the other side hears only Chippi.'
      : muted ? 'On · you are muted in the call.'
        : 'On · the other side hears only Chippi, not your voice.';
  const label = active ? 'Stop voice translation (the call hears your voice again)' : 'Translate my voice: the call hears only Chippi';

  return (
    <div class="voice" onMouseDown={(e) => e.preventDefault()}>
      {active && (
        <div class="voice-card" role="status">
          <p>{line}</p>
          <button class="voice-test" disabled={playing} onClick={onUserClick(() => send({ type: 'test' }))}>
            <PlayIcon size={12} /> {playing ? 'Playing…' : 'Test sound'}
          </button>
        </div>
      )}
      {error && <p class="voice-card error" role="alert">{error}</p>}
      <button
        class={`round voice-toggle${active ? ' on' : ''}`} title={label} aria-label={label} aria-pressed={active}
        onClick={onUserClick(() => send({ type: 'active', on: !active }))}
      >
        <VoiceIcon size={18} />
      </button>
    </div>
  );
}
