"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, ApiError, type Tokens } from "@/lib/api";
import { requireToken } from "@/lib/auth";
import { clearSession, setSession } from "@/lib/session";
import type { FormState } from "./state";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

async function call<T>(path: string, init: { method?: string; body?: unknown }): Promise<T> {
  const token = await requireToken();
  try {
    return await api<T>(path, { ...init, token });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/login");
    throw err;
  }
}

function failure(err: unknown): FormState {
  if (err instanceof ApiError) return { error: err.message };
  throw err;
}

export async function updateProfile(_: FormState, form: FormData): Promise<FormState> {
  try {
    await call("/me/profile", { method: "PATCH", body: { display_name: text(form, "name") } });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  const next = String(form.get("new_password") ?? "");
  if (next.length < 8) return { error: "Use at least 8 characters for the new password." };
  if (next !== String(form.get("confirm") ?? "")) return { error: "The new passwords do not match." };
  let tokens: Tokens;
  try {
    tokens = await call("/me/password", {
      body: {
        current_password: String(form.get("current_password") ?? "") || undefined,
        new_password: next,
        client: "web",
      },
    });
  } catch (err) {
    return failure(err);
  }
  // The backend signed out every session and issued this one.
  await setSession(tokens);
  revalidatePath("/account");
  return { ok: "Password updated. Other devices were signed out." };
}

export async function resendVerification(): Promise<FormState> {
  try {
    await call("/me/email/verification", {});
  } catch (err) {
    return failure(err);
  }
  return { ok: "Verification email sent. Check your inbox." };
}

export async function updatePrivacy(setting: "memory_opt_in" | "training_opt_in", value: boolean): Promise<FormState> {
  try {
    await call("/me/settings", { method: "PATCH", body: { [setting]: value } });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/account");
  return { ok: "Saved." };
}

export async function revokeSession(id: string): Promise<FormState> {
  try {
    await call(`/me/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/account");
  return { ok: "Signed out." };
}

/**
 * Mints a session for the extension. The tokens go to the browser only to be
 * handed to the extension with `chrome.runtime.sendMessage`; the page never
 * stores them.
 */
export async function createExtensionSession(): Promise<Tokens | FormState> {
  try {
    return await call<Tokens>("/me/sessions", { body: { client: "extension" } });
  } catch (err) {
    return failure(err);
  }
}

export async function deleteAccount(_: FormState, form: FormData): Promise<FormState> {
  const values = { confirm_email: text(form, "confirm_email") };
  try {
    await call("/me", {
      method: "DELETE",
      body: {
        confirm_email: text(form, "confirm_email"),
        password: String(form.get("password") ?? "") || undefined,
      },
    });
  } catch (err) {
    return { ...failure(err), values };
  }
  await clearSession();
  redirect("/?deleted=1");
}
