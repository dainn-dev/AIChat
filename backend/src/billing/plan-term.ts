import type { BillingPeriod, PaidTier } from '../config/configuration';
import { Tier, TIER_ORDER } from '../common/tiers';

/** Historical plan prices used only to interpret legacy prepaid terms. */
export type LegacyPlanPrices = Record<
  PaidTier,
  Record<BillingPeriod, number | null>
>;

export const PAID_TIERS: readonly PaidTier[] = ['plus', 'pro', 'max'];
export const BILLING_PERIODS: readonly BillingPeriod[] = ['month', 'year'];

/** Days a purchase adds. Fixed lengths keep renewals simple to reason about. */
export const PERIOD_DAYS: Record<BillingPeriod, number> = {
  month: 30,
  year: 365,
};

const DAY_MS = 24 * 3600 * 1000;

export const isPaidTier = (v: unknown): v is PaidTier =>
  typeof v === 'string' && (PAID_TIERS as readonly string[]).includes(v);

export const tierRank = (tier: Tier | string): number =>
  TIER_ORDER.indexOf(tier as Tier);

/** The user's plan as stored: `expiresAt` null on a paid tier = no end date. */
export interface PlanState {
  tier: Tier;
  expiresAt: Date | null;
}

/** A paid plan that still runs at `now` (a plan with no end date always does). */
export function isActivePaid(state: PlanState, now: Date): boolean {
  if (state.tier === Tier.Free) return false;
  return state.expiresAt === null || state.expiresAt > now;
}

/** A tier's monthly price (the rate time converts at); null when not sold. */
function monthlyPrice(prices: LegacyPlanPrices, tier: Tier): number | null {
  return isPaidTier(tier) ? prices[tier].month : null;
}

/**
 * The plan after a paid purchase of `tier` for `days`.
 *
 * - Same plan still running: the days are added to its end date.
 * - Another plan still running: what is left of it is converted at the two
 *   plans' monthly prices into days of the new plan, so nothing paid is lost
 *   (an upgrade gets fewer extra days, a downgrade more).
 * - Otherwise, or a plan with no end date or no price: the days start now.
 */
export function planAfterPurchase(
  current: PlanState,
  purchase: { tier: PaidTier; days: number },
  prices: LegacyPlanPrices,
  now: Date,
): PlanState & { tier: Tier; expiresAt: Date } {
  let start = now.getTime();
  const running =
    isActivePaid(current, now) && current.expiresAt !== null
      ? current.expiresAt.getTime() - now.getTime()
      : 0;
  if (running > 0) {
    if ((current.tier as string) === purchase.tier) {
      start += running;
    } else {
      const from = monthlyPrice(prices, current.tier);
      const to = monthlyPrice(prices, purchase.tier as Tier);
      if (from && to) start += Math.floor((running * from) / to);
    }
  }
  return {
    tier: purchase.tier as Tier,
    expiresAt: new Date(start + purchase.days * DAY_MS),
  };
}

/**
 * Moves one user whose paid plan has lapsed back to `free`; true if it did.
 * Conditional in SQL, so a payment landing at the same moment (which locks
 * the row and moves the end date) wins. Used wherever the tier is read for a
 * token or a page, between the hourly sweeps.
 */
export async function expirePlanIfDue(
  db: { query(sql: string, params?: unknown[]): Promise<unknown> },
  user: { id: string; tier: Tier; tierExpiresAt: Date | null },
  now = new Date(),
): Promise<boolean> {
  if (user.tier === Tier.Free || !user.tierExpiresAt) return false;
  if (user.tierExpiresAt > now) return false;
  const [, count] = (await db.query(
    `UPDATE users SET tier = 'free', tier_expires_at = NULL, updated_at = now()
     WHERE id = $1 AND tier_expires_at <= now()`,
    [user.id],
  )) as [unknown, number];
  return count > 0;
}
