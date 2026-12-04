import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { AccessTokenPayload } from '../auth/jwt-payload';
import { RATE_LIMIT_POLICIES, RateLimitPolicy } from './rate-limit.decorator';
import { RateLimitService } from './rate-limit.service';

type AuthenticatedRequest = Request & { user?: AccessTokenPayload };

/** Resolves decorated subjects and consumes their shared PostgreSQL counters. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policies = this.reflector.getAllAndOverride<RateLimitPolicy[]>(
      RATE_LIMIT_POLICIES,
      [context.getHandler(), context.getClass()],
    );
    if (!policies?.length) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<Response>();

    for (const policy of policies) {
      const subject = this.subject(policy, request);
      // Invalid/missing body fields are rejected by validation later. Every
      // public handler also has an IP policy, so they are still bounded.
      if (subject === null) continue;
      const result = await this.limits.consume(policy, subject);
      if (result.allowed) continue;

      const retryAfter = Math.max(
        1,
        Math.ceil((result.resetAt.getTime() - Date.now()) / 1000),
      );
      response.setHeader('Retry-After', String(retryAfter));
      response.setHeader('X-RateLimit-Limit', String(result.limit));
      response.setHeader('X-RateLimit-Remaining', '0');
      response.setHeader(
        'X-RateLimit-Reset',
        String(Math.ceil(result.resetAt.getTime() / 1000)),
      );
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Try again later.',
          details: { retry_after_seconds: retryAfter },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private subject(
    policy: RateLimitPolicy,
    request: AuthenticatedRequest,
  ): string | null {
    const ip = request.ip || request.socket?.remoteAddress || 'unknown';
    if (policy.subject === 'ip') return ip;
    if (policy.subject === 'user') {
      if (!request.user?.sub) {
        throw new Error(
          `Rate-limit policy ${policy.name} requires JwtAuthGuard first.`,
        );
      }
      return request.user.sub;
    }

    const raw = policy.bodyField
      ? (request.body as Record<string, unknown> | undefined)?.[
          policy.bodyField
        ]
      : undefined;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const trimmed = raw.trim();
    const field =
      policy.normalize === 'lowercase' ? trimmed.toLowerCase() : trimmed;
    return policy.subject === 'ip-body' ? `${ip}:${field}` : field;
  }
}
