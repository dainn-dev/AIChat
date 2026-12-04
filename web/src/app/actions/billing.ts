"use server";

import { redirect } from "next/navigation";
import { api, ApiError, type BillingPeriod, type Order, type PaidTier, type Tokens } from "@/lib/api";
import { requireToken } from "@/lib/auth";
import { refreshToken, setSession } from "@/lib/session";
import type { FormState } from "./state";

const TIERS: PaidTier[] = ["plus", "pro", "max"];
const PERIODS: BillingPeriod[] = ["month", "year"];

/** Starts a checkout and sends the browser to the PayOS payment page. */
export async function startCheckout(_: FormState, form: FormData): Promise<FormState> {
  const tier = String(form.get("tier")) as PaidTier;
  const period = String(form.get("period")) as BillingPeriod;
  if (!TIERS.includes(tier) || !PERIODS.includes(period)) return { error: "Pick a plan." };
  const token = await requireToken();
  let url: string;
  try {
    const res = await api<{ checkout_url: string }>("/v1/billing/checkout", { token, body: { tier, period } });
    url = res.checkout_url;
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) redirect("/login?next=/billing");
      return { error: err.message };
    }
    throw err;
  }
  if (!/^https?:\/\//.test(url)) return { error: "The payment page is unavailable. Try again." };
  redirect(url);
}

/** One order, checked with PayOS by the backend while it is pending. */
export async function getOrder(orderCode: number): Promise<Order | null> {
  const token = await requireToken();
  try {
    return await api<Order>(`/v1/billing/orders/${orderCode}`, { token });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 401) redirect(`/login?next=/billing/orders/${orderCode}`);
    return null;
  }
}

/**
 * Rotates the session after a payment so the access token carries the new
 * plan at once (it would otherwise within the token's lifetime).
 */
export async function syncSession(): Promise<void> {
  const token = await refreshToken();
  if (!token) return;
  try {
    await setSession(await api<Tokens>("/auth/refresh", { body: { refresh_token: token } }));
  } catch {
    // The proxy refreshes before the token expires anyway.
  }
}
