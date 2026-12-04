import type { Metadata } from "next";
import Link from "next/link";
import { Meter } from "@/components/meter";
import { VerifyBanner } from "@/components/verify-banner";
import { getMe } from "@/lib/auth";
import { formatDate, METERS, TIER_NAMES } from "@/lib/plans";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const [{ welcome }, me] = await Promise.all([searchParams, getMe()]);
  const name = me.user.display_name || me.user.email.split("@")[0];
  const paid = me.tier !== "free";
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-5 py-10">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-muted">{welcome ? "Welcome to Chippi" : "Welcome back"}</p>
          <h1 className="text-3xl font-semibold tracking-tight">Hi, {name}</h1>
        </div>
        <span className="inline-flex w-fit items-center gap-2 rounded-full bg-brand-soft px-3 py-1 text-sm font-medium text-brand-strong">
          {TIER_NAMES[me.tier]} plan
        </span>
      </div>

      {me.user.email_verified ? null : <VerifyBanner email={me.user.email} />}

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <h2 className="text-lg font-semibold">Connect the extension</h2>
          <p className="mt-1 text-sm text-muted">
            Sign the Chippi extension in to this account. Your plan and limits apply wherever you use it.
          </p>
          <Link href="/connect-extension" className="btn btn-primary mt-5">
            Connect extension
          </Link>
        </div>
        <div className="card">
          <h2 className="text-lg font-semibold">{paid ? "Your plan" : "Need more?"}</h2>
          <p className="mt-1 text-sm text-muted">
            {!paid
              ? "Plus adds auto-translate, the meeting copilot, screen reading and 10 hours of subtitles."
              : me.user.tier_expires_at
                ? `${TIER_NAMES[me.tier]} runs until ${formatDate(me.user.tier_expires_at)}.`
                : `You are on ${TIER_NAMES[me.tier]}.`}
          </p>
          <Link href="/billing" className="btn btn-ghost mt-5">
            {paid ? "Renew or upgrade" : "Upgrade"}
          </Link>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Usage</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {METERS.map((m) => (
            <Meter key={m.metric} label={m.label} unit={m.unit} usage={me.usage.metrics[m.metric]} />
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Daily limits reset at midnight UTC; monthly ones on the 1st.</p>
      </section>
    </div>
  );
}
