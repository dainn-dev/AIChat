import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { AuthConfig } from '../config/configuration';
import { AuthSession } from './entities/auth-session.entity';
import { AccessTokenPayload } from './jwt-payload';

@Injectable()
export class AccessTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectRepository(AuthSession)
    private readonly sessions: Repository<AuthSession>,
  ) {}

  async authenticate(token: string): Promise<AccessTokenPayload | null> {
    const { jwtAccessSecret } = this.config.getOrThrow<AuthConfig>('auth');
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: jwtAccessSecret,
        algorithms: ['HS256'],
      });
    } catch {
      return null;
    }
    if (!isUUID(payload?.sid) || !isUUID(payload?.sub)) return null;

    const active = await this.sessions.exists({
      where: {
        id: payload.sid,
        userId: payload.sub,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
    });
    return active ? payload : null;
  }
}
