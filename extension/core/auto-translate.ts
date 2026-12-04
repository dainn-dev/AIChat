import { TEXT_MAX } from './content-api';
import { normalize } from './inserter';

/** Typing pause after which the chat input is translated. */
export const IDLE_MS = 1500;

/** The last translation made in one input. */
export interface LastTranslation { source: string; output: string }

/**
 * Whether `text` should be sent for translation. Skips text without letters,
 * our own output (the insert fires input events) and the source text again
 * (the user pressed Ctrl+Z to get it back).
 */
export function shouldTranslate(text: string, last?: LastTranslation): boolean {
  const t = normalize(text);
  if (!/\p{L}/u.test(t) || text.length > TEXT_MAX) return false;
  return !last || (t !== normalize(last.output) && t !== normalize(last.source));
}
