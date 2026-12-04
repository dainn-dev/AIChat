import "server-only";

/** An error from the backend, in its `{ error: { code, message } }` envelope. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const BASE = (process.env.BACKEND_URL ?? "http://localhost:3000").replace(/\/+$/, "");

/**
 * Calls the backend from the server. `token` is the user's access token.
 * Throws {@link ApiError}; network failures become `NETWORK_ERROR` (503).
 */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(503, "NETWORK_ERROR", "The service is unreachable. Try again in a moment.");
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; details?: unknown } }
    | null;
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(res.status, e?.code ?? "ERROR", e?.message ?? "Something went wrong.", e?.details);
  }
  return body as T;
}

// ── Backend shapes the portal uses ──────────────────────────

export type Tier = "free" | "plus" | "pro" | "max";

export interface PublicUser {
  id: string;
  email: string;
  display_name: string | null;
  tier: Tier;
  /** When a paid plan ends; null on free or a plan with no end date. */
  tier_expires_at: string | null;
  created_at: string;
  email_verified: boolean;
  has_password: boolean;
  google_linked: boolean;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
}

export interface MetricUsage {
  used: number;
  limit: number | null;
  period: "day" | "month";
}

export type Metric = "reply" | "screenshot" | "assist" | "copilot" | "vision" | "stt_seconds" | "tts_chars";

export interface Me {
  user: PublicUser;
  tier: Tier;
  usage: { metrics: Partial<Record<Metric, MetricUsage>> };
  settings: { memory_opt_in: boolean; training_opt_in: boolean };
}

export interface SessionView {
  id: string;
  client: "web" | "extension" | "mobile" | null;
  created_at: string;
  expires_at: string;
}

export type PaidTier = Exclude<Tier, "free">;
export type BillingPeriod = "month" | "year";

export interface PlanPrice {
  tier: PaidTier;
  period: BillingPeriod;
  days: number;
  /** VND. */
  amount: number;
}

export interface PlanPrices {
  currency: "VND";
  /** False when payments are switched off on the server. */
  enabled: boolean;
  plans: PlanPrice[];
}

export type OrderStatus = "pending" | "paid" | "cancelled" | "expired";

export interface Order {
  order_code: number;
  tier: PaidTier;
  period: BillingPeriod;
  days: number;
  amount: number;
  status: OrderStatus;
  created_at: string;
  paid_at: string | null;
  plan_expires_at: string | null;
  checkout_url: string | null;
}

export interface BillingOverview {
  tier: Tier;
  tier_expires_at: string | null;
  orders: Order[];
}
