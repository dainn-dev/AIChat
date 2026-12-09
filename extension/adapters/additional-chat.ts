import { readText } from '../core/text';
import type { ChatSite } from '../core/chat-sites';
import type { SiteAdapter } from './types';

interface Selectors {
  composer: string;
  message: string;
  /** Own/other-party message wrapper. Omit either when the site gives no signal. */
  mine?: string;
  theirs?: string;
  /** Scrollback container for this composer's chat/channel/thread, if findable. */
  pane?: string;
}

// Message bodies and chat editors only, not any textbox: search, login,
// attachment captions and settings fields must never match.
const selectors = {
  teams: {
    composer: '[data-tid="ckeditor"][contenteditable="true"], [data-tid="message-pane"] [data-tid="message-body"][contenteditable="true"]',
    message: '[data-tid="chat-pane-message"] [data-tid="messageBodyContent"]',
    mine: '[data-tid="chat-pane-message"][data-is-own-message="true"]',
    theirs: '[data-tid="chat-pane-message"][data-is-own-message="false"]',
    pane: '[data-tid="message-pane"]',
  },
  slack: {
    composer: '[data-qa="message_input"] [data-message-input="true"][contenteditable="true"], [data-qa="message_input"] .ql-editor[contenteditable="true"]',
    message: '[data-qa="message_container"] [data-qa="message-text"]',
  },
  messenger: {
    composer: '[role="main"] [contenteditable="true"][role="textbox"][aria-multiline="true"]',
    message: '[role="log"] [data-testid="message-container"] [dir="auto"]',
    mine: '[data-testid="message-container"][data-is-own-message="true"]',
    theirs: '[data-testid="message-container"][data-is-own-message="false"]',
    pane: '[role="main"]',
  },
  zalo: {
    composer: '#richInput[contenteditable="true"]',
    message: '.chat-item .text-message__text',
    mine: '.chat-item.me',
    theirs: '.chat-item.friend',
    pane: '#chatViewContainer',
  },
  telegram: {
    composer: '#editable-message-text[contenteditable="true"], .chat-input .input-message-input[contenteditable="true"]',
    message: '.Message .text-content, .bubbles .bubble .message',
    mine: '.Message.own, .bubble.is-out',
    theirs: '.Message:not(.own), .bubble.is-in',
    pane: '#MiddleColumn, .chat',
  },
  discord: {
    composer: 'main form [data-slate-editor="true"][contenteditable="true"][role="textbox"]',
    message: '[data-list-id="chat-messages"] [id^="message-content-"]',
    pane: '[data-list-id="chat-messages"]',
  },
} satisfies Record<Exclude<ChatSite, 'googleChat' | 'whatsApp'>, Selectors>;

type AdditionalSite = keyof typeof selectors;
const UNSAFE_CONTEXT = '[role="dialog"], [role="search"], [hidden], [aria-hidden="true"]';

/** Shared adapter for sites only checked against public markup, not a signed-in session. */
export function additionalAdapter(site: AdditionalSite): SiteAdapter {
  const { composer, message, mine, theirs, pane }: Selectors = selectors[site];

  function messagesIn(root: ParentNode): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>(message)].filter(
      (el) => !el.parentElement?.closest(message) && !el.closest(UNSAFE_CONTEXT),
    );
  }

  return {
    manualOnly: true,
    messageElements: messagesIn,
    textOf: readText,
    senderOf(el) {
      const own = mine ? el.closest(mine) !== null : false;
      const other = theirs ? el.closest(theirs) !== null : false;
      return own && !other ? 'me' : other && !own ? 'them' : null;
    },
    mount(el, host) {
      if (host.previousSibling !== el) el.after(host);
    },
    composers: () =>
      [...document.querySelectorAll<HTMLElement>(composer)].filter(
        (el) => el.getClientRects().length > 0 && !el.closest(UNSAFE_CONTEXT),
      ),
    chatKey: () => location.href,
    conversationElements(editor) {
      const container = pane && editor.closest(pane);
      if (!container || editor.closest(UNSAFE_CONTEXT)) return [];
      // A pane must own exactly this editor; otherwise it could contain a
      // thread and its parent channel, including a temporarily hidden editor.
      const editors = container.querySelectorAll(composer);
      if (editors.length !== 1 || editors[0] !== editor) return [];
      return messagesIn(container).filter((message) => message.closest(pane) === container);
    },
  };
}
