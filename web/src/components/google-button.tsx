"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { googleLogin } from "@/app/actions/auth";

interface GoogleId {
  initialize(options: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }): void;
  renderButton(el: HTMLElement, options: Record<string, unknown>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

/** "Continue with Google" (Google Identity Services). Hidden when not configured. */
export function GoogleButton({ next, text = "continue_with" }: { next?: string; text?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const render = useCallback(() => {
    const id = window.google?.accounts.id;
    if (!id || !ref.current || !CLIENT_ID) return;
    id.initialize({
      client_id: CLIENT_ID,
      callback: async ({ credential }) => {
        setBusy(true);
        setError(undefined);
        // Redirects on success; returns only on failure.
        const res = await googleLogin(credential, next);
        setBusy(false);
        if (res?.error) setError(res.error);
      },
    });
    id.renderButton(ref.current, { theme: "outline", size: "large", shape: "pill", text, width: 320 });
  }, [next, text]);

  // The script may already be loaded (client-side navigation).
  useEffect(() => {
    if (window.google) render();
  }, [render]);

  if (!CLIENT_ID) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onLoad={render} />
      <div ref={ref} className={busy ? "pointer-events-none opacity-60" : ""} />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const googleEnabled = Boolean(CLIENT_ID);
