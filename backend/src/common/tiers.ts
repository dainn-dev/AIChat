/**
 * Legacy account tiers (DAI-124 §1, epic DAI-119).
 *
 * Wallet billing no longer uses tiers for quotas, sales or feature access.
 * They remain in JWTs, historical payment records and the `user_tier` Postgres
 * enum for wire/database compatibility; keep these strings stable. Backend
 * model selection may still use per-tier model configuration during migration.
 */
export enum Tier {
  Free = 'free',
  Plus = 'plus',
  Pro = 'pro',
  Max = 'max',
}

/** Cheapest first: the order upgrades go in. */
export const TIER_ORDER: readonly Tier[] = [
  Tier.Free,
  Tier.Plus,
  Tier.Pro,
  Tier.Max,
];

export const isTier = (v: unknown): v is Tier =>
  typeof v === 'string' && (TIER_ORDER as readonly string[]).includes(v);
