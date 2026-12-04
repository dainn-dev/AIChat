import "server-only";
import { api, type WalletBillingConfig } from "./api";

/** Public wallet prices and top-up boundaries; null if the API is unreachable. */
export async function getWalletConfig(): Promise<WalletBillingConfig | null> {
  try {
    return await api<WalletBillingConfig>("/v1/billing/config");
  } catch {
    return null;
  }
}
