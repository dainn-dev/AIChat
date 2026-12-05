import {
  calculateShadowCharge,
  chargeFromProviderCost,
  surfaceForSku,
} from './shadow-pricing';
import { Sku } from '../wallet/price-book';

describe('shadow price calculation', () => {
  it('uses measured tokens and rounds up to whole VND', () => {
    expect(
      calculateShadowCharge({
        baseFeeVnd: 20,
        inputTokens: 400,
        outputTokens: 200,
        inputVndPer1k: 6.6,
        outputVndPer1k: 53,
      }),
    ).toBe(34);
    expect(
      calculateShadowCharge({
        baseFeeVnd: 0,
        inputTokens: 0,
        outputTokens: 0,
        inputVndPer1k: 0,
        outputVndPer1k: 0,
      }),
    ).toBe(10);
  });

  it('applies the cost-plus margin to provider micro-USD', () => {
    expect(chargeFromProviderCost(1_000)).toBe(80);
    expect(chargeFromProviderCost(0)).toBe(10);
  });

  it('maps SKUs to surfaces', () => {
    expect(surfaceForSku(Sku.LiveSummary)).toBe('live');
    expect(surfaceForSku(Sku.ChatAnalyze)).toBe('screenshot');
  });
});
