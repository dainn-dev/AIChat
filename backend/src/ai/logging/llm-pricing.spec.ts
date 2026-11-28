import { costMicroUsd, LlmPricing, parseModelPrices } from './llm-pricing';

describe('llm-pricing', () => {
  const pricing: LlmPricing = {
    default: { inputUsdPer1M: 0.15, outputUsdPer1M: 0.6 },
    models: parseModelPrices('gpt-4o=2.5/10,ft:gpt-4o-mini=0.30/1.20'),
  };

  it('prices a call in micro-USD from per-1M-token prices', () => {
    // 1000 * 0.15 + 500 * 0.6 = 450 micro-USD
    expect(costMicroUsd(pricing, 'openai', 'unknown-model', 1000, 500)).toBe(
      450,
    );
  });

  it('matches the longest model prefix (dated and fine-tuned names)', () => {
    // 100 * 2.5 + 100 * 10 = 1250 via the "gpt-4o" prefix.
    expect(costMicroUsd(pricing, 'openai', 'gpt-4o-2024-08-06', 100, 100)).toBe(
      1250,
    );
    expect(
      costMicroUsd(
        pricing,
        'openai',
        'ft:gpt-4o-mini-2024-07-18:org::x',
        1000,
        0,
      ),
    ).toBe(300);
  });

  it('rounds up so the cap stops early rather than late', () => {
    expect(costMicroUsd(pricing, 'openai', 'x', 1, 0)).toBe(1);
  });

  it('charges nothing for the stub provider or bad token counts', () => {
    expect(
      costMicroUsd(pricing, 'stub', 'stub-deterministic-v1', 9e6, 9e6),
    ).toBe(0);
    expect(costMicroUsd(pricing, 'openai', 'x', NaN, -5)).toBe(0);
  });

  it('rejects malformed LLM_MODEL_PRICES entries', () => {
    expect(parseModelPrices(undefined)).toEqual([]);
    expect(parseModelPrices(' ')).toEqual([]);
    expect(() => parseModelPrices('gpt-4o=2.5')).toThrow(/LLM_MODEL_PRICES/);
    expect(() => parseModelPrices('=1/2')).toThrow(/LLM_MODEL_PRICES/);
    expect(() => parseModelPrices('m=-1/2')).toThrow(/LLM_MODEL_PRICES/);
  });
});
