import Link from "next/link";
import type { PlanPrice } from "@/lib/api";
import { formatVnd, PLANS, priceOf } from "@/lib/plans";

export function PricingTable({ prices }: { prices: PlanPrice[] | null }) {
  return (
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
      {PLANS.map((p) => {
        const free = p.tier === "free";
        const month = priceOf(prices, p.tier, "month");
        const year = priceOf(prices, p.tier, "year");
        return (
          <div
            key={p.tier}
            className={`card flex flex-col ${p.highlight ? "border-brand ring-2 ring-brand/15" : ""}`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">{p.name}</h3>
              {p.highlight ? (
                <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand-strong">Popular</span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-muted">{p.tagline}</p>
            <p className="mt-5 text-3xl font-semibold tracking-tight">
              {free ? "Free" : month ? formatVnd(month.amount) : "—"}
              {!free && month ? <span className="text-base font-normal text-muted"> / month</span> : null}
            </p>
            <p className="mt-1 h-5 text-sm text-muted">
              {year ? `or ${formatVnd(year.amount)} for 12 months` : null}
            </p>
            <ul className="mt-5 flex-1 space-y-2.5 text-sm">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2.5">
                  <span aria-hidden className="mt-0.5 text-brand">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <Link
              href={free ? "/signup" : `/billing?plan=${p.tier}`}
              className={`btn mt-7 ${p.highlight ? "btn-primary" : "btn-ghost"}`}
            >
              {free ? "Start free" : `Get ${p.name}`}
            </Link>
          </div>
        );
      })}
    </div>
  );
}
