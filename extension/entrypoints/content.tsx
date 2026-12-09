import { defineContentScript } from 'wxt/utils/define-content-script';
import { googleChat } from '../adapters/google-chat';
import { whatsApp } from '../adapters/whatsapp';
import { additionalAdapter } from '../adapters/additional-chat';
import { CHAT_MATCHES, chatSite } from '../core/chat-sites';
import { AutoChip } from '../ui/AutoChip';
import { startAutoTranslate } from '../ui/auto-translate';
import { createHost, renderInto } from '../ui/mount';
import { SuggestButton } from '../ui/SuggestButton';
import { TranslateButton } from '../ui/TranslateButton';

const SCAN_DELAY_MS = 200;
const FOLLOW_MS = 300;

export default defineContentScript({
  // Gmail embeds Chat in a frame of one of these URLs.
  matches: CHAT_MATCHES,
  allFrames: true,
  main(ctx) {
    const site = chatSite(location.href);
    if (!site) return;
    const adapter = site === 'whatsApp' ? whatsApp : site === 'googleChat' ? googleChat : additionalAdapter(site);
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

    // Where the user dragged the button, relative to its default spot by the
    // input. Kept per site in the page's storage: it is only a position.
    const OFFSET_KEY = 'chippi:button-offset';
    let offset = { x: 0, y: 0 };
    try {
      const saved = JSON.parse(localStorage.getItem(OFFSET_KEY) ?? 'null');
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) offset = saved;
    } catch { /* blocked storage: default spot */ }
    let dragBase: typeof offset | null = null;
    const drag = {
      move(dx: number, dy: number) {
        dragBase ??= offset;
        offset = { x: dragBase.x + dx, y: dragBase.y + dy };
        followComposer();
      },
      end() {
        dragBase = null;
        try {
          localStorage.setItem(OFFSET_KEY, JSON.stringify(offset));
        } catch { /* not kept */ }
      },
    };
    const BUTTON = 32;
    const PANEL_W = 300;
    const PANEL_H = 260;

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
        const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(max, 0));
        const left = clamp(rect.right - BUTTON + offset.x, innerWidth - BUTTON);
        const top = clamp(rect.top - 36 + offset.y, innerHeight - BUTTON);
        floating.style.left = `${left}px`;
        floating.style.top = `${top}px`;
        // The panel opens on the side with room, and never leaves the screen.
        const below = top < PANEL_H && innerHeight - top > top;
        floating.toggleAttribute('data-below', below);
        if (left + BUTTON < PANEL_W) floating.dataset.side = 'left';
        else delete floating.dataset.side;
        floating.style.setProperty('--room', `${below ? innerHeight - top - 48 : top}px`);
        floating.style.display = 'block';
        chip.style.left = `${Math.max(rect.left, 0)}px`;
        chip.style.top = `${Math.max(rect.top - 30, 0)}px`;
      } else {
        floating.style.display = 'none';
      }
      // Reset the panel when the composer or the open chat changes.
      const key = `${composerKey} ${adapter.chatKey()}`;
      if (key === renderedKey) return;
      renderedKey = key;
      renderInto(
        floating,
        composer && <SuggestButton key={key} adapter={adapter} composer={composer} drag={drag} />,
      );
    }
    let composerKey = 0;
    let renderedKey = '';

    // Auto-translate status, just above the input's left edge.
    const chip = createHost();
    chip.style.cssText = 'position:fixed;z-index:2147483000;display:none;pointer-events:none';
    const stopAuto = startAutoTranslate(adapter, (s) => {
      if (!chip.isConnected) document.body.append(chip);
      chip.style.display = s.state === 'idle' ? 'none' : 'block';
      renderInto(chip, <AutoChip s={s} />);
    });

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
      stopAuto();
      floating.remove();
      chip.remove();
      hosts.forEach(({ host }) => host.remove());
    });
    scanMessages();
    followComposer();
  },
});
