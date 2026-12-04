import type { Metadata } from "next";
import Link from "next/link";
import { api, type BillingOverview, type Order, type PaidTier } from "@/lib/api";
import { requireToken } from "@/lib/auth";
import { getPlanPrices } from "@/lib/billing";
import { formatDate, formatVnd, PERIOD_NAMES, TIER_NAMES } from "@/lib/plans";
import { PlanPicker } from "./plan-picker";

export const metadata: Metadata = { title: "Billing" };

const STATUS: Record<Order["status"], { label: string; className: string }> = {
  paid: { label: "Paid", className: "bg-ok/10 text-ok" },
  pending: { label: "Awaiting payment", className: "bg-brand-soft text-brand-strong" },
  cancelled: { label: "Cancelled", className: "bg-line/60 text-muted" },
  expired: { label: "Expired", className: "bg-line/60 text-muted" },
};

export default async function BillingPage({ searchParams }: PageProps<"/billing">) {
  const token = await requireToken();
  const [{ plan }, overview, prices] = await Promise.all([
    searchParams,
    api<BillingOverview>("/v1/billing", { token }),
    getPlanPrices(),
  ]);
  // The backend moves a lapsed plan back to free before answering.
  const paid = overview.tier !== "free";
  const wanted = (["plus", "pro", "max"] as const).find((t) => t === plan) as PaidTier | undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-5 py-10">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Billing</h1>
        <p className="mt-1 text-sm text-muted">Pay once by bank transfer for a month or a year. Nothing renews by itself.</p>
      </div>

      <section className="card flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-muted">Current plan</p>
          <p className="text-2xl font-semibold">{TIER_NAMES[overview.tier]}</p>
        </div>
        <p className="text-sm text-muted">
          {!paid
            ? "Free forever. Upgrade any time."
            : overview.tier_expires_at
              ? `Runs until ${formatDate(overview.tier_expires_at)}. Pay again to add time.`
              : "No end date."}
        </p>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">{paid ? "Renew or upgrade" : "Upgrade"}</h2>
        {prices?.enabled === false || !prices ? (
          <p className="card text-sm text-muted">
            Payments are not available right now. Please try again later.
          </p>
        ) : (
          <PlanPicker
            prices={prices.plans}
            current={overview.tier}
            expiresAt={overview.tier_expires_at}
            running={paid}
            initialTier={wanted}
          />
        )}
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Payments</h2>
        {overview.orders.length === 0 ? (
          <p className="text-sm text-muted">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="hidden px-3 py-3 sm:px-5 font-medium sm:table-cell">Date</th>
                  <th className="px-3 py-3 font-medium sm:px-5">Plan</th>
                  <th className="px-3 py-3 font-medium sm:px-5">Amount</th>
                  <th className="px-3 py-3 font-medium sm:px-5">Status</th>
                  <th className="px-3 py-3 font-medium sm:px-5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {overview.orders.map((o) => (
                  <tr key={o.order_code} className="border-b border-line/60 last:border-0">
                    <td className="hidden whitespace-nowrap px-3 py-3 sm:px-5 sm:table-cell">{formatDate(o.created_at)}</td>
                    <td className="whitespace-nowrap px-3 py-3 sm:px-5">
                      {TIER_NAMES[o.tier]} · {PERIOD_NAMES[o.period]}
                      <span className="block text-xs text-muted">
                        #{o.order_code}
                        <span className="sm:hidden"> · {formatDate(o.created_at)}</span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 sm:px-5">{formatVnd(o.amount)}</td>
                    <td className="px-3 py-3 sm:px-5">
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[o.status].className}`}>
                        {STATUS[o.status].label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 sm:px-5 text-right">
                      {o.checkout_url ? (
                        <a href={o.checkout_url} className="link">
                          Continue payment
                        </a>
                      ) : (
                        <Link href={`/billing/orders/${o.order_code}`} className="link">
                          Details
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
