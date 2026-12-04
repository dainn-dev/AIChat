/**
 * Voice translation, phase 0: the page script swaps the audio the
 * call sends (RTCRtpSender) for Chippi's own track while translation is on.
 * The isolated content script and the page script talk over a MessagePort.
 */

/** Call sites where the outgoing microphone can be replaced. */
export const VOICE_MATCHES = [
  'https://meet.google.com/*',
  'https://teams.microsoft.com/*',
  'https://teams.live.com/*',
  'https://teams.cloud.microsoft/*',
];

/** window.postMessage marker that carries the port to the page script. */
export const PORT_MESSAGE = 'chippi-voice-port';
/** Dispatched by the page script once it listens, in case the port came first. */
export const READY_EVENT = 'chippi-voice-ready';

/** Content script → page script. */
export type VoiceCommand =
  | { type: 'active'; on: boolean }
  | { type: 'test' }
  | { type: 'play'; audio: ArrayBuffer }
  | { type: 'stop' };

/** Page script → content script. */
export interface VoiceStatus {
  type: 'status';
  /** The call hears Chippi only. */
  active: boolean;
  /** Audio senders of live calls on this page. */
  senders: number;
  /** The call app itself muted the microphone. */
  muted: boolean;
  playing: boolean;
  error?: string;
}

export function isVoiceCommand(v: unknown): v is VoiceCommand {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  switch (m.type) {
    case 'active':
      return typeof m.on === 'boolean';
    case 'test':
    case 'stop':
      return true;
    case 'play':
      return m.audio instanceof ArrayBuffer;
    default:
      return false;
  }
}

export function isVoiceStatus(v: unknown): v is VoiceStatus {
  const m = v as Partial<VoiceStatus> | null;
  return typeof m === 'object' && m !== null && m.type === 'status' &&
    typeof m.active === 'boolean' && typeof m.senders === 'number';
}
