import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { AuthConfig } from '../config/configuration';
import { Tier } from '../common/tiers';
import { linkEmail, MailService } from '../mail/mail.service';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  SessionView,
} from './dto/account.dto';
import {
  AuthTokensResponse,
  PublicUser,
  RefreshResponse,
  toPublicUser,
} from './dto/auth-response';
import { AuthSession, SessionClient } from './entities/auth-session.entity';
import { AuthToken, AuthTokenPurpose } from './entities/auth-token.entity';
import { User } from './entities/user.entity';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';

/** A new link of the same kind is not sent more often than this. */
export const RESEND_COOLDOWN_MS = 60_000;

const PG_UNIQUE_VIOLATION = '23505';

/**
 * Account flows of the web portal: email verification, password reset and
 * change, Google sign-in, profile, sessions and account deletion. Email
 * links carry single-use random tokens; only their hashes are stored.
 */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);
  private readonly cfg: AuthConfig;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(AuthSession)
    private readonly sessions: Repository<AuthSession>,
    @InjectRepository(AuthToken) private readonly tokens: Repository<AuthToken>,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly googleTokens: GoogleIdTokenVerifier,
    config: ConfigService,
  ) {
    this.cfg = config.getOrThrow<AuthConfig>('auth');
  }

  // ── Email verification ────────────────────────────────────

  /** After signup: best effort, never fails the signup. */
  async sendVerificationQuietly(userId: string): Promise<void> {
    try {
      const user = await this.users.findOne({ where: { id: userId } });
      if (user && !user.emailVerifiedAt) await this.sendVerification(user);
    } catch (err) {
      this.logger.warn(
        `verification email failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** `POST /me/email/verification`. */
  async requestVerification(userId: string): Promise<void> {
    const user = await this.mustFind(userId);
    if (user.emailVerifiedAt) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_VERIFIED',
        message: 'Your email is already verified.',
      });
    }
    if (await this.recentlySent(user.id, 'verify_email')) throw tooSoon();
    await this.sendVerification(user);
  }

  /** `POST /auth/email/verify`. */
  async verifyEmail(token: string): Promise<void> {
    const userId = await this.consume(token, 'verify_email');
    if (!userId) throw invalidLink();
    await this.users.update(
      { id: userId, emailVerifiedAt: IsNull() },
      { emailVerifiedAt: new Date() },
    );
  }

  private async sendVerification(user: User): Promise<void> {
    const token = await this.createToken(
      user.id,
      'verify_email',
      this.cfg.verifyEmailTtlHours * 3600_000,
    );
    await this.mail.send(
      linkEmail({
        to: user.email,
        subject: 'Verify your email for Chippi Assistant',
        intro:
          'Confirm that this is your email address to finish setting up your Chippi account.',
        action: 'Verify email',
        url: `${this.cfg.portalUrl}/verify-email?token=${token}`,
        outro: `This link expires in ${this.cfg.verifyEmailTtlHours} hours. If you did not create an account, ignore this email.`,
      }),
    );
  }

  // ── Password reset ────────────────────────────────────────

  /**
   * `POST /auth/password/forgot`. Always succeeds, whether or not the email
   * has an account, so the endpoint does not reveal which emails exist.
   */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.users.findOne({
      where: { email: this.auth.normalizeEmail(email) },
    });
    if (!user || (await this.recentlySent(user.id, 'reset_password'))) return;
    const token = await this.createToken(
      user.id,
      'reset_password',
      this.cfg.resetPasswordTtlMinutes * 60_000,
    );
    try {
      await this.mail.send(
        linkEmail({
          to: user.email,
          subject: 'Reset your Chippi Assistant password',
          intro: user.passwordHash
            ? 'Someone asked to reset the password of your Chippi account.'
            : 'Someone asked to set a password for your Chippi account (you sign in with Google today).',
          action: 'Choose a new password',
          url: `${this.cfg.portalUrl}/reset-password?token=${token}`,
          outro: `This link expires in ${this.cfg.resetPasswordTtlMinutes} minutes. If it was not you, ignore this email: your password stays the same.`,
        }),
      );
    } catch (err) {
      this.logger.error(
        `reset email failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      // Return the same response as for an unknown address during a mail outage.
    }
  }

  /**
   * `POST /auth/password/reset`. Sets the password, signs out every session
   * and counts as email verification (the link proved the inbox).
   */
  async resetPassword(token: string, password: string): Promise<void> {
    const userId = await this.consume(token, 'reset_password');
    if (!userId) throw invalidLink();
    const passwordHash = await bcrypt.hash(password, this.cfg.bcryptRounds);
    await this.users.manager.transaction(async (m) => {
      await m.query(
        `UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`,
        [userId, passwordHash],
      );
      await m.query(
        `UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await m.query(
        `UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'reset_password' AND used_at IS NULL`,
        [userId],
      );
    });
  }

  /** `POST /me/password`: change (or first set) the password. */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<RefreshResponse> {
    const user = await this.mustFind(userId);
    if (user.passwordHash) {
      const ok =
        dto.current_password &&
        (await bcrypt.compare(dto.current_password, user.passwordHash));
      if (!ok)
        throw new ForbiddenException({
          code: 'WRONG_PASSWORD',
          message: 'The current password is wrong.',
        });
    }
    user.passwordHash = await bcrypt.hash(
      dto.new_password,
      this.cfg.bcryptRounds,
    );
    await this.users.save(user);
    // Every other device signs in again; this client gets a fresh session.
    await this.sessions.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return this.auth.issueSession(user, dto.client);
  }

  // ── Google ────────────────────────────────────────────────

  /**
   * `POST /auth/google`. Signs in the account linked to this Google id; else
   * links the account with the same (Google-verified) email; else creates
   * one, verified, without a password.
   */
  async google(
    idToken: string,
    client?: SessionClient,
  ): Promise<AuthTokensResponse & { created: boolean }> {
    if (!this.googleTokens.enabled) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_DISABLED',
        message: 'Google sign-in is not available.',
      });
    }
    const id = await this.googleTokens.verify(idToken);
    if (!id) throw new UnauthorizedException('Invalid Google sign-in.');

    let user = await this.users.findOne({ where: { googleSub: id.sub } });
    let created = false;
    if (!user) {
      if (!id.emailVerified) {
        throw new UnauthorizedException('Your Google email is not verified.');
      }
      user = await this.users.findOne({ where: { email: id.email } });
      if (user) {
        if (user.googleSub) {
          // Already linked to another Google account.
          throw new ConflictException({
            code: 'GOOGLE_ACCOUNT_MISMATCH',
            message: 'This email is linked to a different Google account.',
          });
        }
        if (!user.emailVerifiedAt) {
          throw new ConflictException({
            code: 'EMAIL_VERIFICATION_REQUIRED',
            message:
              'Verify this account by email or reset its password before connecting Google.',
          });
        }
        user.googleSub = id.sub;
        user = await this.users.save(user);
      } else {
        try {
          user = await this.users.save(
            this.users.create({
              email: id.email,
              passwordHash: null,
              displayName: id.name,
              tier: Tier.Free,
              googleSub: id.sub,
              emailVerifiedAt: new Date(),
            }),
          );
          created = true;
        } catch (err) {
          if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
            throw new ConflictException('Try signing in again.');
          }
          throw err;
        }
      }
    }
    const tokens = await this.auth.issueSession(user, client);
    return { user: toPublicUser(user), ...tokens, created };
  }

  // ── Profile and sessions ──────────────────────────────────

  async updateProfile(
    userId: string,
    displayName: string,
  ): Promise<PublicUser> {
    const user = await this.mustFind(userId);
    user.displayName = displayName.trim() || null;
    return toPublicUser(await this.users.save(user));
  }

  async listSessions(userId: string): Promise<SessionView[]> {
    const rows = await this.sessions.find({
      where: { userId, revokedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      order: { createdAt: 'DESC' },
      take: 50,
    });
    return rows.map((s) => ({
      id: s.id,
      client: s.client,
      created_at: s.createdAt.toISOString(),
      expires_at: s.expiresAt.toISOString(),
    }));
  }

  /** Owner-scoped: another user's session id is a 404. */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const res = await this.sessions.update(
      { id: sessionId, userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (!res.affected) throw new NotFoundException('Session not found.');
  }

  /** `POST /me/sessions`: a session for the extension, handed over by the portal. */
  async createSession(
    userId: string,
    client: SessionClient,
  ): Promise<RefreshResponse> {
    return this.auth.issueSession(await this.mustFind(userId), client);
  }

  // ── Deletion ──────────────────────────────────────────────

  /**
   * `DELETE /me`: erases the account and everything that cascades from it
   * (sessions, conversations, messages, screenshots, memories, tokens) plus
   * the usage counters, which have no foreign key. Irreversible.
   */
  async deleteAccount(userId: string, dto: DeleteAccountDto): Promise<void> {
    const user = await this.mustFind(userId);
    if (this.auth.normalizeEmail(dto.confirm_email) !== user.email) {
      throw new BadRequestException({
        code: 'CONFIRMATION_MISMATCH',
        message: 'Type your account email to confirm.',
      });
    }
    if (user.passwordHash) {
      const ok =
        dto.password && (await bcrypt.compare(dto.password, user.passwordHash));
      if (!ok)
        throw new ForbiddenException({
          code: 'WRONG_PASSWORD',
          message: 'The password is wrong.',
        });
    }
    await this.eraseUser(userId);
  }

  async deleteMobileAccount(userId: string, password: string): Promise<void> {
    const user = await this.mustFind(userId);
    if (
      !user.passwordHash ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      throw new ForbiddenException({
        code: 'INVALID_PASSWORD',
        message: 'The password is not correct.',
      });
    }
    await this.eraseUser(userId);
  }

  private async eraseUser(userId: string): Promise<void> {
    await this.users.manager.transaction(async (m) => {
      await m.query(`DELETE FROM usage_counters WHERE user_id = $1`, [userId]);
      await m.query(`DELETE FROM spend_counters WHERE user_id = $1`, [userId]);
      await m.query(`DELETE FROM users WHERE id = $1`, [userId]);
    });
  }

  // ── Tokens ────────────────────────────────────────────────

  private async createToken(
    userId: string,
    purpose: AuthTokenPurpose,
    ttlMs: number,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.tokens.save(
      this.tokens.create({
        userId,
        purpose,
        tokenHash: this.auth.hashToken(token),
        expiresAt: new Date(Date.now() + ttlMs),
        usedAt: null,
      }),
    );
    return token;
  }

  /** Marks the token used and returns its user, atomically; null if invalid. */
  private async consume(
    token: string,
    purpose: AuthTokenPurpose,
  ): Promise<string | null> {
    const rows: { user_id: string }[] = await this.tokens.manager.query(
      `UPDATE auth_tokens SET used_at = now()
        WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
        RETURNING user_id`,
      [this.auth.hashToken(token), purpose],
    );
    // TypeORM returns [rows, count] for UPDATE … RETURNING on Postgres.
    const list = Array.isArray(rows[0])
      ? (rows[0] as unknown as { user_id: string }[])
      : rows;
    return list[0]?.user_id ?? null;
  }

  private async recentlySent(
    userId: string,
    purpose: AuthTokenPurpose,
  ): Promise<boolean> {
    return this.tokens.exists({
      where: {
        userId,
        purpose,
        createdAt: MoreThan(new Date(Date.now() - RESEND_COOLDOWN_MS)),
      },
    });
  }

  private async mustFind(userId: string): Promise<User> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User no longer exists.');
    return user;
  }
}

const invalidLink = () =>
  new BadRequestException({
    code: 'INVALID_LINK',
    message: 'This link is invalid or has expired.',
  });

const tooSoon = () =>
  new HttpException(
    {
      code: 'TOO_SOON',
      message: 'An email was just sent. Wait a minute before asking again.',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
