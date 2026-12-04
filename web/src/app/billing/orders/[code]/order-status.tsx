"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { getOrder, syncSession } from "@/app/actions/billing";
import type { Order } from "@/lib/api";
import { formatDate, formatVnd, PERIOD_NAMES, TIER_NAMES } from "@/lib/plans";

const POLL_MS = 3000;
/** Bank confirmations usually take seconds; stop asking after this. */
const POLL_FOR_MS = 90_000;

export function OrderStatus({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const [gaveUp, setGaveUp] = useState(false);
  const synced = useRef(false);
  const router = useRouter();

  useEffect(() => {
    if (order.status !== "pending") return;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > POLL_FOR_MS) {
        clearInterval(timer);
        setGaveUp(true);
        return;
      }
      const next = await getOrder(order.order_code).catch(() => null);
      if (next && next.status !== "pending") {
        clearInterval(timer);
        setOrder(next);
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [order.status, order.order_code]);

  useEffect(() => {
    if (order.status !== "paid" || synced.current) return;
    synced.current = true;
    // New tokens carry the new plan; refresh the header and pages.
    void syncSession().then(() => router.refresh());
  }, [order.status, router]);

  const plan = `${TIER_NAMES[order.tier]} · ${PERIOD_NAMES[order.period]}`;

  return (
    <div className="card text-center" aria-live="polite">
      {order.status === "paid" ? (
        <>
          <div aria-hidden className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-ok/10 text-2xl text-ok">
            ✓
          </div>
          <h1 className="text-2xl font-semibold">Payment received</h1>
          <p className="mt-2 text-muted">
            Your {TIER_NAMES[order.tier]} plan is active
            {order.plan_expires_at ? ` until ${formatDate(order.plan_expires_at)}` : ""}. A receipt is on its way to your
            inbox.
          </p>
          <Link href="/dashboard" className="btn btn-primary mt-6">
            Go to dashboard
          </Link>
        </>
      ) : order.status === "pending" ? (
        <>
          <div aria-hidden className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-brand/30 border-t-brand" />
          <h1 className="text-2xl font-semibold">Waiting for your payment</h1>
          <p className="mt-2 text-muted">
            {gaveUp
              ? "We have not received it yet. If you have paid, your plan updates as soon as the bank confirms; you can close this page."
              : "This usually takes a few seconds after the transfer."}
          </p>
          {order.checkout_url ? (
            <a href={order.checkout_url} className="btn btn-ghost mt-6">
              Back to the payment page
            </a>
          ) : null}
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">
            {order.status === "cancelled" ? "Payment cancelled" : "Payment link expired"}
          </h1>
          <p className="mt-2 text-muted">No payment was received for this order. You can start again from Billing.</p>
          <Link href="/billing" className="btn btn-primary mt-6">
            Back to billing
          </Link>
        </>
      )}
      <p className="mt-6 text-xs text-muted">
        Order #{order.order_code} · {plan} · {formatVnd(order.amount)}
      </p>
    </div>
  );
}
