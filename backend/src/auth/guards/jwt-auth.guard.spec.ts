import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Tier } from '../../common/tiers';
import { AccessTokenService } from '../access-token.service';
import { AccessTokenPayload } from '../jwt-payload';
import { JwtAuthGuard } from './jwt-auth.guard';

const SECRET = 'test-secret';
const payload: AccessTokenPayload = {
  sub: '20000000-0000-4000-8000-000000000001',
  sid: '10000000-0000-4000-8000-000000000000',
  email: 'a@b.com',
  tier: Tier.Free,
};

function contextWithAuthHeader(header?: string): {
  ctx: ExecutionContext;
  request: { headers: Record<string, string>; user?: AccessTokenPayload };
} {
  const request: {
    headers: Record<string, string>;
    user?: AccessTokenPayload;
  } = { headers: header ? { authorization: header } : {} };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { ctx, request };
}

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwt: JwtService;
  const sessions = { exists: jest.fn() };

  beforeEach(() => {
    jwt = new JwtService({});
    const config = {
      getOrThrow: jest.fn().mockReturnValue({ jwtAccessSecret: SECRET }),
    } as unknown as ConfigService;
    sessions.exists.mockReset().mockResolvedValue(true);
    guard = new JwtAuthGuard(
      new AccessTokenService(jwt, config, sessions as never),
    );
  });

  it('checks the issuing session and attaches the user only while active', async () => {
    const token = jwt.sign(payload, { secret: SECRET, expiresIn: '15m' });
    const { ctx, request } = contextWithAuthHeader(`Bearer ${token}`);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toMatchObject(payload);
    expect(sessions.exists).toHaveBeenCalledWith({
      where: {
        id: payload.sid,
        userId: payload.sub,
        revokedAt: expect.objectContaining({ type: 'isNull' }),
        expiresAt: expect.objectContaining({
          type: 'moreThan',
          value: expect.any(Date),
        }),
      },
    });

    sessions.exists.mockResolvedValue(false);
    const next = contextWithAuthHeader(`Bearer ${token}`);
    await expect(guard.canActivate(next.ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(next.request.user).toBeUndefined();
  });

  it('rejects pre-deploy JWTs without a session id', async () => {
    const { sub, tier, email } = payload;
    const token = jwt.sign(
      { sub, tier, email },
      { secret: SECRET, expiresIn: '15m' },
    );
    const { ctx } = contextWithAuthHeader(`Bearer ${token}`);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessions.exists).not.toHaveBeenCalled();
  });

  it('rejects a request with no Authorization header (AC-A5)', async () => {
    const { ctx } = contextWithAuthHeader();
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a non-bearer scheme', async () => {
    const { ctx } = contextWithAuthHeader('Basic abc123');
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a token signed with the wrong secret', async () => {
    const token = jwt.sign(payload, { secret: 'other-secret' });
    const { ctx } = contextWithAuthHeader(`Bearer ${token}`);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an expired token', async () => {
    const token = jwt.sign(payload, { secret: SECRET, expiresIn: -1 });
    const { ctx } = contextWithAuthHeader(`Bearer ${token}`);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
