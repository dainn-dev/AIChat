import "server-only";
import { cookies } from "next/headers";
import type { Tokens } from "./api";

import { ACCESS_COOKIE, REFRESH_COOKIE, sessionCookies } from "./session-cookies";

export { ACCESS_COOKIE, REFRESH_COOKIE };

/** In Server Actions and Route Handlers only. */
export async function setSession(tokens: Tokens): Promise<void> {
  const jar = await cookies();
  for (const c of sessionCookies(tokens)) jar.set(c);
}

export async function clearSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

export async function accessToken(): Promise<string | undefined> {
  return (await cookies()).get(ACCESS_COOKIE)?.value;
}

export async function refreshToken(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

/** A same-site path to go to after signing in; anything else → dashboard. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : "/dashboard";
}
