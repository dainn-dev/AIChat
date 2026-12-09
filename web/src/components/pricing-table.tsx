import Link from "next/link";
import type { WalletBillingConfig } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { marketingCopy } from "@/lib/marketing-copy";
import { formatVnd } from "@/lib/plans";
import { PriceList } from "./price-list";

export function PricingTable({ config, locale }: { config: WalletBillingConfig | null; locale: Locale }) {
  const copy = marketingCopy[locale];
  return (
    <div className="space-y-6">
      <div className="card mx-auto max-w-3xl border-brand ring-2 ring-brand/15">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand-strong">
              {copy.payg}
            </span>
            <h3 className="mt-3 text-2xl font-semibold">{copy.walletTitle}</h3>
            <p className="mt-2 text-muted">
              {copy.walletIntro}
            </p>
            <ul className="mt-5 grid gap-2 text-sm sm:grid-cols-2">
              {copy.walletBenefits.map((feature) => (
                <li key={feature} className="flex gap-2.5">
                  <span aria-hidden className="text-brand">✓</span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>
          <Link href="/signup" className="btn btn-primary justify-center px-6 py-3">
            {copy.createAccount}
          </Link>
        </div>
      </div>

      {config ? (
        <div>
          <PriceList prices={config.prices} locale={locale} />
          <p className="mt-4 text-center text-sm text-muted">
            {copy.limits(formatVnd(config.min_charge_vnd), formatVnd(config.min_topup_vnd), formatVnd(config.max_topup_vnd))}
          </p>
        </div>
      ) : (
        <p className="card text-center text-sm text-muted">{copy.pricesUnavailable}</p>
      )}
    </div>
  );
}
