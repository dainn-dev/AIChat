import { expect, it } from 'vitest';
import { isVoiceCommand, isVoiceStatus } from '../voice/protocol';

it.each([
  [{ type: 'active', on: true }, true],
  [{ type: 'active', on: 'yes' }, false],
  [{ type: 'test' }, true],
  [{ type: 'stop' }, true],
  [{ type: 'play', audio: new ArrayBuffer(4) }, true],
  [{ type: 'play', audio: 'data:audio/mp3' }, false],
  [{ type: 'eval', code: 'x' }, false],
  ['test', false],
  [null, false],
])('isVoiceCommand(%j) = %s', (v, expected) => {
  expect(isVoiceCommand(v)).toBe(expected);
});

it('accepts only well-formed status messages', () => {
  expect(isVoiceStatus({ type: 'status', active: true, senders: 1, muted: false, playing: false })).toBe(true);
  expect(isVoiceStatus({ type: 'status', active: 'true', senders: 1 })).toBe(false);
  expect(isVoiceStatus(null)).toBe(false);
});
