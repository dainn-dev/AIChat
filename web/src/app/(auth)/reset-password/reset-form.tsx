"use client";

import { useActionState } from "react";
import { resetPassword } from "@/app/actions/auth";
import { initialState } from "@/app/actions/state";
import { Field, FormMessage, SubmitButton } from "@/components/form";

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPassword, initialState);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <Field label="Repeat it" name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <FormMessage state={state} />
      <SubmitButton pendingText="Saving…">Set new password</SubmitButton>
    </form>
  );
}
