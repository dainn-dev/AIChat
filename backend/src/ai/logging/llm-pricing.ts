/**
 * LLM cost estimation for the spend cap (DAI-124 §5.10). Prices are USD per
 * 1M tokens, so the cost of one call in micro-USD is simply
 * `tokensIn * inputUsdPer1M + tokensOut * outputUsdPer1M`.
 */
export interface ModelPrice {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

export interface LlmPricing {
  /** Applied to any model that no `models` prefix matches. */
  default: ModelPrice;
  /** Per-model overrides, matched by longest model-name prefix. */
  models: Array<{ prefix: string; price: ModelPrice }>;
}

/** Providers that never bill (the keyless deterministic stub). */
const FREE_PROVIDERS = new Set(['stub']);

/**
 * Parse `LLM_MODEL_PRICES`: comma-separated `model-prefix=input/output`, e.g.
 * `gpt-4o-mini=0.15/0.60,ft:gpt-4o-mini=0.30/1.20`. A prefix matches the
 * dated names the API returns (`gpt-4o-mini-2024-07-18`). Malformed entries
 * throw so a pricing typo fails at boot instead of silently under-billing.
 */
export function parseModelPrices(
  raw: string | undefined,
): LlmPricing['models'] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const eq = entry.lastIndexOf('=');
      const prefix = eq > 0 ? entry.slice(0, eq).trim() : '';
      const [input, output] = (eq > 0 ? entry.slice(eq + 1) : '').split('/');
      const price = {
        inputUsdPer1M: Number(input),
        outputUsdPer1M: Number(output),
      };
      if (!prefix || !isValidPrice(price)) {
        throw new Error(
          `Invalid LLM_MODEL_PRICES entry "${entry}" (expected model=input/output, USD per 1M tokens)`,
        );
      }
      return { prefix, price };
    });
}

export function isValidPrice(price: ModelPrice): boolean {
  return (
    Number.isFinite(price.inputUsdPer1M) &&
    Number.isFinite(price.outputUsdPer1M) &&
    price.inputUsdPer1M >= 0 &&
    price.outputUsdPer1M >= 0
  );
}

export function priceFor(pricing: LlmPricing, model: string): ModelPrice {
  let best: { prefix: string; price: ModelPrice } | undefined;
  for (const entry of pricing.models) {
    if (
      model.startsWith(entry.prefix) &&
      (!best || entry.prefix.length > best.prefix.length)
    ) {
      best = entry;
    }
  }
  return best?.price ?? pricing.default;
}

/**
 * Estimated cost of one provider call in whole micro-USD, rounded up so the
 * cap errs on the side of stopping early. Stub calls and calls with no token
 * counts cost 0.
 */
export function costMicroUsd(
  pricing: LlmPricing,
  provider: string,
  model: string,
  tokensIn: number,
  tokensOut: number,
): number {
  if (FREE_PROVIDERS.has(provider)) return 0;
  const tin = Math.max(0, Number.isFinite(tokensIn) ? tokensIn : 0);
  const tout = Math.max(0, Number.isFinite(tokensOut) ? tokensOut : 0);
  const price = priceFor(pricing, model);
  return Math.ceil(tin * price.inputUsdPer1M + tout * price.outputUsdPer1M);
}
