"use client";

import { useState, useTransition } from "react";
import { resendVerification } from "@/app/actions/account";
import type { FormState } from "@/app/actions/state";

export function VerifyBanner({ email }: { email: string }) {
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-chick/60 bg-chick/15 px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p>
        <strong>Verify your email.</strong> We sent a link to {email}.{" "}
        {state.ok ? <span className="text-ok">{state.ok}</span> : null}
        {state.error ? <span className="text-danger">{state.error}</span> : null}
      </p>
      <button
        className="btn btn-ghost shrink-0 py-2"
        disabled={pending || Boolean(state.ok)}
        onClick={() => start(async () => setState(await resendVerification()))}
      >
        {pending ? "Sending…" : "Send again"}
      </button>
    </div>
  );
}
