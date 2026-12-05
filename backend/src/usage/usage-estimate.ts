import { Sku } from '../wallet/price-book';

export interface UsageEstimate {
  charsIn: number;
  maxOutputTokens: number;
  images?: number;
  audioSeconds?: number;
}

export interface HoldQuote extends UsageEstimate {
  inputTokens: number;
  holdVnd: number;
}

const MAX_OUTPUT_BY_SKU: Record<Sku, number> = {
  [Sku.TranslateMessage]: 4_000,
  [Sku.WriteEdit]: 4_000,
  [Sku.WriteExpand]: 4_000,
  [Sku.WriteCompose]: 2_000,
  [Sku.ReplySuggest]: 1_200,
  [Sku.AssistantChat]: 2_000,
  [Sku.TextSummarize]: 1_500,
  [Sku.ChatAnalyze]: 2_000,
  [Sku.LiveSubtitleLine]: 2_000,
  [Sku.LiveSummary]: 1_500,
  [Sku.LiveSuggest]: 800,
  [Sku.LiveHints]: 400,
  [Sku.LiveReview]: 4_000,
  [Sku.LiveVision]: 1_500,
  [Sku.SpeechTranscribe]: 0,
  [Sku.SpeechTranslate]: 0,
};

/** Conservative input estimate required before provider usage is known. */
export function estimatedInputTokens(charsIn: number): number {
  return Math.ceil(Math.max(0, charsIn) / 3);
}

export function estimateForSku(
  sku: Sku,
  charsIn: number,
  options: Pick<UsageEstimate, 'images' | 'audioSeconds'> & {
    maxOutputTokens?: number;
  } = {},
): UsageEstimate {
  return {
    charsIn: Math.max(0, Math.floor(charsIn)),
    maxOutputTokens: Math.max(
      0,
      Math.floor(options.maxOutputTokens ?? MAX_OUTPUT_BY_SKU[sku]),
    ),
    images: Math.max(0, Math.floor(options.images ?? 0)),
    audioSeconds: Math.max(0, options.audioSeconds ?? 0),
  };
}
