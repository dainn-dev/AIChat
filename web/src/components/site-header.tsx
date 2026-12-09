import Link from "next/link";
import { cookies } from "next/headers";
import { setLocale } from "@/app/actions/locale";
import { getLocale, LOCALES } from "@/lib/i18n";
import { marketingCopy } from "@/lib/marketing-copy";
import { logout } from "@/app/actions/auth";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/session";
import { Logo } from "./logo";

export async function SiteHeader() {
  const [jar, locale] = await Promise.all([cookies(), getLocale()]);
  const copy = marketingCopy[locale];
  const signedIn = jar.has(ACCESS_COOKIE) || jar.has(REFRESH_COOKIE);
  return (
    <header lang={locale} className="border-b border-line/70 bg-background/80 backdrop-blur">
      <nav className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-2">
        <Logo />
        <div className="flex flex-wrap items-center gap-1 whitespace-nowrap text-sm sm:gap-2">
          <Link href="/pricing" className="hidden rounded-lg px-3 py-2 text-muted hover:text-foreground sm:inline-flex">
            {copy.pricing}
          </Link>
          <form action={setLocale} aria-label={copy.language} className="flex items-center gap-1 rounded-lg border border-line p-1">
            {LOCALES.map((language) => (
              <button
                key={language}
                type="submit"
                name="locale"
                value={language}
                lang={language}
                aria-label={language === "vi" ? "Tiếng Việt" : "English"}
                aria-pressed={language === locale}
                className="rounded px-2 py-1 uppercase text-muted hover:text-foreground aria-pressed:bg-brand-soft aria-pressed:text-brand-strong"
              >
                {language}
              </button>
            ))}
          </form>
          {signedIn ? (
            <>
              <Link href="/dashboard" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                {copy.dashboard}
              </Link>
              <Link href="/billing" className="hidden rounded-lg px-3 py-2 text-muted hover:text-foreground sm:inline-flex">
                {copy.wallet}
              </Link>
              <Link href="/account" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                {copy.account}
              </Link>
              <form action={logout}>
                <button className="btn btn-ghost py-2">{copy.signOut}</button>
              </form>
            </>
          ) : (
            <>
              <Link href="/login" className="rounded-lg px-3 py-2 text-muted hover:text-foreground">
                {copy.signIn}
              </Link>
              <Link href="/signup" className="btn btn-primary py-2">
                {copy.signup}
              </Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
