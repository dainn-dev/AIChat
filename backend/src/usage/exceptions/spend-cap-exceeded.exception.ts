import { HttpException, HttpStatus } from '@nestjs/common';

/** Legacy pre-wallet spend-cap response, retained only for compatibility tests. */
export class SpendCapExceededException extends HttpException {
  constructor(capMicroUsd: number) {
    super(
      {
        code: 'SPEND_CAP_EXCEEDED',
        message: 'Daily spend cap reached. Please try again tomorrow.',
        details: {
          scope: 'daily',
          cap_usd: capMicroUsd / 1_000_000,
        },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
