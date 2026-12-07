import type { Metadata } from "next";
import { PricingTable } from "@/components/pricing-table";
import { getWalletConfig } from "@/lib/billing";

export const metadata: Metadata = { title: "Pricing" };

export default async function PricingPage() {
  const config = await getWalletConfig();
  return (
    <div className="mx-auto max-w-6xl px-5 py-14">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h1 className="text-4xl font-semibold tracking-tight">Pay only for what you use</h1>
        <p className="mt-3 text-muted">
          Chippi uses a prepaid VND wallet instead of subscriptions. Add any supported amount with VietQR, then use every feature at a clear per-unit price.
        </p>
      </div>
      <PricingTable config={config} />
    </div>
  );
}
