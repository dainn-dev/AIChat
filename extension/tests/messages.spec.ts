import { expect, it } from 'vitest';
import { isPopupSender, toReply } from '../core/messages';

const popup = 'chrome-extension://ext/popup.html';

it.each([
  [{ id: 'ext', url: popup }, true],
  [{ id: 'ext', url: `${popup}?x#y` }, true],
  [{ id: 'ext', url: 'https://web.whatsapp.com/' }, false], // content script
  [{ id: 'other', url: popup }, false],
  [{ id: 'ext', url: `${popup}.evil` }, false],
  [{ id: 'ext' }, false],
])('isPopupSender(%j) = %s', (sender, expected) => {
  expect(isPopupSender(sender, 'ext', popup)).toBe(expected);
});

it('turns unexpected errors into data without leaking details', async () => {
  expect(await toReply(() => Promise.reject(new Error('secret')))).toEqual({
    ok: false,
    code: 'INTERNAL_ERROR',
    message: 'Unexpected error.',
  });
});
