import type { Tokens } from "./api";

export const ACCESS_COOKIE = "chippi_at";
export const REFRESH_COOKIE = "chippi_rt";
/** Refresh sessions last 30 days on the backend (REFRESH_TOKEN_TTL_DAYS). */
export const REFRESH_MAX_AGE = 30 * 24 * 3600;

const base = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

/** Seconds until a JWT expires (0 when unreadable or expired). */
export function secondsLeft(jwt: string | undefined, now = Date.now()): number {
  if (!jwt) return 0;
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return 0;
    return Math.max(0, Math.floor(payload.exp - now / 1000));
  } catch {
    return 0;
  }
}

/** Cookie settings for both tokens; shared with the proxy. */
export function sessionCookies(tokens: Tokens) {
  return [
    { name: ACCESS_COOKIE, value: tokens.access_token, ...base, maxAge: Math.max(60, secondsLeft(tokens.access_token)) },
    { name: REFRESH_COOKIE, value: tokens.refresh_token, ...base, maxAge: REFRESH_MAX_AGE },
  ];
}

