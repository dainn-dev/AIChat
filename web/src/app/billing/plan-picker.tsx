"use client";

import { useActionState, useState } from "react";
import { startCheckout } from "@/app/actions/billing";
import { initialState } from "@/app/actions/state";
import { FormMessage, SubmitButton } from "@/components/form";
import type { BillingPeriod, PaidTier, PlanPrice, Tier } from "@/lib/api";
import { formatDate, formatVnd, PERIOD_NAMES, PLANS, priceOf } from "@/lib/plans";

const RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2, max: 3 };

export function PlanPicker({
  prices,
  current,
  expiresAt,
  running,
  initialTier,
}: {
  prices: PlanPrice[];
  current: Tier;
  expiresAt: string | null;
  /** A paid plan is still running (decided on the server). */
  running: boolean;
  initialTier?: PaidTier;
}) {
  const [period, setPeriod] = useState<BillingPeriod>("month");
  const [state, action] = useActionState(startCheckout, initialState);
  const plans = PLANS.filter((p) => p.tier !== "free" && priceOf(prices, p.tier, "month"));
  const hasYear = plans.some((p) => priceOf(prices, p.tier, "year"));

  return (
    <div className="space-y-5">
      {hasYear ? (
        <div role="radiogroup" aria-label="Period" className="inline-flex rounded-xl border border-line bg-surface p-1">
          {(["month", "year"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={period === p}
              onClick={() => setPeriod(p)}
              className={`rounded-lg px-4 py-1.5 text-sm font-medium ${
                period === p ? "bg-brand text-foreground shadow-sm" : "text-muted hover:text-foreground"
              }`}
            >
              {PERIOD_NAMES[p]}
            </button>
          ))}
        </div>
      ) : null}

      <FormMessage state={state} />

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const tier = p.tier as PaidTier;
          const price = priceOf(prices, tier, period);
          const lower = running && RANK[tier] < RANK[current];
          const noEnd = running && expiresAt === null;
          const label = tier === current && running ? "Renew" : running ? "Upgrade" : `Get ${p.name}`;
          return (
            <form
              key={tier}
              action={action}
              className={`card flex flex-col ${initialTier === tier ? "border-brand ring-2 ring-brand/15" : ""}`}
            >
              <input type="hidden" name="tier" value={tier} />
              <input type="hidden" name="period" value={period} />
              <h3 className="font-semibold">{p.name}</h3>
              <p className="mt-1 text-sm text-muted">{p.tagline}</p>
              <p className="mt-4 text-2xl font-semibold">{price ? formatVnd(price.amount) : "—"}</p>
              <p className="text-sm text-muted">{PERIOD_NAMES[period]}</p>
              <div className="mt-5 flex-1" />
              {lower || noEnd || !price ? (
                <p className="text-sm text-muted">
                  {!price
                    ? `Not sold for ${PERIOD_NAMES[period]}.`
                    : noEnd
                      ? "Your plan has no end date."
                      : `Available after ${formatDate(expiresAt!)}.`}
                </p>
              ) : (
                <SubmitButton className={`btn ${initialTier === tier || tier === current ? "btn-primary" : "btn-ghost"}`} pendingText="Opening payment…">
                  {label}
                </SubmitButton>
              )}
            </form>
          );
        })}
      </div>

      <p className="text-xs text-muted">
        You pay on the PayOS page by scanning a VietQR code in your banking app. Renewing adds time to the end of your plan.
        Upgrading converts what is left of your current plan into days of the new one, at the two plans&rsquo; monthly
        prices.
      </p>
    </div>
  );
}
