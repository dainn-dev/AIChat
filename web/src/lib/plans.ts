import type { BillingPeriod, Metric, PlanPrice, Tier } from "./api";

/**
 * What each plan includes, as the backend enforces it (backend
 * `src/common/plans.ts` and the plan defaults in `configuration.ts`).
 * The live limits come from `GET /me`, the prices from
 * `GET /v1/billing/plans`; this table is the copy around them.
 */
export interface Plan {
  tier: Tier;
  name: string;
  tagline: string;
  features: string[];
  highlight?: boolean;
}

export const PLANS: Plan[] = [
  {
    tier: "free",
    name: "Free",
    tagline: "Try Chippi in your chats",
    features: [
      "30 translations, rewrites and replies a day",
      "30 minutes of live subtitles a month",
      "Session summaries",
    ],
  },
  {
    tier: "plus",
    name: "Plus",
    tagline: "For everyday chats and meetings",
    features: [
      "500 assists a day",
      "Auto-translate as you type",
      "Meeting copilot: suggestions, hints, minutes",
      "Screen reading: 20 a day",
      "10 hours of live subtitles a month",
    ],
    highlight: true,
  },
  {
    tier: "pro",
    name: "Pro",
    tagline: "For heavy, multilingual work",
    features: [
      "Unlimited assists and copilot (fair use)",
      "Our best models",
      "Screen reading: 200 a day",
      "40 hours of live subtitles a month",
      "Voice translation in calls",
    ],
  },
  {
    tier: "max",
    name: "Max",
    tagline: "Pro, with your own keys and room to spare",
    features: [
      "Everything in Pro",
      "Use your own AI and speech API keys",
      "Screen reading: 500 a day",
      "100 hours of live subtitles a month",
    ],
  },
];

export const TIER_NAMES: Record<Tier, string> = { free: "Free", plus: "Plus", pro: "Pro", max: "Max" };

/** Meters shown on the dashboard, in order. */
export const METERS: { metric: Metric; label: string; unit: "count" | "minutes" }[] = [
  { metric: "assist", label: "Assists (translate, rewrite, reply)", unit: "count" },
  { metric: "copilot", label: "Copilot", unit: "count" },
  { metric: "vision", label: "Screen reading", unit: "count" },
  { metric: "stt_seconds", label: "Live subtitles", unit: "minutes" },
];

export const formatVnd = (n: number) => `${n.toLocaleString("vi-VN")}₫`;

export const PERIOD_NAMES: Record<BillingPeriod, string> = { month: "1 month", year: "12 months" };

/** The price of a plan for a period, from the backend's list. */
export const priceOf = (prices: PlanPrice[] | null | undefined, tier: Tier, period: BillingPeriod) =>
  prices?.find((p) => p.tier === tier && p.period === period) ?? null;

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
