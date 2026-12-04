import Link from "next/link";
import { cookies } from "next/headers";
import { logout } from "@/app/actions/auth";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/session";
import { Logo } from "./logo";

export async function SiteHeader() {
  const jar = await cookies();
  const signedIn = jar.has(ACCESS_COOKIE) || jar.has(REFRESH_COOKIE);
  return (
    <header className="border-b border-line/70 bg-background/80 backdrop-blur">
      <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Logo />
        <div className="flex items-center gap-1 whitespace-nowrap text-sm sm:gap-2">
          <Link href="/pricing" className="hidden rounded-lg px-3 py-2 text-muted hover:text-foreground sm:inline-flex">
            Pricing
          </Link>
          {signedIn ? (
            <>
              <Link href="/dashboard" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                Dashboard
              </Link>
              <Link href="/billing" className="hidden rounded-lg px-3 py-2 text-muted hover:text-foreground sm:inline-flex">
                Billing
              </Link>
              <Link href="/account" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                Account
              </Link>
              <form action={logout}>
                <button className="btn btn-ghost py-2">Sign out</button>
              </form>
            </>
          ) : (
            <>
              <Link href="/login" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                Sign in
              </Link>
              <Link href="/signup" className="btn btn-primary py-2">
                Get started
              </Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
