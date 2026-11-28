/** A prepaid pack of AI credits (1 credit = 1 AI call past the free daily quota). */
export interface CreditPack {
  id: string;
  credits: number;
  priceVnd: number;
}

/** Defaults when `CREDIT_PACKS` is unset. Tune them in env, not code. */
export const DEFAULT_CREDIT_PACKS = 'p500=500:29000,p2000=2000:99000';

const PACK_ID = /^[a-z0-9_-]{1,32}$/;

/**
 * Parse `CREDIT_PACKS`: comma-separated `id=credits:priceVnd`, e.g.
 * `p500=500:29000,p2000=2000:99000`. Malformed entries throw at boot: a typo
 * must not sell credits at the wrong price.
 */
export function parseCreditPacks(raw: string | undefined): CreditPack[] {
  const source = raw?.trim() ? raw : DEFAULT_CREDIT_PACKS;
  const packs = source
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = /^([^=]+)=(\d+):(\d+)$/.exec(entry);
      const id = match?.[1].trim() ?? '';
      const credits = Number(match?.[2]);
      const priceVnd = Number(match?.[3]);
      if (
        !match ||
        !PACK_ID.test(id) ||
        !Number.isSafeInteger(credits) ||
        credits <= 0 ||
        !Number.isSafeInteger(priceVnd) ||
        // payOS rejects amounts below a few thousand VND; 1,000 is a floor.
        priceVnd < 1000
      ) {
        throw new Error(
          `Invalid CREDIT_PACKS entry "${entry}" (expected id=credits:priceVnd)`,
        );
      }
      return { id, credits, priceVnd };
    });
  const ids = new Set(packs.map((p) => p.id));
  if (ids.size !== packs.length) {
    throw new Error('CREDIT_PACKS has duplicate pack ids');
  }
  return packs;
}
