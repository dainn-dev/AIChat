"use client";

import { useEffect, useState } from "react";
import { createExtensionSession } from "@/app/actions/account";

/** The part of `chrome.runtime` a web page can use with `externally_connectable`. */
interface ChromeRuntime {
  sendMessage(id: string, message: unknown, callback: (response: unknown) => void): void;
  lastError?: { message?: string };
}
declare global {
  interface Window {
    chrome?: { runtime?: ChromeRuntime };
  }
}

const IDS = (process.env.NEXT_PUBLIC_EXTENSION_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const STORE_URL = process.env.NEXT_PUBLIC_EXTENSION_URL;

/** Sends a message to the extension; resolves null when it does not answer. */
function send(id: string, message: unknown): Promise<{ ok?: boolean; email?: string } | null> {
  const runtime = window.chrome?.runtime;
  if (!runtime?.sendMessage) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      runtime.sendMessage(id, message, (res) => {
        // Reading lastError marks it handled.
        resolve(runtime.lastError ? null : ((res as { ok?: boolean; email?: string }) ?? null));
      });
    } catch {
      resolve(null);
    }
  });
}

async function findExtension(): Promise<string | null> {
  for (const id of IDS) {
    const res = await send(id, { type: "chippi.ping" });
    if (res?.ok) return id;
  }
  return null;
}

type Status = "checking" | "missing" | "ready" | "connecting" | "connected" | "error";

export function ConnectExtension({ email }: { email: string }) {
  const [status, setStatus] = useState<Status>("checking");
  const [id, setId] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    void findExtension().then((found) => {
      setId(found);
      setStatus(found ? "ready" : "missing");
    });
  }, []);

  async function connect() {
    if (!id) return;
    setStatus("connecting");
    setError(undefined);
    const tokens = await createExtensionSession();
    if (!("access_token" in tokens)) {
      setError(tokens.error ?? "Could not create a session.");
      setStatus("error");
      return;
    }
    // The tokens go straight to the extension; this page keeps no copy.
    const res = await send(id, { type: "chippi.connect", access_token: tokens.access_token, refresh_token: tokens.refresh_token });
    if (res?.ok) {
      setStatus("connected");
    } else {
      setError("The extension did not accept the sign-in. Update it and try again.");
      setStatus("error");
    }
  }

  if (status === "checking") return <p className="text-sm text-muted">Looking for the Chippi extension…</p>;

  if (status === "missing") {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">
          We could not find the Chippi extension in this browser. Install it, then come back to this page.
        </p>
        <div className="flex flex-wrap gap-3">
          {STORE_URL ? (
            <a href={STORE_URL} className="btn btn-primary" target="_blank" rel="noreferrer">
              Install the extension
            </a>
          ) : null}
          <button className="btn btn-ghost" onClick={() => location.reload()}>
            I installed it
          </button>
        </div>
      </div>
    );
  }

  if (status === "connected") {
    return (
      <p role="status" className="rounded-xl border border-ok/20 bg-ok/5 px-4 py-3 text-sm text-ok">
        Connected. The extension now uses <strong>{email}</strong>. You can close this tab.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        The extension will sign in as <strong className="text-foreground">{email}</strong>. You can sign it out
        from Account → Signed-in devices.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <button className="btn btn-primary" onClick={connect} disabled={status === "connecting"}>
        {status === "connecting" ? "Connecting…" : "Connect this extension"}
      </button>
    </div>
  );
}
