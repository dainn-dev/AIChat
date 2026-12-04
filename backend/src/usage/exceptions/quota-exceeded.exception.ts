import { HttpException, HttpStatus } from '@nestjs/common';
import { METRIC_PERIOD, UsageMetric } from '../usage.constants';

/**
 * Legacy pre-wallet quota error, retained only for old tests/compatibility.
 * Current metered actions use `INSUFFICIENT_BALANCE` (HTTP 402) instead.
 */
export class QuotaExceededException extends HttpException {
  constructor(metric: UsageMetric, limit: number) {
    const period = METRIC_PERIOD[metric];
    super(
      {
        code: 'QUOTA_EXCEEDED',
        message: `${period === 'month' ? 'Monthly' : 'Daily'} ${metric} limit reached. Upgrade your plan for more.`,
        details: {
          metric,
          limit,
          scope: period === 'month' ? 'monthly' : 'daily',
        },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
