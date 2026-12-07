import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AccountService } from './account.service';
import { DeleteAccountDto as MobileDeleteAccountDto } from './dto/delete-account.dto';
import {
  ChangePasswordDto,
  CreateSessionDto,
  DeleteAccountDto,
  SessionView,
  UpdateProfileDto,
} from './dto/account.dto';
import { PublicUser, RefreshResponse } from './dto/auth-response';
import { AuthService } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { MeResponse, SettingsResponse } from './dto/auth-response';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthenticatedUser } from './jwt-payload';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';

/**
 * The authenticated user's own resources:
 *  - `GET /me` (DAI-124 §3) — the canonical "who am I + my quota" endpoint,
 *    now also returning `settings`;
 *  - `PATCH /me/settings` (Android Phase 0) — user-controlled settings
 *    (`memory_opt_in`).
 * Protected — unauthenticated requests are rejected with 401 (AC-A5).
 */
@Controller()
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
  ) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser): Promise<MeResponse> {
    return this.auth.getMe(user.sub);
  }

  /** `PATCH /me/settings` — user-controlled settings (Android Phase 0). */
  @Patch('me/settings')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-settings',
    limit: 10,
    windowMs: 60_000,
    subject: 'user',
  })
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateSettingsDto,
  ): Promise<SettingsResponse> {
    return this.auth.updateSettings(user.sub, dto);
  }

  @Patch('me/profile')
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<PublicUser> {
    return this.account.updateProfile(user.sub, dto.display_name);
  }

  /** Emails a new verification link (409 if verified, 429 within a minute). */
  @Post('me/email/verification')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-email-verification',
    limit: 5,
    windowMs: 60 * 60_000,
    subject: 'user',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async requestVerification(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.account.requestVerification(user.sub);
  }

  /** Changes or first sets the password; other sessions are signed out. */
  @Post('me/password')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-password',
    limit: 5,
    windowMs: 60 * 60_000,
    subject: 'user',
  })
  @HttpCode(HttpStatus.OK)
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<RefreshResponse> {
    return this.account.changePassword(user.sub, dto);
  }

  @Get('me/sessions')
  sessions(@CurrentUser() user: AuthenticatedUser): Promise<SessionView[]> {
    return this.account.listSessions(user.sub);
  }

  /** A session for the extension, handed over by the portal. */
  @Post('me/sessions')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-create-session',
    limit: 20,
    windowMs: 60 * 60_000,
    subject: 'user',
  })
  createSession(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSessionDto,
  ): Promise<RefreshResponse> {
    return this.account.createSession(user.sub, dto.client);
  }

  @Delete('me/sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.account.revokeSession(user.sub, id);
  }

  /** Password confirmation for Android builds using the original route. */
  @Post('me/delete-account')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-delete',
    limit: 5,
    windowMs: 5 * 60_000,
    subject: 'user',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteMobileAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MobileDeleteAccountDto,
  ): Promise<void> {
    return this.account.deleteMobileAccount(user.sub, dto.password);
  }

  /** Erases the account and all its data. Irreversible. */
  @Delete('me')
  @UseGuards(RateLimitGuard)
  @RateLimit({
    name: 'me-delete',
    limit: 5,
    windowMs: 60 * 60_000,
    subject: 'user',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DeleteAccountDto,
  ): Promise<void> {
    await this.account.deleteAccount(user.sub, dto);
  }
}
