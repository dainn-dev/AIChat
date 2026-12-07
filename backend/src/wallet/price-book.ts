import { UsageMetric } from '../usage/usage.constants';

/**
 * The Chippi price book (VND). Prices are cost-plus (~3× the provider cost of a
 * paid fallback model, `backend/docs/superpowers/plans/2026-12-04-itemized-usage-billing.md`
 * Appendix A). Every wallet charge records the SKU and this version so a past
 * charge can always be explained. Change a price by adding a new version here;
 * never edit a released one in place.
 */
export const PRICE_BOOK_VERSION = '2026-12-04';

/** Every request charges at least this much. */
export const MIN_CHARGE_VND = 10;

/** One priced operation. Several endpoints can share a SKU. */
export enum Sku {
  /** Translate a chat message: extension click / auto-translate, keyboard translate. */
  TranslateMessage = 'translate.message',
  /** Improve, shorten, proofread, change tone (extension and keyboard). */
  WriteEdit = 'write.edit',
  /** Expand a draft (longer output). */
  WriteExpand = 'write.expand',
  /** Keyboard "Write with AI" from a short instruction. */
  WriteCompose = 'write.compose',
  /** Three reply suggestions for a conversation (extension and keyboard). */
  ReplySuggest = 'reply.suggest',
  /** Keyboard assistant chat. */
  AssistantChat = 'assistant.chat',
  /** Keyboard summary of a long message. */
  TextSummarize = 'text.summarize',
  /** AI analysis of a chat screenshot (upload itself is free). */
  ChatAnalyze = 'chat.analyze',
  /** One subtitle line translated by the LLM (Deepgram path only). */
  LiveSubtitleLine = 'live.subtitle_line',
  LiveSummary = 'live.summary',
  LiveSuggest = 'live.suggest',
  LiveHints = 'live.hints',
  LiveReview = 'live.review',
  LiveVision = 'live.vision',
  /** Live speech recognition without translation (not offered by clients yet). */
  SpeechTranscribe = 'speech.transcribe',
  /** Live speech recognition with one-way or two-way translation. */
  SpeechTranslate = 'speech.translate',
}

export interface PriceRule {
  sku: Sku;
  /** `request`: one charge per call; `second`: per second of audio. */
  unit: 'request' | 'second';
  /** Fixed part of a request, or the price of one second. */
  base_vnd: number;
  /** Added for every started block of `block_chars` characters; 0 = flat price. */
  per_block_vnd: number;
  block_chars: number;
}

const request = (
  sku: Sku,
  base_vnd: number,
  per_block_vnd = 0,
  block_chars = 0,
): PriceRule => ({
  sku,
  unit: 'request',
  base_vnd,
  per_block_vnd,
  block_chars,
});
const perSecond = (sku: Sku, vnd: number): PriceRule => ({
  sku,
  unit: 'second',
  base_vnd: vnd,
  per_block_vnd: 0,
  block_chars: 0,
});

export const PRICE_BOOK: readonly PriceRule[] = [
  request(Sku.TranslateMessage, 20, 7, 100),
  request(Sku.WriteEdit, 20, 7, 100),
  request(Sku.WriteExpand, 20, 10, 100),
  request(Sku.WriteCompose, 70),
  request(Sku.ReplySuggest, 50, 10, 1000),
  request(Sku.AssistantChat, 40, 8, 1000),
  request(Sku.TextSummarize, 40, 8, 1000),
  request(Sku.ChatAnalyze, 150),
  request(Sku.LiveSubtitleLine, 30),
  request(Sku.LiveSummary, 60, 15, 1000),
  request(Sku.LiveSuggest, 60, 8, 1000),
  request(Sku.LiveHints, 40, 8, 1000),
  request(Sku.LiveReview, 400),
  request(Sku.LiveVision, 150),
  perSecond(Sku.SpeechTranscribe, 2),
  perSecond(Sku.SpeechTranslate, 3),
];

const RULES = new Map(PRICE_BOOK.map((rule) => [rule.sku, rule]));

export function priceRule(sku: Sku): PriceRule {
  const rule = RULES.get(sku);
  if (!rule) throw new Error(`No price for SKU ${sku}`);
  return rule;
}

/** VND for one request of `chars` characters (blocks are counted as started). */
export function requestPriceVnd(sku: Sku, chars = 0): number {
  const rule = priceRule(sku);
  if (rule.unit !== 'request')
    throw new Error(`${sku} is not priced per request`);
  const blocks =
    rule.block_chars > 0 ? Math.ceil(Math.max(0, chars) / rule.block_chars) : 0;
  return Math.max(MIN_CHARGE_VND, rule.base_vnd + blocks * rule.per_block_vnd);
}

/** VND per second of audio. */
export function secondPriceVnd(sku: Sku): number {
  const rule = priceRule(sku);
  if (rule.unit !== 'second')
    throw new Error(`${sku} is not priced per second`);
  return rule.base_vnd;
}

/** One wallet charge: what is billed, how it is counted, and its exact price. */
export interface Charge {
  sku: Sku;
  /** The usage history counter this charge advances. */
  metric: UsageMetric;
  /** Units added to that counter: 1 per request, or seconds of audio. */
  units: number;
  vnd: number;
}

/** A per-request charge sized by the characters the user sent. */
export function requestCharge(
  metric: UsageMetric,
  sku: Sku,
  chars = 0,
): Charge {
  return { sku, metric, units: 1, vnd: requestPriceVnd(sku, chars) };
}

/** A charge for `seconds` of live speech with translation. */
export function speechCharge(
  seconds: number,
  sku: Sku.SpeechTranslate | Sku.SpeechTranscribe = Sku.SpeechTranslate,
): Charge {
  const units = Math.max(1, Math.ceil(seconds));
  return {
    sku,
    metric: UsageMetric.SttSeconds,
    units,
    vnd: units * secondPriceVnd(sku),
  };
}

/** Total characters of a list of texts (conversation turns, prompt parts). */
export const totalChars = (
  ...parts: Array<string | undefined | null>
): number => parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
