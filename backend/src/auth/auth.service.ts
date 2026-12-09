import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { AuthConfig } from '../config/configuration';
import { Tier } from '../common/tiers';
import { UsageService } from '../usage/usage.service';
import { Tier as UsageTier } from '../usage/usage.constants';
import { AuthSession, SessionClient } from './entities/auth-session.entity';
import { User } from './entities/user.entity';
import { AccessTokenPayload } from './jwt-payload';
import {
  AuthTokensResponse,
  MeResponse,
  RefreshResponse,
  SettingsResponse,
  toPublicUser,
  toSettingsView,
} from './dto/auth-response';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { expirePlanIfDue } from '../billing/plan-term';
import { ConversationErasureService } from '../conversations/conversation-erasure.service';
import {
  erasureTimeoutAsUnavailable,
  retryOnceOnDeadlock,
} from '../common/pg-errors';

/** Postgres unique-violation SQLSTATE. */
const PG_UNIQUE_VIOLATION = '23505';

@Injectable()
export class AuthService {
  private readonly authConfig: AuthConfig;

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(AuthSession)
    private readonly sessions: Repository<AuthSession>,
    private readonly usage: UsageService,
    private readonly jwt: JwtService,
    config: ConfigService,
    private readonly erasure: ConversationErasureService,
  ) {
    this.authConfig = config.getOrThrow<AuthConfig>('auth');
  }

  /** FR-A1, FR-A6: create a `free`-tier user and issue an initial session. */
  async signup(input: {
    email: string;
    password: string;
    displayName?: string;
    client?: SessionClient;
  }): Promise<AuthTokensResponse> {
    const email = this.normalizeEmail(input.email);

    if (await this.users.exists({ where: { email } })) {
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(
      input.password,
      this.authConfig.bcryptRounds,
    );

    const user = this.users.create({
      email,
      passwordHash,
      displayName: input.displayName ?? null,
      tier: Tier.Free,
    });

    let saved: User;
    try {
      saved = await this.users.save(user);
    } catch (err) {
      // Guards against a race between the existence check and insert.
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        throw new ConflictException(
          'An account with this email already exists.',
        );
      }
      throw err;
    }

    const tokens = await this.issueSession(saved, input.client);
    return { user: toPublicUser(saved), ...tokens };
  }

  /** FR-A2: verify credentials and issue a session. */
  async login(input: {
    email: string;
    password: string;
    client?: SessionClient;
  }): Promise<AuthTokensResponse> {
    const email = this.normalizeEmail(input.email);
    const user = await this.users.findOne({ where: { email } });

    // Same error whether the email is unknown or the password is wrong, so we
    // don't leak which emails are registered.
    // Google-only accounts have no password until they set one.
    const ok =
      user?.passwordHash &&
      (await bcrypt.compare(input.password, user.passwordHash));
    if (!ok) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const tokens = await this.issueSession(user, input.client);
    return { user: toPublicUser(user), ...tokens };
  }

  /** FR-A3: rotate the single-use refresh token without replacing its session. */
  async refresh(refreshToken: string): Promise<RefreshResponse> {
    const refreshTokenHash = this.hashToken(refreshToken);
    const session = await this.sessions.findOne({
      where: { refreshTokenHash },
    });
    const invalid = () =>
      new UnauthorizedException('Invalid or expired refresh token.');
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw invalid();
    }

    const user = await this.users.findOne({ where: { id: session.userId } });
    if (!user) throw invalid();
    await this.expirePlan(user);

    const next = this.newRefreshToken();
    const accessToken = await this.signAccessToken(user, session.id);
    // Consume only the exact token read above. Concurrent rotations and
    // revocations cannot both update this row with the same credentials.
    const result = await this.sessions.update(
      {
        id: session.id,
        refreshTokenHash,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
      { refreshTokenHash: next.hash, expiresAt: next.expiresAt },
    );
    if (!result.affected) throw invalid();
    return { access_token: accessToken, refresh_token: next.token };
  }

  /** FR-A4: revoke the session identified by its current refresh token. */
  async logout(refreshToken: string): Promise<void> {
    await this.sessions.update(
      { refreshTokenHash: this.hashToken(refreshToken), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  /** Backs `GET /me`: current user + tier + today's usage against limits. */
  async getMe(userId: string): Promise<MeResponse> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User no longer exists.');
    }
    await this.expirePlan(user);

    // Read today's usage from the canonical metric-based `usage_counters` via
    // UsageService — the same source the quota-enforcement path writes to, so
    // `GET /me` and enforcement never disagree (DAI-145). `Tier` enums in
    // `common` and `usage` share identical string values.
    const usage = await this.usage.getUsageSummary(
      user.id,
      user.tier as unknown as UsageTier,
    );

    return {
      user: toPublicUser(user),
      tier: user.tier,
      usage,
      settings: toSettingsView(user),
    };
  }

  /**
   * Backs `PATCH /me/settings`: toggles the memory opt-in that gates keyboard
   * conversation persistence (Android Phase 0) and/or the model-training
   * consent (docs/model-training.md). Fields not sent keep their value.
   *
   * `training_opt_in: true` starts the consent window
   * (`training_opt_in_at = now()`, kept if already opted in); `false` clears
   * it, so the next training export leaves this user out. Models already
   * trained are not changed by it (documented in the consent text).
   *
   * Every request with `memory_opt_in: false` also purges every
   * keyboard-captured conversation and the memories only they backed, in the
   * same transaction as the flag change (product question 4), whatever the
   * stored value was. That makes it idempotent, and it also cleans up users
   * who opted out before opt-out erased anything (when nothing is left it
   * costs one empty `SELECT`). The user row is locked first
   * (`FOR NO KEY UPDATE`), which conflicts with the `FOR SHARE` re-check in
   * keyboard capture, so no capture can land after the purge. Screenshot/share
   * data is untouched. `memory_opt_in: true` only writes the flag.
   *
   * The purge transaction is bounded by `lock_timeout`/`statement_timeout`
   * (a timeout → `503 ERASURE_TIMEOUT`, nothing changed) and retried once
   * if Postgres picks it as a deadlock victim.
   */
  async updateSettings(
    userId: string,
    dto: UpdateSettingsDto,
  ): Promise<SettingsResponse> {
    const purge = dto.memory_opt_in === false;
    try {
      return await retryOnceOnDeadlock(() =>
        this.users.manager.transaction(async (manager) => {
          if (purge) await this.erasure.applyPurgeTimeouts(manager);
          const rows: Array<{
            id: string;
            memory_opt_in?: boolean;
            training_opt_in?: boolean;
          }> = await manager.query(
            `SELECT id, memory_opt_in, training_opt_in FROM users WHERE id = $1 FOR NO KEY UPDATE`,
            [userId],
          );
          if (rows.length === 0) {
            throw new UnauthorizedException('User no longer exists.');
          }
          if (dto.memory_opt_in !== undefined) {
            await manager.query(
              `UPDATE users SET memory_opt_in = $2, updated_at = now() WHERE id = $1`,
              [userId, dto.memory_opt_in],
            );
          }
          if (dto.training_opt_in !== undefined) {
            await manager.query(
              `UPDATE users SET training_opt_in = $2::boolean,
                 training_opt_in_at = CASE WHEN $2::boolean THEN COALESCE(training_opt_in_at, now()) ELSE NULL END,
                 updated_at = now()
               WHERE id = $1`,
              [userId, dto.training_opt_in],
            );
          }
          const settings = {
            memory_opt_in: dto.memory_opt_in ?? Boolean(rows[0].memory_opt_in),
            training_opt_in:
              dto.training_opt_in ?? Boolean(rows[0].training_opt_in),
          };
          if (!purge) return { settings };

          const deleted = await this.erasure.purgeKeyboardConversations(
            manager,
            userId,
          );
          return { settings, deleted };
        }),
      );
    } catch (err) {
      throw erasureTimeoutAsUnavailable(err);
    }
  }

  /**
   * Persists a new session before returning the access and refresh tokens
   * bound to it. Both credentials stop working when the session is revoked.
   */
  async issueSession(
    user: User,
    client?: SessionClient,
  ): Promise<{ access_token: string; refresh_token: string }> {
    // A lapsed paid plan must not reach a new token.
    await this.expirePlan(user);

    const refresh = this.newRefreshToken();
    const sessionId = randomUUID();
    const accessToken = await this.signAccessToken(user, sessionId);
    await this.sessions.save(
      this.sessions.create({
        id: sessionId,
        userId: user.id,
        refreshTokenHash: refresh.hash,
        expiresAt: refresh.expiresAt,
        revokedAt: null,
        client: client ?? null,
      }),
    );
    return { access_token: accessToken, refresh_token: refresh.token };
  }

  private newRefreshToken() {
    const token = randomBytes(48).toString('base64url');
    const expiresAt = new Date();
    expiresAt.setDate(
      expiresAt.getDate() + this.authConfig.refreshTokenTtlDays,
    );
    return { token, hash: this.hashToken(token), expiresAt };
  }

  private signAccessToken(user: User, sessionId: string): Promise<string> {
    const payload: AccessTokenPayload = {
      sub: user.id,
      sid: sessionId,
      email: user.email,
      tier: user.tier,
    };
    return this.jwt.signAsync(payload, {
      secret: this.authConfig.jwtAccessSecret,
      expiresIn: this.authConfig.accessTokenTtl,
      jwtid: randomUUID(),
    });
  }

  /** Moves a lapsed paid plan back to `free`, in the row and in `user`. */
  private async expirePlan(user: User): Promise<void> {
    if (await expirePlanIfDue(this.users, user)) {
      user.tier = Tier.Free;
      user.tierExpiresAt = null;
    }
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }
}
