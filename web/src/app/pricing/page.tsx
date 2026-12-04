import type { Metadata } from "next";
import { PricingTable } from "@/components/pricing-table";
import { getPlanPrices } from "@/lib/billing";

export const metadata: Metadata = { title: "Pricing" };

export default async function PricingPage() {
  const prices = await getPlanPrices();
  return (
    <div className="mx-auto max-w-7xl px-5 py-14">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h1 className="text-4xl font-semibold tracking-tight">Simple plans</h1>
        <p className="mt-3 text-muted">
          Start free. Upgrade when Chippi becomes part of your day. Pay once by bank transfer (VietQR) for a month or a
          year. Nothing renews by itself.
        </p>
      </div>
      <PricingTable prices={prices?.plans ?? null} />
      <p className="mt-8 text-center text-sm text-muted">
        &ldquo;Unlimited&rdquo; is subject to a fair-use daily cap that protects the service from abuse.
      </p>
    </div>
  );
}
