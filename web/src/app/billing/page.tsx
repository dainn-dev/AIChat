import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  api,
  ApiError,
  type BillingOverview,
  type Order,
  type UsageHistoryPage,
  type WalletLedgerEntry,
} from "@/lib/api";
import { requireToken } from "@/lib/auth";
import { PriceList } from "@/components/price-list";
import {
  formatDate,
  formatVnd,
  METRIC_DETAILS,
  SKU_DETAILS,
} from "@/lib/plans";
import { TopupForm } from "./plan-picker";

export const metadata: Metadata = { title: "Wallet" };

const STATUS: Record<Order["status"], { label: string; className: string }> = {
  paid: { label: "Paid", className: "bg-ok/10 text-ok" },
  pending: {
    label: "Awaiting payment",
    className: "bg-brand-soft text-brand-strong",
  },
  cancelled: { label: "Cancelled", className: "bg-line/60 text-muted" },
  expired: { label: "Expired", className: "bg-line/60 text-muted" },
};

const REASON: Record<WalletLedgerEntry["reason"], string> = {
  topup: "Wallet top-up",
  charge: "Usage charge",
  refund: "Refund",
  admin: "Balance adjustment",
  migration: "Migrated balance",
};

export default async function BillingPage({
  searchParams,
}: PageProps<"/billing">) {
  const token = await requireToken();
  const params = await searchParams;
  const query = new URLSearchParams();
  if (typeof params.sku === "string") query.set("sku", params.sku);
  if (typeof params.from === "string") query.set("from", params.from);
  if (typeof params.to === "string") query.set("to", params.to);
  const [overview, usage] = await Promise.all([
    api<BillingOverview>("/v1/billing", { token }),
    api<UsageHistoryPage>(`/v1/billing/usage?${query}`, { token }),
  ]).catch((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) redirect("/login?next=/billing");
    throw err;
  });

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-5 py-10">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Wallet</h1>
        <p className="mt-1 text-sm text-muted">
          Add any supported amount, then pay only for what you use. No
          subscription and no automatic renewal.
        </p>
      </div>

      <section className="card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-muted">Available balance</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">
            {formatVnd(overview.balance_vnd)}
          </p>
        </div>
        <p className="max-w-md text-sm text-muted">
          A charge is reserved before an AI or speech request and automatically
          returned if that request fails.
        </p>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Add funds</h2>
        {!overview.enabled ? (
          <p className="card text-sm text-muted">
            Payments are not available right now. Please try again later.
          </p>
        ) : (
          <TopupForm
            min={overview.min_topup_vnd}
            max={overview.max_topup_vnd}
            step={overview.topup_step_vnd}
          />
        )}
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Transparent usage prices</h2>
        <p className="mb-4 text-sm text-muted">
          Each successful use deducts the amount below; characters are counted
          in started blocks and every use costs at least{" "}
          {formatVnd(overview.min_charge_vnd)}.
        </p>
        <PriceList prices={overview.prices} />
        <p className="mt-3 text-sm text-muted">
          Example: a 200-character translation is usually about {formatVnd(34)}{" "}
          before actual token settlement; the final charge can be lower but
          never exceeds the reserved amount.
        </p>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Usage activity</h2>
        <p className="mb-4 text-sm text-muted">
          Total charged in this view: {formatVnd(usage.totals.charged_vnd)}.
          Request content and provider costs are never shown here.
        </p>
        <form className="mb-4 flex flex-wrap gap-3" action="/billing">
          <select
            name="sku"
            defaultValue={typeof params.sku === "string" ? params.sku : ""}
            className="input"
          >
            <option value="">All activities</option>
            {overview.prices.map((price) => (
              <option key={price.sku} value={price.sku}>
                {SKU_DETAILS[price.sku].label}
              </option>
            ))}
          </select>
          <label className="text-sm text-muted">
            From{" "}
            <input
              className="input"
              type="date"
              name="from"
              defaultValue={typeof params.from === "string" ? params.from : ""}
            />
          </label>
          <label className="text-sm text-muted">
            To{" "}
            <input
              className="input"
              type="date"
              name="to"
              defaultValue={typeof params.to === "string" ? params.to : ""}
            />
          </label>
          <button className="button" type="submit">
            Filter
          </button>
        </form>
        {usage.items.length === 0 ? (
          <p className="text-sm text-muted">No usage in this period.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="px-3 py-3 font-medium sm:px-5">Activity</th>
                  <th className="hidden px-3 py-3 font-medium sm:table-cell sm:px-5">
                    Date
                  </th>
                  <th className="px-3 py-3 font-medium">Size</th>
                  <th className="px-3 py-3 text-right font-medium sm:px-5">
                    Charged
                  </th>
                  <th className="px-3 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {usage.items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b border-line/60 last:border-0"
                  >
                    <td className="px-3 py-3 sm:px-5">
                      {SKU_DETAILS[item.sku]?.label ?? item.sku}
                      <span className="block text-xs text-muted">
                        {item.surface}
                      </span>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell sm:px-5">
                      {formatDate(item.created_at)}
                    </td>
                    <td className="px-3 py-3 text-muted">
                      {item.size.chars
                        ? `${item.size.chars.toLocaleString()} chars`
                        : ""}
                      {item.size.seconds ? `${item.size.seconds}s` : ""}
                      {item.size.images ? `${item.size.images} image(s)` : ""}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-medium sm:px-5">
                      {formatVnd(item.charged_vnd)}
                    </td>
                    <td className="px-3 py-3 capitalize">{item.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Top-up payments</h2>
        {overview.orders.length === 0 ? (
          <p className="text-sm text-muted">No top-up payments yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="hidden px-3 py-3 font-medium sm:table-cell sm:px-5">
                    Date
                  </th>
                  <th className="px-3 py-3 font-medium sm:px-5">Order</th>
                  <th className="px-3 py-3 font-medium sm:px-5">Amount</th>
                  <th className="px-3 py-3 font-medium sm:px-5">Status</th>
                  <th className="px-3 py-3 font-medium sm:px-5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {overview.orders.map((order) => (
                  <tr
                    key={order.order_code}
                    className="border-b border-line/60 last:border-0"
                  >
                    <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell sm:px-5">
                      {formatDate(order.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 sm:px-5">
                      #{order.order_code}
                      <span className="block text-xs text-muted sm:hidden">
                        {formatDate(order.created_at)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-medium sm:px-5">
                      {formatVnd(order.amount_vnd)}
                    </td>
                    <td className="px-3 py-3 sm:px-5">
                      <span
                        className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[order.status].className}`}
                      >
                        {STATUS[order.status].label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right sm:px-5">
                      {order.checkout_url ? (
                        <a href={order.checkout_url} className="link">
                          Continue payment
                        </a>
                      ) : (
                        <Link
                          href={`/billing/orders/${order.order_code}`}
                          className="link"
                        >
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

      <section>
        <h2 className="mb-4 text-lg font-semibold">Wallet activity</h2>
        {overview.transactions.length === 0 ? (
          <p className="text-sm text-muted">No wallet activity yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="px-3 py-3 font-medium sm:px-5">Activity</th>
                  <th className="hidden px-3 py-3 font-medium sm:table-cell sm:px-5">
                    Date
                  </th>
                  <th className="px-3 py-3 text-right font-medium sm:px-5">
                    Change
                  </th>
                  <th className="hidden px-3 py-3 text-right font-medium md:table-cell sm:px-5">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                {overview.transactions.map((entry) => (
                  <tr
                    key={entry.id}
                    className="border-b border-line/60 last:border-0"
                  >
                    <td className="px-3 py-3 sm:px-5">
                      {REASON[entry.reason]}
                      {entry.sku && SKU_DETAILS[entry.sku] ? (
                        <span className="block text-xs text-muted">
                          {SKU_DETAILS[entry.sku].label}
                          {entry.sku.startsWith("speech.") && entry.units
                            ? ` · ${entry.units} s`
                            : ""}
                        </span>
                      ) : entry.metric ? (
                        <span className="block text-xs text-muted">
                          {METRIC_DETAILS[entry.metric].label}
                        </span>
                      ) : null}
                      <span className="block text-xs text-muted sm:hidden">
                        {formatDate(entry.created_at)}
                      </span>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell sm:px-5">
                      {formatDate(entry.created_at)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums sm:px-5 ${entry.delta_vnd > 0 ? "text-ok" : ""}`}
                    >
                      {entry.delta_vnd > 0 ? "+" : ""}
                      {formatVnd(entry.delta_vnd)}
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-3 text-right tabular-nums md:table-cell sm:px-5">
                      {formatVnd(entry.balance_after_vnd)}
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
