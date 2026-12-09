import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { PricingTable } from "@/components/pricing-table";
import { getAndroidRelease } from "@/lib/android-release";
import { getWalletConfig } from "@/lib/billing";
import { getLocale } from "@/lib/i18n";
import { marketingCopy } from "@/lib/marketing-copy";

export async function generateMetadata(): Promise<Metadata> {
  return { description: marketingCopy[await getLocale()].description };
}

export default async function Home({ searchParams }: PageProps<"/">) {
  const [{ deleted }, walletConfig, locale] = await Promise.all([searchParams, getWalletConfig(), getLocale()]);
  const copy = marketingCopy[locale];
  const android = getAndroidRelease();
  return (
    <div lang={locale}>
      {deleted ? (
        <p className="bg-ok/10 py-3 text-center text-sm text-ok">{copy.deleted}</p>
      ) : null}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-2 md:py-24">
        <div>
          <p className="mb-4 inline-flex rounded-full bg-brand-soft px-3 py-1 text-sm font-medium text-brand-strong">
            {copy.badge}
          </p>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            {copy.hero}
          </h1>
          <p className="mt-5 max-w-lg text-lg text-muted">
            {copy.intro}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="btn btn-primary px-6 py-3 text-base">
              {copy.free}
            </Link>
            <Link href="/pricing" className="btn btn-ghost px-6 py-3 text-base">
              {copy.seePricing}
            </Link>
            <a href="#android-keyboard" className="btn btn-ghost px-6 py-3 text-base">
              {copy.keyboardLink}
            </a>
          </div>
        </div>
        <div className="flex justify-center">
          <div className="relative">
            <div className="absolute -inset-10 rounded-full bg-chick/30 blur-3xl" aria-hidden />
            <Image src="/chippi.png" alt={copy.mascot} width={256} height={256} className="relative rounded-[2.5rem] shadow-xl" priority />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {copy.features.map(([title, body]) => (
            <div key={title} className="card">
              <h2 className="font-semibold">{title}</h2>
              <p className="mt-2 text-sm text-muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="android-keyboard" className="mx-auto max-w-6xl scroll-mt-6 px-5 pb-16">
        <div className="card grid items-center gap-6 border-brand/40 bg-brand-soft/40 sm:grid-cols-[1fr_auto]">
          <div>
            <p className="text-sm font-medium text-brand-strong">{copy.keyboardLink}</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">{copy.keyboardTitle}</h2>
            <p className="mt-3 max-w-xl text-muted">{copy.keyboardIntro}</p>
            <p className="mt-3 text-sm text-muted">{android ? copy.install : copy.apkUnavailable}</p>
          </div>
          {android ? (
            <div className="flex flex-col items-start gap-3 sm:items-end">
              <a href={android.apkUrl} className="btn btn-primary px-6 py-3">{copy.apk}</a>
              {android.releasesUrl ? (
                <a href={android.releasesUrl} className="text-sm text-brand-strong underline underline-offset-4">
                  {copy.releases}
                </a>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="border-t border-line/70 bg-surface/60">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="mb-3 text-center text-3xl font-semibold tracking-tight">{copy.pricingTitle}</h2>
          <p className="mx-auto mb-8 max-w-2xl text-center text-muted">{copy.pricingIntro}</p>
          <PricingTable config={walletConfig} locale={locale} />
        </div>
      </section>
    </div>
  );
}
