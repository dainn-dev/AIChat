import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessTokenModule } from './access-token.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthSession } from './entities/auth-session.entity';
import { User } from './entities/user.entity';
import { AuthToken } from './entities/auth-token.entity';
import { AccountService } from './account.service';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';
import { MailModule } from '../mail/mail.module';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { MeController } from './me.controller';
import { UsageModule } from '../usage/usage.module';
import { ConversationErasureModule } from '../conversations/conversation-erasure.module';

/**
 * Auth workstream (WS-3 / DAI-127): signup, login, session refresh-token
 * rotation, logout revocation, and `GET /me`.
 *
 * `JwtAuthGuard` is exported so other workstreams (WS-4 conversations / AI
 * pipeline, WS-5 screenshots) can protect their own routes with it.
 *
 * `UsageModule` is imported so `GET /me` reads today's usage from the canonical
 * metric-based `usage_counters` via `UsageService` — the same source the quota
 * enforcement path uses (DAI-145).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([User, AuthSession, AuthToken]),
    MailModule,
    AccessTokenModule,
    // Secrets/TTLs are passed per-call from AuthConfig, so no static
    // registration options are needed here. Registered `global` so `JwtService`
    // is resolvable wherever `JwtAuthGuard` is instantiated — Nest builds the
    // guard in the host module of each `@UseGuards()` controller (e.g.
    // ScreenshotsModule, WS-5), and a non-global registration leaves JwtService
    // unavailable there, breaking app bootstrap (DAI-143).
    JwtModule.register({ global: true }),
    UsageModule,
    // Opt-out purge on PATCH /me/settings (standalone module: no cycle with
    // ConversationsModule, which imports AuthModule for JwtAuthGuard).
    ConversationErasureModule,
  ],
  controllers: [AuthController, MeController],
  providers: [AuthService, AccountService, GoogleIdTokenVerifier, JwtAuthGuard],
  exports: [AuthService, JwtAuthGuard],
})
export class AuthModule {}
