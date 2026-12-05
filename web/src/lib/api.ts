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

const BASE = (process.env.BACKEND_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);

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
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(
      503,
      "NETWORK_ERROR",
      "The service is unreachable. Try again in a moment.",
    );
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: unknown };
  } | null;
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(
      res.status,
      e?.code ?? "ERROR",
      e?.message ?? "Something went wrong.",
      e?.details,
    );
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
  limit: null;
  period: "day" | "month";
}

export type Metric =
  | "reply"
  | "screenshot"
  | "assist"
  | "copilot"
  | "vision"
  | "stt_seconds"
  | "tts_chars";

export interface WalletBalance {
  currency: "VND";
  balance_vnd: number;
}

export interface Me {
  user: PublicUser;
  tier: Tier;
  usage: {
    wallet: WalletBalance;
    metrics: Partial<Record<Metric, MetricUsage>>;
    last_charge_vnd?: number;
  };
  settings: { memory_opt_in: boolean; training_opt_in: boolean };
}

export interface SessionView {
  id: string;
  client: "web" | "extension" | "mobile" | null;
  created_at: string;
  expires_at: string;
}

/** A priced operation (backend `src/wallet/price-book.ts`). */
export type Sku =
  | "translate.message"
  | "write.edit"
  | "write.expand"
  | "write.compose"
  | "reply.suggest"
  | "assistant.chat"
  | "text.summarize"
  | "chat.analyze"
  | "live.subtitle_line"
  | "live.summary"
  | "live.suggest"
  | "live.hints"
  | "live.review"
  | "live.vision"
  | "speech.transcribe"
  | "speech.translate";

export interface WalletPrice {
  sku: Sku;
  /** `request`: one charge per call; `second`: per second of audio. */
  unit: "request" | "second";
  base_vnd: number;
  /** Cost-plus formula dimensions used for final settlement estimates. */
  min_fee_vnd: number;
  input_vnd_per_1k: number;
  output_vnd_per_1k: number;
  vnd_per_second: number;
  vnd_per_image: number;
}

export interface WalletBillingConfig {
  currency: "VND";
  enabled: boolean;
  min_topup_vnd: number;
  max_topup_vnd: number;
  topup_step_vnd: number;
  price_book_version: string;
  min_charge_vnd: number;
  prices: WalletPrice[];
}

export type OrderStatus = "pending" | "paid" | "cancelled" | "expired";

export interface Order {
  order_code: number;
  amount_vnd: number;
  status: OrderStatus;
  created_at: string;
  paid_at: string | null;
  checkout_url: string | null;
}

export type WalletLedgerReason =
  | "topup"
  | "charge"
  | "refund"
  | "admin"
  | "migration";

export interface WalletLedgerEntry {
  id: string;
  delta_vnd: number;
  balance_after_vnd: number;
  reason: WalletLedgerReason;
  sku: Sku | null;
  metric: Metric | null;
  units: number | null;
  order_code: number | null;
  note: string | null;
  created_at: string;
}

export interface UsageHistoryItem {
  id: string;
  sku: Sku;
  surface: string;
  status: "held" | "settled" | "released" | "expired";
  charged_vnd: number;
  size: { chars?: number; seconds?: number; images?: number };
  created_at: string;
  settled_at: string | null;
}

export interface UsageHistoryPage {
  items: UsageHistoryItem[];
  next_cursor: string | null;
  totals: { charged_vnd: number };
}

export interface UsageHistoryDetail extends UsageHistoryItem {
  input_tokens: number;
  output_tokens: number;
  provider_calls: number;
  price_version: string;
}

export interface BillingOverview extends WalletBillingConfig {
  balance_vnd: number;
  orders: Order[];
  transactions: WalletLedgerEntry[];
}
