/**
 * Subscription tiers (DAI-124 §1, epic DAI-119; extension plans).
 *
 *   Free → small daily quotas, fast model
 *   Plus → larger quotas, auto-translate, copilot, screen reading
 *   Pro  → unlimited chat tools (bounded by the daily spend cap), voice translation
 *   Max  → Pro, plus the option to bring your own LLM / speech keys
 *
 * Per-tier limits live in config (`usage.<tier>`) and are owned by
 * `UsageService`; per-tier features live in `plans.ts`. Stored in the
 * `user_tier` Postgres enum: keep these strings stable.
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
