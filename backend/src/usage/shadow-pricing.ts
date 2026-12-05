import { Sku } from '../wallet/price-book';

export const SHADOW_PRICE_VERSION = '2026-12-04';
export const SHADOW_USD_VND_RATE = 26_500;
export const SHADOW_MARGIN_MULTIPLIER = 3;
export const SHADOW_MIN_FEE_VND = 10;

/** Apply the proposed cost-plus policy to measured provider cost in micro-USD. */
export function chargeFromProviderCost(
  providerCostMicroUsd: number,
  usdVndRate = SHADOW_USD_VND_RATE,
  margin = SHADOW_MARGIN_MULTIPLIER,
  minimum = SHADOW_MIN_FEE_VND,
): number {
  const costVnd = (Math.max(0, providerCostMicroUsd) * usdVndRate) / 1_000_000;
  return Math.max(minimum, Math.ceil(costVnd * margin));
}

/** Price-book shadow estimate from observed request size and operation units. */
export function calculateShadowCharge(input: {
  baseFeeVnd: number;
  minFeeVnd?: number;
  inputTokens: number;
  outputTokens: number;
  inputVndPer1k: number;
  outputVndPer1k: number;
  audioSeconds?: number;
  vndPerSecond?: number;
  images?: number;
  vndPerImage?: number;
}): number {
  const value =
    input.baseFeeVnd +
    (Math.max(0, input.inputTokens) / 1000) * input.inputVndPer1k +
    (Math.max(0, input.outputTokens) / 1000) * input.outputVndPer1k +
    Math.max(0, input.audioSeconds ?? 0) * (input.vndPerSecond ?? 0) +
    Math.max(0, input.images ?? 0) * (input.vndPerImage ?? 0);
  return Math.max(input.minFeeVnd ?? SHADOW_MIN_FEE_VND, Math.ceil(value));
}

export function surfaceForSku(sku: Sku): string {
  if (sku.startsWith('speech.')) return 'stt';
  if (sku.startsWith('live.')) return 'live';
  if (sku.startsWith('translate.') || sku.startsWith('write.'))
    return 'extension';
  if (sku === Sku.ChatAnalyze) return 'screenshot';
  if (sku.startsWith('assistant.') || sku.startsWith('text.'))
    return 'keyboard';
  if (sku === Sku.ReplySuggest) return 'keyboard';
  return 'extension';
}
