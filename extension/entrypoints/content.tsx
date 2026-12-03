import { defineContentScript } from 'wxt/utils/define-content-script';
import { googleChat } from '../adapters/google-chat';
import { whatsApp } from '../adapters/whatsapp';
import { createHost, renderInto } from '../ui/mount';
import { SuggestButton } from '../ui/SuggestButton';
import { TranslateButton } from '../ui/TranslateButton';

const SCAN_DELAY_MS = 200;
const FOLLOW_MS = 300;

export default defineContentScript({
  // Gmail embeds Chat in a frame of one of these URLs.
  matches: ['https://chat.google.com/*', 'https://mail.google.com/chat/*',
    'https://web.whatsapp.com/*'],
  allFrames: true,
  main(ctx) {
    const adapter =
      location.hostname === 'web.whatsapp.com' ? whatsApp : googleChat;
    const hosts = new Map<HTMLElement, { host: HTMLElement; text: string }>();

    function scanMessages() {
      for (const [el, { host }] of hosts) {
        if (el.isConnected) continue;
        renderInto(host, null);
        host.remove();
        hosts.delete(el);
      }
      for (const el of adapter.messageElements(document)) {
        const text = adapter.textOf(el);
        const entry = hosts.get(el);
        if (!text) {
          entry?.host.remove();
          hosts.delete(el);
          continue;
        }
        const host = entry?.host ?? createHost();
        adapter.mount(el, host);
        // Edited message or recycled node: `key` drops the old translation.
        if (entry?.text !== text) {
          renderInto(host, <TranslateButton key={text} text={text} />);
        }
        hosts.set(el, { host, text });
      }
    }

    const floating = createHost();
    floating.style.cssText = 'position:fixed;z-index:2147483000;display:none';
    let composer: HTMLElement | null = null;

    function followComposer() {
      const all = adapter.composers();
      const focused = all.find((el) => el.contains(document.activeElement));
      const next = focused ?? (composer && all.includes(composer) ? composer : all[0]) ?? null;
      if (next !== composer) {
        composer = next;
        composerKey++;
      }
      if (composer) {
        if (!floating.isConnected) document.body.append(floating);
        const rect = composer.getBoundingClientRect();
        floating.style.left = `${Math.max(rect.right - 32, 0)}px`;
        floating.style.top = `${Math.max(rect.top - 36, 0)}px`;
        // Space above the button, so the panel never leaves the screen.
        floating.style.setProperty('--room', `${Math.max(rect.top - 36, 0)}px`);
        floating.style.display = 'block';
      } else {
        floating.style.display = 'none';
      }
      // Reset the panel when the composer or the open chat changes.
      const key = `${composerKey} ${adapter.chatKey()}`;
      if (key === renderedKey) return;
      renderedKey = key;
      renderInto(
        floating,
        composer && <SuggestButton key={key} adapter={adapter} composer={composer} />,
      );
    }
    let composerKey = 0;
    let renderedKey = '';

    let timer: number | undefined;
    const observer = new MutationObserver(() => {
      timer ??= ctx.setTimeout(() => {
        timer = undefined;
        scanMessages();
      }, SCAN_DELAY_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    ctx.setInterval(followComposer, FOLLOW_MS);
    ctx.onInvalidated(() => {
      observer.disconnect();
      floating.remove();
      hosts.forEach(({ host }) => host.remove());
    });
    scanMessages();
    followComposer();
  },
});
