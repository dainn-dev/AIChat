import { HttpException, HttpStatus } from '@nestjs/common';
import { METRIC_PERIOD, UsageMetric } from '../usage.constants';

/**
 * Thrown when a finite quota (e.g. Free = 20 replies/day) is reached.
 *
 * Mapped to HTTP 429 with a stable `QUOTA_EXCEEDED` code. The response object
 * carries `code`/`details`, which `AllExceptionsFilter` surfaces in the common
 * error envelope so clients can render which metric was exhausted.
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
