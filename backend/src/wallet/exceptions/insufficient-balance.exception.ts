import { HttpException, HttpStatus } from '@nestjs/common';
import { UsageMetric } from '../../usage/usage.constants';

/** Wallet does not have enough VND to reserve the requested work. */
export class InsufficientBalanceException extends HttpException {
  constructor(input: {
    metric: UsageMetric;
    units: number;
    requiredVnd: number;
    balanceVnd: number;
  }) {
    super(
      {
        code: 'INSUFFICIENT_BALANCE',
        message: 'Your wallet balance is too low. Add funds to continue.',
        details: {
          metric: input.metric,
          units: input.units,
          required_vnd: input.requiredVnd,
          balance_vnd: input.balanceVnd,
        },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
