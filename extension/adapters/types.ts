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
}
