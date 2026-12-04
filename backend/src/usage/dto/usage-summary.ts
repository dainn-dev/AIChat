import type { MetricUsage } from '../usage.service';
import type { UsageMetric } from '../usage.constants';

/**
 * The usage block returned by `GET /me` and echoed in AI endpoint responses.
 * A `null` limit means "unlimited"; `0` means the plan does not include it.
 */
export interface UsageSummary {
  replies_used: number;
  replies_limit: number | null;
  screenshots_used: number;
  screenshots_limit: number | null;
  /** Every metered action in its current period (day or month, UTC). */
  metrics: Record<UsageMetric, MetricUsage>;
}
