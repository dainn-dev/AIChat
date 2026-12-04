import "server-only";
import { api, type PlanPrices } from "./api";

/** Prices from the backend; null when it cannot be reached (the page still renders). */
export async function getPlanPrices(): Promise<PlanPrices | null> {
  try {
    return await api<PlanPrices>("/v1/billing/plans");
  } catch {
    return null;
  }
}
