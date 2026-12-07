// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { googleChat } from '../adapters/google-chat';
import { conversationFor } from '../core/conversation';

const message = (text: string, own?: boolean) => `
  <div class="m"><div><div jsname="bgckF">${text}</div></div>
  ${own === undefined ? '' : `<div data-is-viewer-message-creator="${own}"></div>`}</div>`;

const load = (html: string) => {
  document.body.innerHTML = `<main>${html}<div><div id="c" contenteditable="true" role="textbox"></div></div></main>`;
  return document.getElementById('c')!;
};

it('reads sender and text in order, skipping unknown authors', () => {
  const composer = load(message('hi', false) + message('?') + message('yo', true));
  expect(conversationFor(googleChat, composer)).toEqual([
    { sender: 'them', content: 'hi' },
    { sender: 'me', content: 'yo' },
  ]);
});

it('keeps line breaks and emoji, ignores our own UI', () => {
  load(message('a<br>b <img alt="😀"><div data-aichat>x</div>', false));
  expect(googleChat.textOf(googleChat.messageElements(document)[0]!)).toBe('a\nb 😀');
});

it('scopes to the thread the composer is in', () => {
  document.body.innerHTML = `<main>${message('main', false)}</main>
    <aside>${message('thread', false)}<div id="c"></div></aside>`;
  expect(conversationFor(googleChat, document.getElementById('c')!)).toEqual([
    { sender: 'them', content: 'thread' },
  ]);
});

it('keeps only the latest 20 messages', () => {
  const composer = load(Array.from({ length: 25 }, (_, i) => message(`m${i}`, false)).join(''));
  const result = conversationFor(googleChat, composer);
  expect(result).toHaveLength(20);
  expect(result.at(-1)?.content).toBe('m24');
});
