"use server";

import { cookies } from "next/headers";
import { LOCALES, LOCALE_COOKIE } from "@/lib/i18n";

export async function setLocale(form: FormData): Promise<void> {
  const locale = LOCALES.find((value) => value === form.get("locale"));
  if (!locale) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 365 * 24 * 60 * 60,
  });
}
