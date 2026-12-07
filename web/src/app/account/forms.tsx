"use client";

import { useActionState, useState, useTransition } from "react";
import {
  changePassword,
  deleteAccount,
  revokeSession,
  updatePrivacy,
  updateProfile,
} from "@/app/actions/account";
import { initialState, type FormState } from "@/app/actions/state";
import { Field, FormMessage, SubmitButton } from "@/components/form";
import type { SessionView } from "@/lib/api";

export function ProfileForm({ name }: { name: string }) {
  const [state, action] = useActionState(updateProfile, initialState);
  return (
    <form action={action} className="space-y-4">
      <Field label="Name" name="name" defaultValue={name} maxLength={80} autoComplete="name" />
      <FormMessage state={state} />
      <SubmitButton className="btn btn-primary" pendingText="Saving…">
        Save
      </SubmitButton>
    </form>
  );
}

export function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [state, action] = useActionState(changePassword, initialState);
  return (
    <form action={action} className="space-y-4">
      {hasPassword ? (
        <Field label="Current password" name="current_password" type="password" autoComplete="current-password" required />
      ) : (
        <p className="text-sm text-muted">You sign in with Google. Set a password to sign in with your email too.</p>
      )}
      <Field label="New password" name="new_password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <Field label="Repeat the new password" name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
      <FormMessage state={state} />
      <SubmitButton className="btn btn-primary" pendingText="Saving…">
        {hasPassword ? "Change password" : "Set password"}
      </SubmitButton>
    </form>
  );
}

export function PrivacyToggle({
  setting,
  title,
  description,
  value,
}: {
  setting: "memory_opt_in" | "training_opt_in";
  title: string;
  description: string;
  value: boolean;
}) {
  const [on, setOn] = useState(value);
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  return (
    <div className="flex items-start justify-between gap-6 py-4">
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted">{description}</p>
        {state.error ? <p className="mt-1 text-sm text-danger">{state.error}</p> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await updatePrivacy(setting, !on);
            setState(res);
            if (!res.error) setOn(!on);
          })
        }
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? "bg-brand" : "bg-line"} disabled:opacity-60`}
      >
        <span className={`absolute top-1 size-5 rounded-full bg-white shadow transition ${on ? "left-6" : "left-1"}`} />
      </button>
    </div>
  );
}

const CLIENT_NAMES = { web: "Web portal", extension: "Browser extension", mobile: "Mobile app" } as const;

export function SessionRow({ session }: { session: SessionView }) {
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  if (state.ok) return null;
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium">{session.client ? CLIENT_NAMES[session.client] : "App"}</p>
        <p className="text-xs text-muted">
          Signed in {new Date(session.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
          {state.error ? <span className="text-danger"> · {state.error}</span> : null}
        </p>
      </div>
      <button className="btn btn-ghost py-1.5 text-xs" disabled={pending} onClick={() => start(async () => setState(await revokeSession(session.id)))}>
        {pending ? "Signing out…" : "Sign out"}
      </button>
    </li>
  );
}

export function DeleteAccountForm({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const [state, action] = useActionState(deleteAccount, initialState);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button className="btn btn-ghost border-danger/30 text-danger" onClick={() => setOpen(true)}>
        Delete my account…
      </button>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <p className="text-sm">
        This erases your account, conversations, memories and usage history. It cannot be undone. Type{" "}
        <strong>{email}</strong> to confirm.
      </p>
      <Field label="Your email" name="confirm_email" type="email" required autoComplete="off" defaultValue={state.values?.confirm_email} />
      {hasPassword ? <Field label="Password" name="password" type="password" required autoComplete="current-password" /> : null}
      <FormMessage state={state} />
      <div className="flex gap-3">
        <SubmitButton className="btn btn-danger" pendingText="Deleting…">
          Delete forever
        </SubmitButton>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
