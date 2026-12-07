import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { RateLimitPolicy } from './rate-limit.decorator';
import { RateLimitService } from './rate-limit.service';

const policy: RateLimitPolicy = {
  name: 'auth-login-ip',
  limit: 2,
  windowMs: 60_000,
  subject: 'ip',
};

describe('RateLimitService', () => {
  const now = new Date('2026-12-04T12:00:00.000Z');
  const resetAt = new Date('2026-12-04T12:01:00.000Z');
  let query: jest.Mock;
  let service: RateLimitService;

  beforeEach(() => {
    query = jest.fn();
    service = new RateLimitService(
      { query } as unknown as DataSource,
      {
        getOrThrow: jest.fn().mockReturnValue({ keySecret: 'x'.repeat(32) }),
      } as unknown as ConfigService,
    );
  });

  it('atomically creates or advances a fixed-window counter', async () => {
    query.mockResolvedValue([{ count: 1, window_ends_at: resetAt }]);

    await expect(service.consume(policy, '203.0.113.9', now)).resolves.toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetAt,
    });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT (key_hash) DO UPDATE');
    expect(sql).toContain('request_rate_limits.count + 1');
    expect(params[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(params[0]).not.toContain('203.0.113.9');
    expect(params.slice(1)).toEqual([now, resetAt]);
  });

  it('denies attempts above the limit while keeping the reset time', async () => {
    query.mockResolvedValue([
      { count: '3', window_ends_at: resetAt.toISOString() },
    ]);

    await expect(service.consume(policy, '203.0.113.9', now)).resolves.toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetAt,
    });
  });

  it('separates counters by policy name and subject type', async () => {
    query.mockResolvedValue([{ count: 1, window_ends_at: resetAt }]);
    await service.consume(policy, 'same', now);
    await service.consume({ ...policy, name: 'auth-signup-ip' }, 'same', now);
    await service.consume({ ...policy, subject: 'body' }, 'same', now);

    const hashes = query.mock.calls.map((call) => call[1][0]);
    expect(new Set(hashes).size).toBe(3);
  });
});
