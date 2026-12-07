"use client";

import Link from "next/link";
import { useActionState } from "react";
import { forgotPassword } from "@/app/actions/auth";
import { initialState } from "@/app/actions/state";
import { AuthCard } from "@/components/auth-card";
import { Field, FormMessage, SubmitButton } from "@/components/form";

export default function ForgotPasswordPage() {
  const [state, action] = useActionState(forgotPassword, initialState);
  return (
    <AuthCard
      title="Reset your password"
      subtitle="We will email you a link to choose a new one. Signed up with Google? This sets a password too."
      footer={
        <Link href="/login" className="link">
          Back to sign in
        </Link>
      }
    >
      <form action={action} className="space-y-4">
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} />
        <FormMessage state={state} />
        <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
      </form>
    </AuthCard>
  );
}
