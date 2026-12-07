import { defineContentScript } from 'wxt/utils/define-content-script';
import { installVoiceBridge } from '../voice/page-bridge';
import { VOICE_MATCHES } from '../voice/protocol';

/** Page world, before the call app's scripts: wraps WebRTC audio senders. */
export default defineContentScript({
  matches: VOICE_MATCHES,
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    installVoiceBridge();
  },
});
