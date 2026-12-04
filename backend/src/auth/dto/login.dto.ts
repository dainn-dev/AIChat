import { IsIn, IsOptional } from 'class-validator';
import { SESSION_CLIENTS } from './account.dto';
import { SessionClient } from '../entities/auth-session.entity';
import { IsEmail, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  @MaxLength(320)
  email: string;

  @IsString()
  @MaxLength(128)
  password: string;

  /** Which client gets the session (shown in the portal's session list). */
  @IsOptional()
  @IsIn(SESSION_CLIENTS)
  client?: SessionClient;
}
