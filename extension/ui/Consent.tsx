import { acceptConsent } from './client';
import { onUserClick } from './mount';

export function Consent({ onAccept, onError }: { onAccept: () => void; onError: (e: unknown) => void }) {
  return (
    <div>
      <p>
        When you click translate or suggest, the related text (the message, your
        draft, or up to the 20 latest messages) is sent to Chippi for AI
        processing and is not stored. Nothing is sent before you click (or, with
        auto-translate on, before you stop typing), and nothing is ever sent to
        the chat for you.
      </p>
      <button class="accept" onClick={onUserClick(() => void acceptConsent().then(onAccept, onError))}>
        I agree
      </button>
    </div>
  );
}
