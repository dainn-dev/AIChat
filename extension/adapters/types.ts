export interface ChatMessage {
  sender: 'me' | 'them';
  content: string;
}

export interface SiteAdapter {
  /** Elements holding the text of one message each, in document order. */
  messageElements(root: ParentNode): HTMLElement[];
  textOf(message: HTMLElement): string;
  /** `null` when the author cannot be told for sure. */
  senderOf(message: HTMLElement): ChatMessage['sender'] | null;
  /** Puts our element next to a message; called on every scan. */
  mount(message: HTMLElement, host: HTMLElement): void;
  composers(): HTMLElement[];
  /** Identifies the open chat, so results never land in another one. */
  chatKey(): string;
  /**
   * Messages belonging to this composer's chat/channel/thread, when its
   * scrollback is not an ancestor of the composer. `[]` when ownership
   * cannot be confirmed: callers must not fall back to `messageElements`
   * on the whole document in that case.
   */
  conversationElements?(composer: HTMLElement): HTMLElement[];
  /**
   * True when this integration was checked against public markup only, not
   * a signed-in session: callers restrict it to explicit per-click actions
   * and must not run unattended flows (e.g. auto-translate) against it.
   */
  manualOnly?: boolean;
}
