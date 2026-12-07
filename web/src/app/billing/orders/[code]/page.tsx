import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getOrder } from "@/app/actions/billing";
import { OrderStatus } from "./order-status";

export const metadata: Metadata = { title: "Payment" };

export default async function OrderPage({ params }: PageProps<"/billing/orders/[code]">) {
  const { code } = await params;
  const orderCode = Number(code);
  if (!Number.isSafeInteger(orderCode) || orderCode <= 0) notFound();
  // PayOS sends the browser here after paying or cancelling. Its query
  // parameters are not trusted: the status comes from the backend.
  const order = await getOrder(orderCode);
  if (!order) notFound();
  return (
    <div className="mx-auto max-w-lg px-5 py-16">
      <OrderStatus initial={order} />
    </div>
  );
}
