import { expect, it } from 'vitest';
import { extractResult, parseReplies, translatePrompt } from '../core/prompts';

// What a reasoning model sent instead of a translation (cut off by max_tokens).
const THINKING = `Here's a thinking process:

1.  **Analyze User Input:**
    - User wants to translate a chat message into Vietnamese.
    - Input text is between \`<text>\` tags: "Hi @Anthony Thank you for deploying today."

2.  **Check if Input is Already Vietnamese:**
    - The input is clearly in English.

    Let's translate:
    - "Hi @Anthony" -> "Chào @Anthony"
    - "Thank you for deploying today." -> "Cảm ơn bạn`;

it.each([
  ['<result>Chào @Anthony, cảm ơn bạn!</result>', 'Chào @Anthony, cảm ơn bạn!'],
  ['Sure!\n<result>\nXin chào\n</result>', 'Xin chào'],
  ['<think>The user wants Vietnamese. <result>draft</result></think>\n<result>Cảm ơn</result>', 'Cảm ơn'],
  ['reasoning without opening tag…</think><result>Hẹn gặp lại</result>', 'Hẹn gặp lại'],
  ['Xin chào', 'Xin chào'], // no tags, plain answer
  ['"Xin chào"', 'Xin chào'],
  ["Let's meet tomorrow at 9", "Let's meet tomorrow at 9"],
  [THINKING, null],
  [`${THINKING} <result>Chào`, null], // cut off inside the result
  ['<think>still thinking about it', null],
  ['Okay, so the user wants this in Vietnamese.', null],
  // Seen on the gateway: reasoning that quotes the tags, then is cut off.
  ['1.  **Analyze User Input:**\n   - Output must be ONLY the resulting text between `<result>` and `</result>` tags.\n2. **Check', null],
  ['The answer goes between <result> and </result> tags. Let me think', null],
  ['We need to translate into Vietnamese, keep tone. So: "Chào @Anthony". Provide result tags.', null],
  ['Mention `<result>` and `</result>` then <result>Chào bạn</result>', 'Chào bạn'],
])('extractResult(%j) = %j', (raw, expected) => {
  expect(extractResult(raw)).toBe(expected);
});

it('reads replies from the result tags and never from reasoning', () => {
  expect(parseReplies('<think>["no"]</think><result>["Có", "Không", "Để sau"]</result>')).toEqual(['Có', 'Không', 'Để sau']);
  expect(parseReplies('["A", "B"]')).toEqual(['A', 'B']);
  expect(parseReplies(THINKING)).toEqual([]);
});

it('asks for the result tags', () => {
  expect(translatePrompt('hi', 'vi')).toMatch(/<result> and <\/result>/);
});
