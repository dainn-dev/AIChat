import { IsString, MaxLength, MinLength } from 'class-validator';

/** `POST /me/delete-account`: the current password confirms the deletion. */
export class DeleteAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}
