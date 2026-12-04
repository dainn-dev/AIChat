"use server";

import { redirect } from "next/navigation";
import { api, ApiError, type Order } from "@/lib/api";
import { requireToken } from "@/lib/auth";
import type { FormState } from "./state";

/** Starts a wallet top-up checkout and redirects to the PayOS payment page. */
export async function startCheckout(_: FormState, form: FormData): Promise<FormState> {
  const amount = Number(form.get("amount"));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { error: "Enter a valid top-up amount." };
  }

  const token = await requireToken();
  let url: string;
  try {
    const result = await api<{ checkout_url: string }>("/v1/billing/checkout", {
      token,
      body: { amount },
    });
    url = result.checkout_url;
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) redirect("/login?next=/billing");
      return { error: error.message };
    }
    throw error;
  }

  try {
    const target = new URL(url);
    if (target.protocol !== "https:" && target.protocol !== "http:") throw new Error();
  } catch {
    return { error: "The payment page is unavailable. Try again." };
  }
  redirect(url);
}

/** One owner-scoped order, reconciled with PayOS while still pending. */
export async function getOrder(orderCode: number): Promise<Order | null> {
  const token = await requireToken();
  try {
    return await api<Order>(`/v1/billing/orders/${orderCode}`, { token });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.status === 401) redirect(`/login?next=/billing/orders/${orderCode}`);
    return null;
  }
}
