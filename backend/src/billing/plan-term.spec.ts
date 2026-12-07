import { Tier } from '../common/tiers';
import { expirePlanIfDue, isActivePaid, planAfterPurchase } from './plan-term';

const DAY = 24 * 3600 * 1000;
const prices = {
  plus: { month: 100_000, year: 1_000_000 },
  pro: { month: 250_000, year: null },
  max: { month: null, year: null },
};
const now = new Date('2026-12-01T00:00:00Z');
const inDays = (d: number) => new Date(now.getTime() + d * DAY);

describe('planAfterPurchase', () => {
  it('starts now from free or from a lapsed plan', () => {
    expect(
      planAfterPurchase(
        { tier: Tier.Free, expiresAt: null },
        { tier: 'plus', days: 30 },
        prices,
        now,
      ),
    ).toEqual({ tier: 'plus', expiresAt: inDays(30) });
    expect(
      planAfterPurchase(
        { tier: Tier.Plus, expiresAt: inDays(-3) },
        { tier: 'plus', days: 30 },
        prices,
        now,
      ).expiresAt,
    ).toEqual(inDays(30));
  });

  it('adds a renewal to the end of the running plan', () => {
    expect(
      planAfterPurchase(
        { tier: Tier.Plus, expiresAt: inDays(10) },
        { tier: 'plus', days: 365 },
        prices,
        now,
      ).expiresAt,
    ).toEqual(inDays(375));
  });

  it('converts what is left of another plan at the monthly prices', () => {
    // 25 days of Plus (100k/30d) are worth 10 days of Pro (250k/30d).
    expect(
      planAfterPurchase(
        { tier: Tier.Plus, expiresAt: inDays(25) },
        { tier: 'pro', days: 30 },
        prices,
        now,
      ),
    ).toEqual({ tier: 'pro', expiresAt: inDays(40) });
    // No price for the running plan: nothing to convert.
    expect(
      planAfterPurchase(
        { tier: Tier.Max, expiresAt: inDays(25) },
        { tier: 'pro', days: 30 },
        prices,
        now,
      ).expiresAt,
    ).toEqual(inDays(30));
  });

  it('treats a paid plan without an end date as running', () => {
    expect(isActivePaid({ tier: Tier.Pro, expiresAt: null }, now)).toBe(true);
    expect(isActivePaid({ tier: Tier.Free, expiresAt: inDays(5) }, now)).toBe(
      false,
    );
    expect(isActivePaid({ tier: Tier.Pro, expiresAt: now }, now)).toBe(false);
  });
});

describe('expirePlanIfDue', () => {
  it('downgrades only a lapsed paid plan, conditionally in SQL', async () => {
    const db = { query: jest.fn().mockResolvedValue([[], 1]) };
    const user = (tier: Tier, expiresAt: Date | null) => ({
      id: 'u1',
      tier,
      tierExpiresAt: expiresAt,
    });

    expect(await expirePlanIfDue(db, user(Tier.Pro, null), now)).toBe(false);
    expect(await expirePlanIfDue(db, user(Tier.Pro, inDays(1)), now)).toBe(
      false,
    );
    expect(await expirePlanIfDue(db, user(Tier.Free, inDays(-1)), now)).toBe(
      false,
    );
    expect(db.query).not.toHaveBeenCalled();

    expect(await expirePlanIfDue(db, user(Tier.Pro, inDays(-1)), now)).toBe(
      true,
    );
    expect(db.query.mock.calls[0][0]).toMatch(
      /WHERE id = \$1 AND tier_expires_at <= now\(\)/,
    );

    db.query.mockResolvedValue([[], 0]); // a payment moved the end date first
    expect(await expirePlanIfDue(db, user(Tier.Pro, inDays(-1)), now)).toBe(
      false,
    );
  });
});
