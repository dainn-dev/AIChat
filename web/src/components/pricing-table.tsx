import Link from "next/link";
import type { WalletBillingConfig } from "@/lib/api";
import { formatVnd } from "@/lib/plans";
import { PriceList } from "./price-list";

export function PricingTable({ config }: { config: WalletBillingConfig | null }) {
  return (
    <div className="space-y-6">
      <div className="card mx-auto max-w-3xl border-brand ring-2 ring-brand/15">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand-strong">
              Pay as you go
            </span>
            <h3 className="mt-3 text-2xl font-semibold">One wallet, every Chippi tool</h3>
            <p className="mt-2 text-muted">
              Add funds when you need them. Each successful action deducts its published price, sized by the text you send; failed provider requests are refunded automatically.
            </p>
            <ul className="mt-5 grid gap-2 text-sm sm:grid-cols-2">
              {[
                "No subscription",
                "No expiration or renewal",
                "All features available",
                "Transparent VND prices",
              ].map((feature) => (
                <li key={feature} className="flex gap-2.5">
                  <span aria-hidden className="text-brand">✓</span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>
          <Link href="/signup" className="btn btn-primary justify-center px-6 py-3">
            Create an account
          </Link>
        </div>
      </div>

      {config ? (
        <div>
          <PriceList prices={config.prices} />
          <p className="mt-4 text-center text-sm text-muted">
            Characters are counted in started blocks; every use costs at least {formatVnd(config.min_charge_vnd)}. Top up from{" "}
            {formatVnd(config.min_topup_vnd)} to {formatVnd(config.max_topup_vnd)} with PayOS VietQR.
          </p>
        </div>
      ) : (
        <p className="card text-center text-sm text-muted">Live prices are temporarily unavailable. Try again shortly.</p>
      )}
    </div>
  );
}
