import { NextResponse, type NextRequest } from "next/server";
import type { Tokens } from "@/lib/api";
import { ACCESS_COOKIE, REFRESH_COOKIE, secondsLeft, sessionCookies } from "@/lib/session-cookies";

const BACKEND = (process.env.BACKEND_URL ?? "http://localhost:3000").replace(/\/+$/, "");
/** Pages that need a session. */
const PROTECTED = ["/dashboard", "/account", "/billing", "/connect-extension"];
/** Pages for signed-out visitors only. */
const GUEST_ONLY = ["/login", "/signup"];
/** Refresh the access token this long before it expires. */
const REFRESH_MARGIN_S = 60;

const under = (path: string, roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/**
 * Keeps the session fresh and routes by it:
 * - an access token that is missing or about to expire is renewed with the
 *   refresh cookie (rotated by the backend); the new cookies reach both this
 *   request's render and the browser;
 * - protected pages without a session go to /login?next=…;
 * - /login and /signup with a session go to the dashboard.
 *
 * Server Actions check the session themselves too (src/lib/auth.ts).
 */
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  // Prefetches never rotate the token: two parallel rotations of one refresh
  // token would sign the user out.
  const prefetch = req.headers.has("next-router-prefetch");

  let tokens: Tokens | null = null;
  if (refresh && !prefetch && secondsLeft(access) < REFRESH_MARGIN_S) {
    tokens = await renew(refresh);
  }
  const signedIn = Boolean(tokens) || secondsLeft(access) > 0;

  if (under(path, PROTECTED) && !signedIn) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  if (under(path, GUEST_ONLY) && signedIn) {
    return withCookies(NextResponse.redirect(new URL("/dashboard", req.url)), tokens);
  }
  if (!tokens) return NextResponse.next();

  // Let this request's Server Components see the new tokens.
  req.cookies.set(ACCESS_COOKIE, tokens.access_token);
  req.cookies.set(REFRESH_COOKIE, tokens.refresh_token);
  return withCookies(NextResponse.next({ request: { headers: req.headers } }), tokens);
}

async function renew(refreshToken: string): Promise<Tokens | null> {
  try {
    const res = await fetch(`${BACKEND}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? ((await res.json()) as Tokens) : null;
  } catch {
    return null;
  }
}

function withCookies(res: NextResponse, tokens: Tokens | null): NextResponse {
  if (tokens) for (const c of sessionCookies(tokens)) res.cookies.set(c);
  return res;
}

export const config = {
  // Everything but static files and images.
  matcher: ["/((?!_next/static|_next/image|icon.png|chippi.png|robots.txt).*)"],
};
