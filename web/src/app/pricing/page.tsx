import type { Metadata } from "next";
import { getLocale } from "@/lib/i18n";
import { marketingCopy } from "@/lib/marketing-copy";
import { PricingTable } from "@/components/pricing-table";
import { getWalletConfig } from "@/lib/billing";

export async function generateMetadata(): Promise<Metadata> {
  return { title: marketingCopy[await getLocale()].pricing };
}

export default async function PricingPage() {
  const [config, locale] = await Promise.all([getWalletConfig(), getLocale()]);
  const copy = marketingCopy[locale];
  return (
    <div lang={locale} className="mx-auto max-w-6xl px-5 py-14">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h1 className="text-4xl font-semibold tracking-tight">{copy.pricingPageTitle}</h1>
        <p className="mt-3 text-muted">
          {copy.pricingPageIntro}
        </p>
      </div>
      <PricingTable config={config} locale={locale} />
    </div>
  );
}
