import type { Metadata } from "next";
import { getMe } from "@/lib/auth";
import { ConnectExtension } from "./connect";

export const metadata: Metadata = { title: "Connect the extension" };

export default async function ConnectExtensionPage() {
  const me = await getMe();
  return (
    <div className="mx-auto max-w-xl px-5 py-14">
      <h1 className="text-3xl font-semibold tracking-tight">Connect the extension</h1>
      <p className="mt-2 text-muted">
        Use Chippi in Google Chat, WhatsApp Web and your meetings with this account and its plan.
      </p>
      <div className="card mt-8">
        <ConnectExtension email={me.user.email} />
      </div>
    </div>
  );
}
