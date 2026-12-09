import { Tier } from '../common/tiers';

/**
 * Claims carried by the short-lived access JWT. `sub` is the user id.
 * `sid` is the issuing `auth_sessions` row id: it binds this access token to
 * that refresh-token session, so logout / password change / explicit session
 * revocation (which set `auth_sessions.revoked_at`) also cut off any access
 * token already issued under that session — `AccessTokenService` checks it
 * on every request. `iat`/`exp` are added by `jsonwebtoken`.
 */
export interface AccessTokenPayload {
  sub: string;
  sid: string;
  email: string;
  tier: Tier;
}

/** The request user attached by {@link JwtAuthGuard}. */
export type AuthenticatedUser = AccessTokenPayload;
