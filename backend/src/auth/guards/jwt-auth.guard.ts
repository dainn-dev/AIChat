import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { AccessTokenService } from '../access-token.service';
import { AccessTokenPayload } from '../jwt-payload';

/**
 * Guards protected routes (FR-A5): requires a valid `Authorization: Bearer
 * <access_token>`. On success the decoded payload is attached to
 * `request.user`; on any failure a 401 is thrown.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly accessTokens: AccessTokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing or malformed bearer token.');
    }

    const payload = await this.accessTokens.authenticate(token);
    if (!payload) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
    (request as Request & { user: AccessTokenPayload }).user = payload;
    return true;
  }

  private extractBearerToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (!header) return null;
    const [scheme, value] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !value) return null;
    return value.trim() || null;
  }
}
