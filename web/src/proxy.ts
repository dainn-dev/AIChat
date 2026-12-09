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
 * - /login and /signup redirect only when the backend accepts the session.
 *
 * Server Actions check the session themselves too (src/lib/auth.ts).
 */
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  // Prefetches never rotate the token: two parallel rotations of one refresh
  // token would sign the user out.
  const prefetch = req.headers.has("next-router-prefetch") || req.headers.get("purpose") === "prefetch";

  const remaining = secondsLeft(access);
  const renewal = refresh && !prefetch && remaining < REFRESH_MARGIN_S
    ? await renew(refresh)
    : null;
  const tokens = renewal?.tokens ?? null;
  const login = () => {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(url);
  };

  if (renewal?.rejected) {
    return withoutSession(req, under(path, PROTECTED) ? login() : null);
  }
  if (under(path, PROTECTED) && !tokens && remaining === 0) return login();

  if (under(path, GUEST_ONLY)) {
    const candidate = tokens?.access_token ?? (remaining > 0 ? access : undefined);
    if (candidate) {
      const status = await checkAccess(candidate);
      if (status === 401) return withoutSession(req, null);
      if (status === 200) {
        return withCookies(NextResponse.redirect(new URL("/dashboard", req.url)), tokens);
      }
    }
    // An outage is not a definitive rejection. Let the sign-in page render.
  }
  if (!tokens) return NextResponse.next();

  // Let this request's Server Components see the new tokens.
  req.cookies.set(ACCESS_COOKIE, tokens.access_token);
  req.cookies.set(REFRESH_COOKIE, tokens.refresh_token);
  return withCookies(NextResponse.next({ request: { headers: req.headers } }), tokens);
}

async function renew(refreshToken: string): Promise<{ tokens: Tokens | null; rejected: boolean }> {
  try {
    const res = await fetch(`${BACKEND}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return { tokens: res.ok ? ((await res.json()) as Tokens) : null, rejected: res.status === 401 };
  } catch {
    return { tokens: null, rejected: false };
  }
}

async function checkAccess(token: string): Promise<number | undefined> {
  try {
    const res = await fetch(`${BACKEND}/me`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    void res.body?.cancel().catch(() => undefined);
    return res.status;
  } catch {
    return undefined;
  }
}

function withoutSession(req: NextRequest, redirect: NextResponse | null): NextResponse {
  req.cookies.delete(ACCESS_COOKIE);
  req.cookies.delete(REFRESH_COOKIE);
  const res = redirect ?? NextResponse.next({ request: { headers: req.headers } });
  res.cookies.delete(ACCESS_COOKIE);
  res.cookies.delete(REFRESH_COOKIE);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

function withCookies(res: NextResponse, tokens: Tokens | null): NextResponse {
  if (tokens) for (const c of sessionCookies(tokens)) res.cookies.set(c);
  return res;
}

export const config = {
  // Everything but static files and images.
  matcher: ["/((?!_next/static|_next/image|icon.png|chippi.png|robots.txt).*)"],
};
