import type { ChatMessage, SiteAdapter } from '../adapters/types';

export const CONTEXT_MESSAGES = 20;
const MESSAGE_MAX = 4000; // backend AiMessageDto

/**
 * Recent messages of the chat or thread the composer belongs to: the nearest
 * ancestor holding messages. Messages of unknown author are left out rather
 * than guessed.
 */
export function conversationFor(
  adapter: SiteAdapter,
  composer: HTMLElement,
): ChatMessage[] {
  const read = (elements: HTMLElement[]) => elements
    .flatMap((el): ChatMessage[] => {
      const sender = adapter.senderOf(el);
      const content = adapter.textOf(el).slice(0, MESSAGE_MAX);
      return sender && content ? [{ sender, content }] : [];
    })
    .slice(-CONTEXT_MESSAGES);
  if (adapter.conversationElements) return read(adapter.conversationElements(composer));
  for (let node = composer.parentElement; node; node = node.parentElement) {
    const elements = adapter.messageElements(node);
    if (elements.length > 0) return read(elements);
  }
  return [];
}
