"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getOrder } from "@/app/actions/billing";
import type { Order } from "@/lib/api";
import { formatVnd } from "@/lib/plans";

const POLL_MS = 3000;
const POLL_FOR_MS = 90_000;

export function OrderStatus({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const [gaveUp, setGaveUp] = useState(false);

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

  return (
    <div className="card text-center" aria-live="polite">
      {order.status === "paid" ? (
        <>
          <div aria-hidden className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-ok/10 text-2xl text-ok">
            ✓
          </div>
          <h1 className="text-2xl font-semibold">Wallet credited</h1>
          <p className="mt-2 text-muted">
            {formatVnd(order.amount_vnd)} has been added to your Chippi wallet. A receipt is on its way to your inbox.
          </p>
          <Link href="/billing" className="btn btn-primary mt-6">See wallet</Link>
        </>
      ) : order.status === "pending" ? (
        <>
          <div aria-hidden className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-brand/30 border-t-brand" />
          <h1 className="text-2xl font-semibold">Waiting for your payment</h1>
          <p className="mt-2 text-muted">
            {gaveUp
              ? "We have not received it yet. If you paid, your wallet will be credited as soon as the bank confirms; you can close this page."
              : "This usually takes a few seconds after the transfer."}
          </p>
          {order.checkout_url ? (
            <a href={order.checkout_url} className="btn btn-ghost mt-6">Back to the payment page</a>
          ) : null}
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">
            {order.status === "cancelled" ? "Payment cancelled" : "Payment link expired"}
          </h1>
          <p className="mt-2 text-muted">No payment was received for this order. Start a new top-up from your wallet.</p>
          <Link href="/billing" className="btn btn-primary mt-6">Back to wallet</Link>
        </>
      )}
      <p className="mt-6 text-xs text-muted">Order #{order.order_code} · {formatVnd(order.amount_vnd)}</p>
    </div>
  );
}
