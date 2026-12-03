import { expect, it } from 'vitest';
import { normalize } from '../core/inserter';

it('tolerates invisible differences but not lost line breaks', () => {
  expect(normalize('a\u200b b \n\n c')).toBe(normalize('ab\nc'));
  expect(normalize('a\nb')).not.toBe(normalize('ab'));
});
