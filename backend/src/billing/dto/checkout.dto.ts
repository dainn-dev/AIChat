import { IsIn } from 'class-validator';
import type { BillingPeriod, PaidTier } from '../../config/configuration';
import { BILLING_PERIODS, PAID_TIERS } from '../plan-term';

export class CheckoutDto {
  @IsIn(PAID_TIERS)
  tier: PaidTier;

  @IsIn(BILLING_PERIODS)
  period: BillingPeriod;
}
