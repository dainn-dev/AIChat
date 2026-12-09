// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { additionalAdapter } from '../adapters/additional-chat';
import { conversationFor } from '../core/conversation';

const editor = '<div id="editor" contenteditable="true"';
const fixtures = [
  ['teams', `<div data-tid="chat-pane-message"><div data-tid="messageBodyContent">Hello</div></div>${editor} data-tid="ckeditor"></div>`],
  ['slack', `<div data-qa="message_container"><div data-qa="message-text">Hello</div></div><div data-qa="message_input">${editor} data-message-input="true"></div></div>`],
  ['messenger', `<div role="main"><div role="log"><div data-testid="message-container"><div dir="auto">Hello</div></div></div>${editor} role="textbox" aria-multiline="true"></div></div>`],
  ['zalo', `<div class="chat-item"><span class="text-message__text">Hello</span></div>${editor.replace('editor', 'richInput')}></div>`],
  ['telegram', `<div class="bubbles"><div class="bubble"><div class="message">Hello</div></div></div><div class="chat-input">${editor} class="input-message-input"></div></div>`],
  ['discord', `<main><ol data-list-id="chat-messages"><li id="message-content-1">Hello</li></ol><form>${editor} data-slate-editor="true" role="textbox"></div></form></main>`],
] as const;

it.each(fixtures)('%s finds a chat editor and text without treating search as chat', (site, html) => {
  document.body.innerHTML = `${html}<div role="search"><div contenteditable="true" role="textbox">Search</div></div>`;
  const el = document.querySelector<HTMLElement>('#editor, #richInput')!;
  el.getClientRects = () => [new DOMRect(0, 0, 20, 20)] as unknown as DOMRectList;
  const adapter = additionalAdapter(site);
  expect(adapter.manualOnly).toBe(true);
  expect(adapter.composers()).toEqual([el]);
  expect(adapter.messageElements(document).map(adapter.textOf)).toEqual(['Hello']);
  expect(conversationFor(adapter, el)).toEqual([]);
});

const teamEditor = '<div data-tid="ckeditor" contenteditable="true"></div>';
const teamMessage = (text: string) => `<div data-tid="chat-pane-message" data-is-own-message="false"><div data-tid="messageBodyContent">${text}</div></div>`;

it('uses only the composer’s own pane and rejects ambiguity without falling back', () => {
  document.body.innerHTML = `<div data-tid="message-pane">${teamMessage('Other chat')}</div>
    <div id="active" data-tid="message-pane">${teamMessage('Active chat')}${teamEditor}</div>`;
  const active = document.getElementById('active')!;
  const composer = active.querySelector<HTMLElement>('[contenteditable]')!;
  const adapter = additionalAdapter('teams');
  expect(conversationFor(adapter, composer)).toEqual([{ sender: 'them', content: 'Active chat' }]);
  active.insertAdjacentHTML('beforeend', `<div hidden>${teamEditor}</div>`);
  expect(conversationFor(adapter, composer)).toEqual([]);
  document.body.append(composer);
  expect(conversationFor(adapter, composer)).toEqual([]);
});
