"use client";

import { useActionState, useMemo, useState } from "react";
import { startCheckout } from "@/app/actions/billing";
import { initialState } from "@/app/actions/state";
import { FormMessage, SubmitButton } from "@/components/form";
import { formatVnd } from "@/lib/plans";

function nearestAllowed(target: number, min: number, max: number, step: number): number {
  const aligned = min + Math.max(0, Math.round((target - min) / step)) * step;
  return Math.min(max, Math.max(min, aligned));
}

export function TopupForm({
  min,
  max,
  step,
}: {
  min: number;
  max: number;
  step: number;
}) {
  const initial = nearestAllowed(100_000, min, max, step);
  const [amount, setAmount] = useState(String(initial));
  const [state, action] = useActionState(startCheckout, initialState);
  const suggestions = useMemo(
    () =>
      [...new Set([50_000, 100_000, 200_000, 500_000].map((value) => nearestAllowed(value, min, max, step)))].filter(
        (value) => value >= min && value <= max,
      ),
    [min, max, step],
  );

  return (
    <form action={action} className="card max-w-xl space-y-5">
      <div>
        <label htmlFor="topup-amount" className="text-sm font-medium">
          Amount to add
        </label>
        <div className="mt-2 flex items-center rounded-xl border border-line bg-background px-4 focus-within:border-brand">
          <input
            id="topup-amount"
            name="amount"
            type="number"
            inputMode="numeric"
            required
            min={min}
            max={max}
            step={step}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="min-w-0 flex-1 bg-transparent py-3 text-xl font-semibold outline-none"
          />
          <span className="ml-3 text-sm font-medium text-muted">VND</span>
        </div>
        <p className="mt-2 text-xs text-muted">
          From {formatVnd(min)} to {formatVnd(max)}, in {formatVnd(step)} increments.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" aria-label="Suggested amounts">
        {suggestions.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setAmount(String(value))}
            className={`rounded-lg border px-3 py-1.5 text-sm ${
              amount === String(value)
                ? "border-brand bg-brand-soft text-brand-strong"
                : "border-line text-muted hover:text-foreground"
            }`}
          >
            {formatVnd(value)}
          </button>
        ))}
      </div>

      <FormMessage state={state} />
      <SubmitButton className="btn btn-primary" pendingText="Opening payment…">
        Continue to PayOS
      </SubmitButton>
      <p className="text-xs text-muted">
        Pay once with VietQR in your banking app. The confirmed amount is added to your wallet; there is no subscription or automatic renewal.
      </p>
    </form>
  );
}
