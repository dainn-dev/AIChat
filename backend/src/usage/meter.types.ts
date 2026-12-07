import { Charge } from '../wallet/price-book';
import { UsageEventStatus } from './entities/usage-event.entity';
import { Tier } from '../common/tiers';
import { UsageEstimate } from './usage-estimate';

export interface MeterRequest<T> {
  userId: string;
  tier: Tier;
  charge: Pick<Charge, 'sku' | 'metric' | 'units'> & { vnd?: number };
  estimate: UsageEstimate;
  surface: string;
  work: () => Promise<T>;
  now?: Date;
  holdTtlMs?: number;
  /** Override the default 1-second audio rounding at settlement (e.g. sub-cent SKUs). */
  audioBillingUnitMs?: number;
  /** Provider/model for audio cost attribution when this is a speech session. */
  audioProvider?: { provider: string; model: string };
}

export interface UsageEventRow {
  id: string;
  user_id: string;
  sku: Charge['sku'];
  metric: string;
  units: number;
  status: UsageEventStatus;
  held_vnd: number | string;
  input_tokens: number | string;
  output_tokens: number | string;
  audio_ms: number | string;
  images: number | string;
  provider_cost_micro_usd: number | string;
  price_version: string;
  provider?: string | null;
  model?: string | null;
}
