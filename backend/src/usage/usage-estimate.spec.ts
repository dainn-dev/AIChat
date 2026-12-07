import { Sku } from '../wallet/price-book';
import { estimateForSku, estimatedInputTokens } from './usage-estimate';

describe('usage hold estimates', () => {
  it('conservatively estimates prompt tokens from characters', () => {
    expect(estimatedInputTokens(0)).toBe(0);
    expect(estimatedInputTokens(1)).toBe(1);
    expect(estimatedInputTokens(8_000)).toBe(2_667);
  });

  it('accepts endpoint output limits no greater than the per-SKU ceiling', () => {
    expect(
      estimateForSku(Sku.LiveHints, 100, { maxOutputTokens: 25 })
        .maxOutputTokens,
    ).toBe(25);
    expect(
      estimateForSku(Sku.LiveHints, 100, { maxOutputTokens: 900 })
        .maxOutputTokens,
    ).toBe(900);
  });

  it('uses bounded output limits per SKU', () => {
    expect(estimateForSku(Sku.LiveHints, 6_000)).toEqual({
      charsIn: 6_000,
      maxOutputTokens: 400,
      images: 0,
      audioSeconds: 0,
    });
    expect(estimateForSku(Sku.LiveReview, 1)).toMatchObject({
      maxOutputTokens: 4_000,
    });
    expect(estimateForSku(Sku.LiveVision, 10, { images: 1 }).images).toBe(1);
  });
});
