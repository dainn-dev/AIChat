import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_POLICIES = 'rate-limit:policies';

export type RateLimitSubject = 'ip' | 'user' | 'body' | 'ip-body';

/** One fixed-window request limit. Subjects are HMACed before persistence. */
export interface RateLimitPolicy {
  /** Stable internal name; separates counters belonging to different actions. */
  name: string;
  limit: number;
  windowMs: number;
  subject: RateLimitSubject;
  /** Required for `body` and `ip-body`; supports a single top-level field. */
  bodyField?: string;
  /** Use for case-insensitive identifiers such as email. Tokens stay exact. */
  normalize?: 'lowercase';
}

/** Apply one or more database-backed limits to a controller handler. */
export const RateLimit = (...policies: RateLimitPolicy[]) =>
  SetMetadata(RATE_LIMIT_POLICIES, policies);
