import type { Sku, WalletPrice } from "@/lib/api";
import { describePrice, PRICE_GROUPS, SKU_DETAILS } from "@/lib/plans";

/** The price book grouped for customers; translating a message has its own group. */
export function PriceList({ prices }: { prices: WalletPrice[] }) {
  return (
    <div className="space-y-6">
      {PRICE_GROUPS.map((group) => {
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
                      <td className="px-4 py-3">{SKU_DETAILS[rule.sku].label}</td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums sm:whitespace-nowrap">{describePrice(rule)}</td>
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
