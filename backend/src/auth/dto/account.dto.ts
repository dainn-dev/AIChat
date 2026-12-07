import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SessionClient } from '../entities/auth-session.entity';

export const SESSION_CLIENTS: SessionClient[] = ['web', 'extension', 'mobile'];

/** A token from an email link: base64url of 32 random bytes. */
class LinkTokenDto {
  @IsString()
  @MinLength(20)
  @MaxLength(100)
  token: string;
}

export class VerifyEmailDto extends LinkTokenDto {}

export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(320)
  email: string;
}

export class ResetPasswordDto extends LinkTokenDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class GoogleLoginDto {
  /** The `credential` returned by Google Identity Services. */
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  id_token: string;

  @IsOptional()
  @IsIn(SESSION_CLIENTS)
  client?: SessionClient;
}

export class ChangePasswordDto {
  /** Required when the account already has a password. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  current_password?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  new_password: string;

  /** Client of the session issued in place of the revoked ones. */
  @IsOptional()
  @IsIn(SESSION_CLIENTS)
  client?: SessionClient;
}

export class UpdateProfileDto {
  @IsString()
  @MaxLength(80)
  display_name: string;
}

export class CreateSessionDto {
  /** A session for another client of the same user (connect the extension). */
  @IsIn(['extension', 'mobile'])
  client: 'extension' | 'mobile';
}

export class DeleteAccountDto {
  /** Must match the account's email: guards against a misclick. */
  @IsEmail()
  @MaxLength(320)
  confirm_email: string;

  /** Required when the account has a password. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}

export interface SessionView {
  id: string;
  client: SessionClient | null;
  created_at: string;
  expires_at: string;
}
