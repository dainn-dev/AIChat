import type { Sku, WalletPrice } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { marketingCopy, priceGroups, priceLabel } from "@/lib/marketing-copy";
import { describePrice, SKU_DETAILS } from "@/lib/plans";

/** The price book grouped for customers; translating a message has its own group. */
export function PriceList({ prices, locale = "en" }: { prices: WalletPrice[]; locale?: Locale }) {
  return (
    <div className="space-y-6">
      {priceGroups(locale).map((group) => {
        // Listed in SKU_DETAILS order, so each group leads with its main item.
        const rules = (Object.keys(SKU_DETAILS) as Sku[])
          .filter((sku) => !SKU_DETAILS[sku].hidden && SKU_DETAILS[sku].group === group.id)
          .map((sku) => prices.find((rule) => rule.sku === sku))
          .filter((rule): rule is WalletPrice => rule !== undefined);
        if (!rules.length) return null;
        return (
          <div key={group.id}>
            <h3 className="mb-2 font-semibold">{group.title}</h3>
            <div className="card overflow-hidden p-0">
              <table className="w-full text-left text-sm">
                <tbody>
                  {rules.map((rule) => (
                    <tr key={rule.sku} className="border-b border-line/60 last:border-0">
                      <td className="px-4 py-3">{priceLabel(locale, rule.sku)}</td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums sm:whitespace-nowrap">{describePrice(rule, marketingCopy[locale].priceUnits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {group.note ? <p className="mt-2 text-xs text-muted">{group.note}</p> : null}
          </div>
        );
      })}
    </div>
  );
}
