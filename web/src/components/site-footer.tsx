import Link from "next/link";

import { getLocale } from "@/lib/i18n";
import { marketingCopy } from "@/lib/marketing-copy";

export async function SiteFooter() {
  const locale = await getLocale();
  const copy = marketingCopy[locale];
  return (
    <footer lang={locale} className="border-t border-line/70">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <p>© {new Date().getFullYear()} Chippi Assistant</p>
        <div className="flex gap-5">
          <Link href="/pricing" className="hover:text-foreground">
            {copy.pricing}
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            {copy.terms}
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            {copy.privacy}
          </Link>
        </div>
      </div>
    </footer>
  );
}
