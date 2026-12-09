import "server-only";
import { cookies, headers } from "next/headers";

/** Languages the portal's marketing pages are translated into. */
export const LOCALES = ["en", "vi"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_COOKIE = "chippi_lang";

const isLocale = (value: string | undefined): value is Locale =>
  value !== undefined && (LOCALES as readonly string[]).includes(value);

/**
 * The visitor's language: an explicit choice (the `chippi_lang` cookie, set by the language
 * switcher) wins, otherwise the highest-ranked supported tag in `Accept-Language`, otherwise English.
 * Read-only; this app has no locale route segment, so every Server Component on the marketing
 * pages calls this directly instead of receiving the locale as a prop.
 */
export async function getLocale(): Promise<Locale> {
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookie)) return cookie;
  const acceptLanguage = (await headers()).get("accept-language") ?? "";
  const preferences = acceptLanguage.split(",").map((entry) => {
    const [tag, ...params] = entry.trim().toLowerCase().split(";");
    const weight = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    return { lang: tag.trim().split("-")[0], quality: weight === undefined ? 1 : Number(weight.slice(2)) };
  });
  const preferred = preferences
    .filter(({ quality }) => quality > 0 && quality <= 1)
    .sort((a, b) => b.quality - a.quality)
    .find(({ lang }) => isLocale(lang));
  return preferred && isLocale(preferred.lang) ? preferred.lang : DEFAULT_LOCALE;
}
