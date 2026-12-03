import { readText } from '../core/text';
import type { SiteAdapter } from './types';

// Several independent signals, because WhatsApp changes its markup often and
// this adapter was written without access to a signed-in session.
const MESSAGE = '[data-pre-plain-text]';
const TEXT = '.selectable-text, [data-testid="selectable-text"]';
const FALLBACK_TEXT = 'span[dir="ltr"], span[dir="rtl"], span[dir="auto"]';
const QUOTED = '[role="button"], [data-testid="quoted-message"], [class*="quoted"]';
const SENT_TICKS =
  '[data-icon^="msg-check"], [data-icon^="msg-dblcheck"], [data-icon^="msg-time"]';

const chatRoot = (): ParentNode => document.querySelector('#main') ?? document;

/** Delivery ticks exist only on own messages; their absence proves nothing. */
function hasSentTicks(el: Element): boolean {
  for (let n: Element | null = el; n && n.id !== 'main'; n = n.parentElement) {
    if (n.querySelectorAll(MESSAGE).length > 1) return false;
    if (n.querySelector(SENT_TICKS)) return true;
  }
  return false;
}

/** Own bubbles hug the right edge (left in RTL). Near the middle: unknown. */
const MIN_OFFSET = 0.08;
function senderBySide(el: Element): 'me' | 'them' | null {
  const bubble = el.closest(MESSAGE)?.getBoundingClientRect();
  const panel = el.closest('#main')?.getBoundingClientRect();
  if (!bubble?.width || !panel?.width) return null;
  const offset =
    (bubble.left - panel.left - (panel.right - bubble.right)) / panel.width;
  if (Math.abs(offset) < MIN_OFFSET) return null;
  const right = offset > 0;
  const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
  return right !== rtl ? 'me' : 'them';
}

function textElement(message: Element): HTMLElement | null {
  for (const selector of [TEXT, FALLBACK_TEXT]) {
    for (const el of message.querySelectorAll<HTMLElement>(selector)) {
      const quote = el.closest(QUOTED);
      if (!(quote && message.contains(quote) && quote !== message)) return el;
    }
  }
  return null;
}

export const whatsApp: SiteAdapter = {
  messageElements: (root) =>
    [...root.querySelectorAll(MESSAGE)].flatMap((m) => textElement(m) ?? []),
  textOf: (el) => readText(el),
  mount(el, host) {
    // Inline after the text, before WhatsApp's spacer for the time stamp.
    if (host.previousSibling !== el) el.after(host);
  },
  senderOf(el) {
    if (el.closest('.message-out')) return 'me';
    if (el.closest('.message-in')) return 'them';
    const id = el.closest('[data-id]')?.getAttribute('data-id') ?? '';
    if (id.startsWith('true_')) return 'me';
    if (id.startsWith('false_')) return 'them';
    return hasSentTicks(el) ? 'me' : senderBySide(el);
  },
  composers: () =>
    [
      ...chatRoot().querySelectorAll<HTMLElement>('footer [contenteditable="true"]'),
    ].filter((el) => el.getClientRects().length > 0),
  // The URL is the same for every chat; the header names the open one.
  chatKey: () =>
    document
      .querySelector('#main header span[dir="auto"], #main header [title]')
      ?.textContent?.trim() ?? '',
};
