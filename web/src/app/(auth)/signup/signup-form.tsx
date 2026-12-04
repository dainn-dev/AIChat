"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signup } from "@/app/actions/auth";
import { initialState } from "@/app/actions/state";
import { Field, FormMessage, SubmitButton } from "@/components/form";

export function SignupForm() {
  const [state, action] = useActionState(signup, initialState);
  return (
    <form action={action} className="space-y-4">
      <Field label="Name" name="name" autoComplete="name" maxLength={80} defaultValue={state.values?.name} placeholder="Optional" />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        hint="At least 8 characters."
      />
      <label className="flex items-start gap-2.5 text-sm text-muted">
        <input type="checkbox" name="terms" required className="mt-0.5 size-4 accent-brand" />
        <span>
          I agree to the{" "}
          <Link href="/terms" className="link" target="_blank">
            Terms
          </Link>{" "}
          and the{" "}
          <Link href="/privacy" className="link" target="_blank">
            Privacy Policy
          </Link>
          .
        </span>
      </label>
      <FormMessage state={state} />
      <SubmitButton pendingText="Creating your account…">Create account</SubmitButton>
    </form>
  );
}
