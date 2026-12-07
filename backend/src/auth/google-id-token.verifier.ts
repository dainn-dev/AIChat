import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthConfig } from '../config/configuration';

const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/**
 * Checks a Google ID token (the `credential` of Google Identity Services)
 * with Google's `tokeninfo` endpoint, which validates the signature and
 * expiry. Then checks the audience is one of `GOOGLE_CLIENT_IDS` and the
 * issuer is Google. Returns null for any invalid token.
 */
@Injectable()
export class GoogleIdTokenVerifier {
  private readonly logger = new Logger(GoogleIdTokenVerifier.name);
  private readonly clientIds: Set<string>;

  constructor(config: ConfigService) {
    this.clientIds = new Set(
      config.getOrThrow<AuthConfig>('auth').googleClientIds,
    );
  }

  get enabled(): boolean {
    return this.clientIds.size > 0;
  }

  async verify(
    idToken: string,
    now = Date.now(),
  ): Promise<GoogleIdentity | null> {
    if (!this.enabled) return null;
    let res: Response;
    try {
      res = await fetch(
        `${TOKENINFO_URL}?id_token=${encodeURIComponent(idToken)}`,
        {
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch (err) {
      this.logger.warn(
        `Google tokeninfo unreachable: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
    if (!res.ok) return null;
    const info = (await res.json()) as Record<string, string | undefined>;
    const exp = Number(info.exp) * 1000;
    if (
      !info.sub ||
      !info.email ||
      !info.aud ||
      !this.clientIds.has(info.aud) ||
      !ISSUERS.has(info.iss ?? '') ||
      !(exp > now)
    ) {
      return null;
    }
    return {
      sub: info.sub,
      email: info.email.trim().toLowerCase(),
      emailVerified: info.email_verified === 'true',
      name: info.name?.trim() || null,
    };
  }
}
