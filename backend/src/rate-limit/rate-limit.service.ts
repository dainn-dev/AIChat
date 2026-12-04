import { createHmac } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { RateLimitConfig } from '../config/configuration';
import { RateLimitPolicy } from './rate-limit.decorator';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
}

interface CounterRow {
  count: string | number;
  window_ends_at: Date | string;
}

/**
 * Cross-process fixed-window counters in PostgreSQL. Only an HMAC of the
 * subject is stored, never an IP address, email address, token or user id.
 */
@Injectable()
export class RateLimitService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RateLimitService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private readonly keySecret: string;

  constructor(
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.keySecret = config.getOrThrow<RateLimitConfig>('rateLimit').keySecret;
  }

  onModuleInit(): void {
    this.cleanupTimer = setInterval(
      () => void this.cleanup(),
      CLEANUP_INTERVAL_MS,
    );
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  async consume(
    policy: RateLimitPolicy,
    subject: string,
    now = new Date(),
  ): Promise<RateLimitResult> {
    const keyHash = this.hash(`${policy.name}:${policy.subject}:${subject}`);
    const newWindowEnd = new Date(now.getTime() + policy.windowMs);
    const rows = await this.dataSource.query<CounterRow[]>(
      `
        INSERT INTO request_rate_limits
          (key_hash, window_started_at, window_ends_at, count, updated_at)
        VALUES ($1, $2, $3, 1, $2)
        ON CONFLICT (key_hash) DO UPDATE SET
          count = CASE
            WHEN request_rate_limits.window_ends_at <= $2 THEN 1
            ELSE request_rate_limits.count + 1
          END,
          window_started_at = CASE
            WHEN request_rate_limits.window_ends_at <= $2 THEN $2
            ELSE request_rate_limits.window_started_at
          END,
          window_ends_at = CASE
            WHEN request_rate_limits.window_ends_at <= $2 THEN $3
            ELSE request_rate_limits.window_ends_at
          END,
          updated_at = $2
        RETURNING count, window_ends_at
      `,
      [keyHash, now, newWindowEnd],
    );
    const row = rows[0];
    if (!row) throw new Error('Rate-limit counter did not return a row.');
    const count = Number(row.count);
    const resetAt = new Date(row.window_ends_at);
    return {
      allowed: count <= policy.limit,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - count),
      resetAt,
    };
  }

  private hash(value: string): string {
    return createHmac('sha256', this.keySecret).update(value).digest('hex');
  }

  private async cleanup(): Promise<void> {
    try {
      // Keep ended counters for a day so cleanup never churns active keys.
      await this.dataSource.query(
        `DELETE FROM request_rate_limits
         WHERE window_ends_at < now() - interval '1 day'`,
      );
    } catch (error) {
      this.logger.warn(
        `Rate-limit cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
