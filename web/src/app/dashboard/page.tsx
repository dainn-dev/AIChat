import type { Metadata } from "next";
import Link from "next/link";
import { Meter } from "@/components/meter";
import { VerifyBanner } from "@/components/verify-banner";
import { getMe } from "@/lib/auth";
import { formatVnd, METERS } from "@/lib/plans";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const [{ welcome }, me] = await Promise.all([searchParams, getMe()]);
  const name = me.user.display_name || me.user.email.split("@")[0];
  const balance = me.usage.wallet?.balance_vnd ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-5 py-10">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-muted">{welcome ? "Welcome to Chippi" : "Welcome back"}</p>
          <h1 className="text-3xl font-semibold tracking-tight">Hi, {name}</h1>
        </div>
        <Link href="/billing" className="inline-flex w-fit items-center gap-2 rounded-full bg-brand-soft px-3 py-1 text-sm font-medium text-brand-strong">
          Wallet {formatVnd(balance)}
        </Link>
      </div>

      {me.user.email_verified ? null : <VerifyBanner email={me.user.email} />}

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <h2 className="text-lg font-semibold">Connect the extension</h2>
          <p className="mt-1 text-sm text-muted">
            Sign the Chippi extension in to this account. The same wallet pays for tools wherever you use them.
          </p>
          <Link href="/connect-extension" className="btn btn-primary mt-5">Connect extension</Link>
        </div>
        <div className="card">
          <h2 className="text-lg font-semibold">Your wallet</h2>
          <p className="mt-1 text-sm text-muted">
            Available balance: <span className="font-medium text-foreground">{formatVnd(balance)}</span>. Add funds any time; nothing renews automatically.
          </p>
          <Link href="/billing" className="btn btn-ghost mt-5">Top up or view activity</Link>
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Usage history</h2>
        <p className="mb-4 text-sm text-muted">Counters are informational; your wallet balance—not a plan quota—controls access.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {METERS.map((meter) => (
            <Meter key={meter.metric} label={meter.label} unit={meter.unit} usage={me.usage.metrics[meter.metric]} />
          ))}
        </div>
      </section>
    </div>
  );
}
