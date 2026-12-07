"use client";

import Link from "next/link";
import { useActionState } from "react";
import { verifyEmail } from "@/app/actions/auth";
import { initialState } from "@/app/actions/state";
import { FormMessage, SubmitButton } from "@/components/form";

/**
 * Verification is a button, not an automatic request on page load: mail
 * scanners open links, and must not use up the token.
 */
export function VerifyForm({ token }: { token: string }) {
  const [state, action] = useActionState(verifyEmail, initialState);
  if (state.ok) {
    return (
      <div className="space-y-4">
        <FormMessage state={state} />
        <Link href="/dashboard" className="btn btn-primary w-full">
          Go to your dashboard
        </Link>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Verifying…">Verify my email</SubmitButton>
    </form>
  );
}
