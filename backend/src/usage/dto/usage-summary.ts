import type { UsageMetric } from '../usage.constants';
import type { MetricUsage } from '../usage.service';

/** Usage history plus the current pay-as-you-go wallet balance. */
export interface UsageSummary {
  /** Legacy fields kept so older Android clients continue decoding `/me`. */
  replies_used: number;
  replies_limit: null;
  screenshots_used: number;
  screenshots_limit: null;
  wallet: {
    currency: 'VND';
    balance_vnd: number;
  };
  /** Optional for backward compatibility; cost of the latest settled request. */
  last_charge_vnd?: number;
  metrics: Record<UsageMetric, MetricUsage>;
}
