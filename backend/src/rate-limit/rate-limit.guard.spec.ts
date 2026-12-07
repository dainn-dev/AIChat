import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitPolicy } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';

const ipPolicy: RateLimitPolicy = {
  name: 'login-ip',
  limit: 10,
  windowMs: 60_000,
  subject: 'ip',
};
const emailPolicy: RateLimitPolicy = {
  name: 'login-email',
  limit: 3,
  windowMs: 60_000,
  subject: 'body',
  bodyField: 'email',
  normalize: 'lowercase',
};

function context(request: Record<string, unknown>, setHeader = jest.fn()) {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader }),
    }),
  } as unknown as ExecutionContext;
}

describe('RateLimitGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let limits: { consume: jest.Mock };
  let guard: RateLimitGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    limits = { consume: jest.fn() };
    guard = new RateLimitGuard(
      reflector as unknown as Reflector,
      limits as unknown as RateLimitService,
    );
  });

  it('allows handlers without rate-limit metadata', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    await expect(guard.canActivate(context({}))).resolves.toBe(true);
    expect(limits.consume).not.toHaveBeenCalled();
  });

  it('normalizes and consumes every decorated subject', async () => {
    reflector.getAllAndOverride.mockReturnValue([ipPolicy, emailPolicy]);
    limits.consume.mockResolvedValue({
      allowed: true,
      limit: 10,
      remaining: 9,
      resetAt: new Date(Date.now() + 60_000),
    });
    const request = {
      ip: '203.0.113.1',
      body: { email: ' Person@Example.COM ' },
      socket: {},
    };

    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(limits.consume).toHaveBeenNthCalledWith(1, ipPolicy, '203.0.113.1');
    expect(limits.consume).toHaveBeenNthCalledWith(
      2,
      emailPolicy,
      'person@example.com',
    );
  });

  it('keeps case-sensitive token subjects exact', async () => {
    const tokenPolicy: RateLimitPolicy = {
      ...emailPolicy,
      name: 'refresh-token',
      bodyField: 'refresh_token',
      normalize: undefined,
    };
    reflector.getAllAndOverride.mockReturnValue([tokenPolicy]);
    limits.consume.mockResolvedValue({
      allowed: true,
      limit: 3,
      remaining: 2,
      resetAt: new Date(Date.now() + 60_000),
    });

    await guard.canActivate(
      context({
        ip: '203.0.113.1',
        body: { refresh_token: ' AbC-123 ' },
        socket: {},
      }),
    );
    expect(limits.consume).toHaveBeenCalledWith(tokenPolicy, 'AbC-123');
  });

  it('returns a stable 429 and retry headers when a counter is exhausted', async () => {
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-12-04T12:00:00.000Z').getTime());
    reflector.getAllAndOverride.mockReturnValue([ipPolicy]);
    limits.consume.mockResolvedValue({
      allowed: false,
      limit: 10,
      remaining: 0,
      resetAt: new Date('2026-12-04T12:00:30.000Z'),
    });
    const setHeader = jest.fn();

    let thrown: unknown;
    try {
      await guard.canActivate(
        context({ ip: '203.0.113.1', socket: {} }, setHeader),
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(429);
    expect((thrown as HttpException).getResponse()).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Try again later.',
      details: { retry_after_seconds: 30 },
    });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    jest.restoreAllMocks();
  });

  it('requires authentication before a user-scoped policy', async () => {
    reflector.getAllAndOverride.mockReturnValue([
      { ...ipPolicy, subject: 'user' },
    ]);
    await expect(
      guard.canActivate(context({ ip: '203.0.113.1', socket: {} })),
    ).rejects.toThrow('requires JwtAuthGuard first');
  });
});
