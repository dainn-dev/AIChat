import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshDto } from './dto/refresh.dto';
import { SignupDto } from './dto/signup.dto';
import { AuthTokensResponse, RefreshResponse } from './dto/auth-response';
import { AccountService } from './account.service';
import {
  ForgotPasswordDto,
  GoogleLoginDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/account.dto';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';

/**
 * Auth surface (DAI-124 §3). All routes are public — they are how clients
 * obtain credentials. Protected routes use {@link JwtAuthGuard} instead.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
  ) {}

  // 201 Created (Nest default for POST) — AC-A1. Also emails a verification
  // link (best effort: a mail failure never fails the signup).
  @Post('signup')
  @RateLimit(
    { name: 'auth-signup-ip', limit: 500, windowMs: HOUR, subject: 'ip' },
    {
      name: 'auth-signup-email',
      limit: 5,
      windowMs: HOUR,
      subject: 'body',
      bodyField: 'email',
      normalize: 'lowercase',
    },
  )
  async signup(@Body() dto: SignupDto): Promise<AuthTokensResponse> {
    const res = await this.auth.signup({
      email: dto.email,
      password: dto.password,
      displayName: dto.display_name,
      client: dto.client,
    });
    void this.account.sendVerificationQuietly(res.user.id);
    return res;
  }

  @Post('login')
  @RateLimit(
    {
      name: 'auth-login-ip',
      limit: 1000,
      windowMs: 15 * MINUTE,
      subject: 'ip',
    },
    {
      name: 'auth-login-email',
      limit: 20,
      windowMs: 15 * MINUTE,
      subject: 'body',
      bodyField: 'email',
      normalize: 'lowercase',
    },
  )
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto): Promise<AuthTokensResponse> {
    return this.auth.login({
      email: dto.email,
      password: dto.password,
      client: dto.client,
    });
  }

  /** Sign in or sign up with a Google ID token. `created` = new account. */
  @Post('google')
  @RateLimit(
    {
      name: 'auth-google-ip',
      limit: 1000,
      windowMs: 15 * MINUTE,
      subject: 'ip',
    },
    {
      name: 'auth-google-token',
      limit: 10,
      windowMs: MINUTE,
      subject: 'body',
      bodyField: 'id_token',
    },
  )
  @HttpCode(HttpStatus.OK)
  google(
    @Body() dto: GoogleLoginDto,
  ): Promise<AuthTokensResponse & { created: boolean }> {
    return this.account.google(dto.id_token, dto.client);
  }

  @Post('email/verify')
  @RateLimit(
    { name: 'auth-verify-ip', limit: 500, windowMs: HOUR, subject: 'ip' },
    {
      name: 'auth-verify-token',
      limit: 10,
      windowMs: HOUR,
      subject: 'body',
      bodyField: 'token',
    },
  )
  @HttpCode(HttpStatus.NO_CONTENT)
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<void> {
    await this.account.verifyEmail(dto.token);
  }

  /** Always 204, so it does not reveal which emails have an account. */
  @Post('password/forgot')
  @RateLimit(
    { name: 'auth-forgot-ip', limit: 300, windowMs: HOUR, subject: 'ip' },
    {
      name: 'auth-forgot-email',
      limit: 3,
      windowMs: HOUR,
      subject: 'body',
      bodyField: 'email',
      normalize: 'lowercase',
    },
  )
  @HttpCode(HttpStatus.NO_CONTENT)
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<void> {
    await this.account.forgotPassword(dto.email);
  }

  /** Sets the password and signs out every session. */
  @Post('password/reset')
  @RateLimit(
    { name: 'auth-reset-ip', limit: 300, windowMs: HOUR, subject: 'ip' },
    {
      name: 'auth-reset-token',
      limit: 10,
      windowMs: HOUR,
      subject: 'body',
      bodyField: 'token',
    },
  )
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.account.resetPassword(dto.token, dto.password);
  }

  @Post('refresh')
  @RateLimit(
    {
      name: 'auth-refresh-ip',
      limit: 3000,
      windowMs: 15 * MINUTE,
      subject: 'ip',
    },
    {
      name: 'auth-refresh-token',
      limit: 10,
      windowMs: MINUTE,
      subject: 'body',
      bodyField: 'refresh_token',
    },
  )
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshDto): Promise<RefreshResponse> {
    return this.auth.refresh(dto.refresh_token);
  }

  @Post('logout')
  @RateLimit(
    {
      name: 'auth-logout-ip',
      limit: 3000,
      windowMs: 15 * MINUTE,
      subject: 'ip',
    },
    {
      name: 'auth-logout-token',
      limit: 10,
      windowMs: MINUTE,
      subject: 'body',
      bodyField: 'refresh_token',
    },
  )
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body() dto: LogoutDto): Promise<void> {
    await this.auth.logout(dto.refresh_token);
  }
}
