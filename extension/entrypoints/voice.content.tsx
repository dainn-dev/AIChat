import { defineContentScript } from 'wxt/utils/define-content-script';
import { createHost, renderInto } from '../ui/mount';
import { VoiceButton } from '../ui/VoiceButton';
import { isVoiceStatus, PORT_MESSAGE, READY_EVENT, VOICE_MATCHES, type VoiceStatus } from '../voice/protocol';

/** Call pages: the voice translation switch, talking to voice-page.content. */
export default defineContentScript({
  matches: VOICE_MATCHES,
  runAt: 'document_start',
  main(ctx) {
    const channel = new MessageChannel();
    let connected = false;
    const offer = () => {
      if (!connected) window.postMessage(PORT_MESSAGE, location.origin, [channel.port2]);
    };
    // Whichever runs first: the page script listens before page scripts run.
    document.addEventListener(READY_EVENT, offer, { once: true });
    offer();

    const listeners = new Set<(s: VoiceStatus) => void>();
    channel.port1.onmessage = (e) => {
      if (!isVoiceStatus(e.data)) return;
      connected = true;
      listeners.forEach((fn) => fn(e.data));
    };
    const subscribe = (fn: (s: VoiceStatus) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };

    const show = () => {
      const host = createHost();
      host.style.cssText = 'position:fixed;left:16px;bottom:96px;z-index:2147483000';
      document.body.append(host);
      renderInto(host, <VoiceButton send={(cmd) => channel.port1.postMessage(cmd)} subscribe={subscribe} />);
      ctx.onInvalidated(() => {
        channel.port1.postMessage({ type: 'active', on: false });
        host.remove();
      });
    };
    if (document.body) show();
    else document.addEventListener('DOMContentLoaded', show, { once: true });
  },
});
