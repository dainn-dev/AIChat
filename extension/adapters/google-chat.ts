import { readText } from '../core/text';
import type { SiteAdapter } from './types';

// Observed on chat.google.com (2026-12). Class names are build output, so only
// framework/data attributes are used.
const MESSAGE = '[jsname="bgckF"]';
const OWN = 'data-is-viewer-message-creator';

export const googleChat: SiteAdapter = {
  messageElements: (root) => [...root.querySelectorAll<HTMLElement>(MESSAGE)],
  mount(message, host) {
    // The text element is a block: inside it, the icon follows the last word.
    if (message.lastChild !== host) message.append(host);
  },
  chatKey: () => location.href,
  textOf: (message) => readText(message),

  /** Climbs while the subtree still holds only this message. */
  senderOf(message) {
    for (let node: Element | null = message; node; node = node.parentElement) {
      if (node.querySelectorAll(MESSAGE).length > 1) return null;
      const values = new Set(
        [node, ...node.querySelectorAll(`[${OWN}]`)]
          .map((el) => el.getAttribute(OWN))
          .filter((v) => v !== null),
      );
      if (values.size > 1) return null;
      if (values.has('true')) return 'me';
      if (values.has('false')) return 'them';
    }
    return null;
  },

  composers: () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[contenteditable="true"][role="textbox"], [contenteditable="true"][aria-multiline="true"], [contenteditable="true"][g_editable="true"]',
      ),
    ].filter((el) => el.getClientRects().length > 0),
};
