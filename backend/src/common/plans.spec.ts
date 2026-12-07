import {
  assertFeature,
  cheapestTierWith,
  Feature,
  hasFeature,
  UpgradeRequiredException,
} from './plans';
import { Tier } from './tiers';

describe('plans', () => {
  it('gives each plan the features of the published table', () => {
    expect(hasFeature(Tier.Free, Feature.AutoTranslate)).toBe(false);
    expect(hasFeature(Tier.Plus, Feature.AutoTranslate)).toBe(true);
    expect(hasFeature(Tier.Plus, Feature.VoiceTranslate)).toBe(false);
    expect(hasFeature(Tier.Pro, Feature.VoiceTranslate)).toBe(true);
    expect(hasFeature(Tier.Pro, Feature.ByoKey)).toBe(false);
    expect(hasFeature(Tier.Max, Feature.ByoKey)).toBe(true);
  });

  it('never takes a feature away on an upgrade', () => {
    const order = [Tier.Free, Tier.Plus, Tier.Pro, Tier.Max];
    for (const f of Object.values(Feature)) {
      const has = order.map((t) => hasFeature(t, f));
      expect(has).toEqual([...has].sort((a, b) => Number(a) - Number(b)));
    }
  });

  it('names the cheapest plan to upgrade to', () => {
    expect(cheapestTierWith(Feature.Copilot)).toBe(Tier.Plus);
    expect(cheapestTierWith(Feature.ByoKey)).toBe(Tier.Max);
    try {
      assertFeature(Tier.Free, Feature.AutoTranslate);
      fail('expected UpgradeRequiredException');
    } catch (err) {
      expect(err).toBeInstanceOf(UpgradeRequiredException);
      expect((err as UpgradeRequiredException).getStatus()).toBe(403);
      expect((err as UpgradeRequiredException).getResponse()).toMatchObject({
        code: 'UPGRADE_REQUIRED',
        details: { feature: 'auto_translate', required_tier: 'plus' },
      });
    }
  });

  it('treats an unknown tier as having no features', () => {
    expect(hasFeature('gold' as Tier, Feature.Copilot)).toBe(false);
  });
});
