import { readText } from './text';

/** `ok`, or why the text was not inserted (shown to the user as a code). */
export type InsertResult = 'ok' | 'gone' | 'changed' | 'unchanged' | 'mismatch';

const SETTLE_MS = 120;
const VERIFY_MS = 900;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ignores spaces and invisible characters that editors add or drop, and blank
 * lines, but not line breaks between text.
 */
export const normalize = (s: string) =>
  s
    .normalize('NFC')
    .split(/\r?\n/)
    .map((line) => line.replace(/[\s\u200b-\u200f\u2060\ufe0e\ufe0f]+/g, ''))
    .filter(Boolean)
    .join('\n');

/** Selects from the first to the last text node, as Ctrl+A would. */
function selectAll(composer: HTMLElement): void {
  composer.focus();
  const walker = document.createTreeWalker(composer, NodeFilter.SHOW_TEXT);
  const first = walker.nextNode();
  let last = first;
  for (let n = first; n; n = walker.nextNode()) last = n;
  const range = document.createRange();
  if (first && last) {
    range.setStart(first, 0);
    range.setEnd(last, last.textContent?.length ?? 0);
    // Emoji images outside the first/last text node must be covered too.
    if (composer.querySelector('img')) range.selectNodeContents(composer);
  } else {
    range.selectNodeContents(composer);
  }
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function paste(composer: HTMLElement, text: string): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  composer.dispatchEvent(
    new ClipboardEvent('paste', {
      clipboardData, bubbles: true, cancelable: true, composed: true,
    }),
  );
}

/** Line breaks as editing commands: never an Enter key, which would send. */
function typeLines(_: HTMLElement, text: string): void {
  text.split(/\r?\n/).forEach((line, i) => {
    if (i > 0) document.execCommand('insertLineBreak');
    if (line) document.execCommand('insertText', false, line);
  });
}

/**
 * Replaces the composer's text through editing events, so the page's editor
 * sees real input. Never sends. Editors such as Lexical sync asynchronously,
 * so the result is polled. On failure the old text stays selected, so a manual
 * paste replaces it. `stillValid` guards against the chat changing meanwhile.
 */
export async function replaceText(
  composer: HTMLElement,
  text: string,
  stillValid: () => boolean = () => true,
): Promise<InsertResult> {
  const before = normalize(readText(composer));
  const wanted = normalize(text);
  const current = () => normalize(readText(composer));
  if (before === wanted) return 'ok';

  // Editors drop line breaks from typed text more often than from a paste.
  const methods = /\n/.test(text.trim()) ? [paste, typeLines] : [typeLines, paste];
  for (const insert of methods) {
    if (!composer.isConnected) return 'gone';
    selectAll(composer);
    await sleep(SETTLE_MS);
    if (!stillValid() || current() !== before) return 'changed';
    insert(composer, text);
    for (let waited = 0; waited < VERIFY_MS; waited += SETTLE_MS) {
      await sleep(SETTLE_MS);
      if (current() === wanted) return 'ok';
    }
    // Partly applied: a second attempt could duplicate text.
    if (current() !== before) return 'mismatch';
  }
  if (composer.isConnected && stillValid()) selectAll(composer);
  return 'unchanged';
}
