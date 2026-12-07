"use server";

import { redirect } from "next/navigation";
import { api, ApiError, type PublicUser, type Tokens } from "@/lib/api";
import { clearSession, refreshToken, safeNext, setSession } from "@/lib/session";
import type { FormState } from "./state";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function message(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "BAD_REQUEST" && err.status === 400) return "Check the fields and try again.";
    return err.message;
  }
  throw err;
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email") };
  let res: { user: PublicUser } & Tokens;
  try {
    res = await api("/auth/login", {
      body: { email: text(form, "email"), password: String(form.get("password") ?? ""), client: "web" },
    });
  } catch (err) {
    return { error: message(err), values };
  }
  await setSession(res);
  redirect(safeNext(form.get("next")));
}

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email"), name: text(form, "name") };
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return { error: "Use at least 8 characters for the password.", values };
  if (form.get("terms") !== "on") return { error: "Accept the Terms and the Privacy Policy to continue.", values };
  let res: Tokens;
  try {
    res = await api("/auth/signup", {
      body: {
        email: text(form, "email"),
        password,
        display_name: text(form, "name") || undefined,
        client: "web",
      },
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      return { error: "An account with this email already exists. Sign in instead.", values };
    }
    return { error: message(err), values };
  }
  await setSession(res);
  redirect("/dashboard?welcome=1");
}

/** Called with the `credential` of Google Identity Services. */
export async function googleLogin(credential: string, next?: string): Promise<FormState> {
  let res: Tokens & { created: boolean };
  try {
    res = await api("/auth/google", { body: { id_token: credential, client: "web" } });
  } catch (err) {
    return { error: message(err) };
  }
  await setSession(res);
  redirect(res.created ? "/dashboard?welcome=1" : safeNext(next));
}

export async function logout(): Promise<void> {
  const token = await refreshToken();
  if (token) await api("/auth/logout", { body: { refresh_token: token } }).catch(() => undefined);
  await clearSession();
  redirect("/");
}

export async function forgotPassword(_: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email") };
  try {
    await api("/auth/password/forgot", { body: values });
  } catch (err) {
    return { error: message(err), values };
  }
  return { ok: "If an account uses this email, a reset link is on its way. Check your inbox." };
}

export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return { error: "Use at least 8 characters for the password." };
  if (password !== String(form.get("confirm") ?? "")) return { error: "The passwords do not match." };
  try {
    await api("/auth/password/reset", { body: { token: text(form, "token"), password } });
  } catch (err) {
    return { error: message(err) };
  }
  // Every session was signed out, this browser's included.
  await clearSession();
  redirect("/login?reset=1");
}

export async function verifyEmail(_: FormState, form: FormData): Promise<FormState> {
  try {
    await api("/auth/email/verify", { body: { token: text(form, "token") } });
  } catch (err) {
    return { error: message(err) };
  }
  return { ok: "Your email is verified." };
}
