// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { whatsApp } from '../adapters/whatsapp';
import { conversationFor } from '../core/conversation';

const bubble = (text: string, cls: string, id = 'X', extra = '') =>
  `<div data-id="${id}"><div class="${cls}"><div class="copyable-text" data-pre-plain-text="[x]">
   ${extra}<span class="selectable-text copyable-text"><span>${text}</span></span></div></div></div>`;

const load = (html: string) => {
  document.body.innerHTML = `<div id="main"><header><span dir="auto">Linh</span></header>
    <div>${html}</div><footer><div id="c" contenteditable="true"></div></footer></div>`;
  return document.getElementById('c')!;
};

it('reads messages and authors, ignoring quoted text', () => {
  const quote = '<div role="button"><span class="selectable-text">old</span></div>';
  const c = load(
    bubble('hi', 'message-in') + bubble('yo', 'message-out', 'X', quote) +
    bubble('a', 'z', 'false_1') + bubble('b', 'z', 'true_1') + bubble('?', 'z'),
  );
  expect(conversationFor(whatsApp, c)).toEqual([
    { sender: 'them', content: 'hi' }, { sender: 'me', content: 'yo' },
    { sender: 'them', content: 'a' }, { sender: 'me', content: 'b' },
  ]);
});

it('identifies the chat by its header and mounts once per bubble', () => {
  load(bubble('hi', 'message-in'));
  expect(whatsApp.chatKey()).toBe('Linh');
  const el = whatsApp.messageElements(document)[0]!;
  const host = document.createElement('div');
  whatsApp.mount(el, host);
  whatsApp.mount(el, host);
  expect(host.previousSibling).toBe(el);
  expect(whatsApp.textOf(el)).toBe('hi');
});

it.each([
  [20, 200, 'them'],
  [300, 480, 'me'],
  [160, 340, null], // centred: do not guess
])('falls back to the bubble side (%i–%i → %s)', (left, right, expected) => {
  load(bubble('hi', 'z'));
  const rect = (l: number, r: number) => () =>
    ({ left: l, right: r, width: r - l }) as DOMRect;
  document.querySelector('#main')!.getBoundingClientRect = rect(0, 500);
  document.querySelector('[data-pre-plain-text]')!.getBoundingClientRect = rect(left, right);
  expect(whatsApp.senderOf(whatsApp.messageElements(document)[0]!)).toBe(expected);
});
