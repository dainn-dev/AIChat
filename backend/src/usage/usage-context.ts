import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import type { Tier } from '../common/tiers';
import type { Charge } from '../wallet/price-book';
import type { UsageService } from './usage.service';

export interface UsageContextValue {
  usageEventId: string;
  /** Versioned customer price book pinned for this request or session. */
  priceVersion?: string;
  /** Session-level speech metadata for grouping translation calls into STT billing. */
  session?: {
    userId: string;
    tier: Tier;
    charge: Charge;
    surface: string;
    usageService: UsageService;
  };
}

/** Request-local link between a customer operation and all provider calls it makes. */
@Injectable()
export class UsageContext {
  private readonly storage = new AsyncLocalStorage<UsageContextValue>();

  run<T>(
    usageEventId: string,
    work: () => Promise<T>,
    priceVersion?: string,
  ): Promise<T> {
    return this.storage.run({ usageEventId, priceVersion }, work);
  }

  runSession<T>(
    context: UsageContextValue & {
      session: NonNullable<UsageContextValue['session']>;
    },
    work: () => Promise<T>,
  ): Promise<T> {
    return this.storage.run(context, work);
  }

  current(): UsageContextValue | undefined {
    return this.storage.getStore();
  }
}
