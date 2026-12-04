import { UsageMetric } from '../usage/usage.constants';
import {
  MIN_CHARGE_VND,
  PRICE_BOOK,
  requestCharge,
  requestPriceVnd,
  secondPriceVnd,
  Sku,
  speechCharge,
  totalChars,
} from './price-book';

describe('price book', () => {
  it('prices every SKU exactly once, with positive whole VND', () => {
    const skus = PRICE_BOOK.map((rule) => rule.sku);
    expect(new Set(skus).size).toBe(skus.length);
    expect(new Set(skus)).toEqual(new Set(Object.values(Sku)));
    for (const rule of PRICE_BOOK) {
      expect(Number.isInteger(rule.base_vnd) && rule.base_vnd > 0).toBe(true);
      expect(Number.isInteger(rule.per_block_vnd)).toBe(true);
      expect(rule.per_block_vnd > 0).toBe(rule.block_chars > 0);
    }
  });

  it.each([
    // Translate a message: 20₫ + 7₫ per started 100 characters.
    [Sku.TranslateMessage, 1, 27],
    [Sku.TranslateMessage, 100, 27],
    [Sku.TranslateMessage, 101, 34],
    [Sku.TranslateMessage, 200, 34],
    [Sku.TranslateMessage, 8000, 580],
    [Sku.WriteEdit, 300, 41],
    [Sku.WriteExpand, 300, 50],
    [Sku.WriteCompose, 1500, 70],
    // Reply suggestions: 50₫ + 10₫ per started 1,000 characters.
    [Sku.ReplySuggest, 1500, 70],
    [Sku.AssistantChat, 12_000, 136],
    [Sku.TextSummarize, 8000, 104],
    [Sku.ChatAnalyze, 0, 150],
    [Sku.LiveSubtitleLine, 90, 30],
    [Sku.LiveSummary, 10_000, 210],
    [Sku.LiveSummary, 120_000, 1860],
    [Sku.LiveSuggest, 6000, 108],
    [Sku.LiveHints, 6000, 88],
    [Sku.LiveReview, 16_000, 400],
    [Sku.LiveVision, 0, 150],
  ])('%s with %i characters costs %i₫', (sku, chars, vnd) => {
    expect(requestPriceVnd(sku, chars)).toBe(vnd);
  });

  it('never charges less than the minimum', () => {
    expect(MIN_CHARGE_VND).toBe(10);
    for (const rule of PRICE_BOOK.filter((r) => r.unit === 'request')) {
      expect(requestPriceVnd(rule.sku, 0)).toBeGreaterThanOrEqual(
        MIN_CHARGE_VND,
      );
    }
  });

  it('prices live speech per second: 3₫ with translation, 2₫ without', () => {
    expect(secondPriceVnd(Sku.SpeechTranslate)).toBe(3);
    expect(secondPriceVnd(Sku.SpeechTranscribe)).toBe(2);
    expect(speechCharge(15)).toEqual({
      sku: Sku.SpeechTranslate,
      metric: UsageMetric.SttSeconds,
      units: 15,
      vnd: 45,
    });
    expect(speechCharge(1.2).units).toBe(2);
  });

  it('builds a one-unit request charge in the surface usage metric', () => {
    expect(
      requestCharge(UsageMetric.Assist, Sku.TranslateMessage, 200),
    ).toEqual({
      sku: Sku.TranslateMessage,
      metric: UsageMetric.Assist,
      units: 1,
      vnd: 34,
    });
    expect(() => requestPriceVnd(Sku.SpeechTranslate)).toThrow();
    expect(() => secondPriceVnd(Sku.LiveVision)).toThrow();
  });

  it('counts characters across parts, ignoring missing ones', () => {
    expect(totalChars('ab', undefined, null, 'cde')).toBe(5);
  });
});
