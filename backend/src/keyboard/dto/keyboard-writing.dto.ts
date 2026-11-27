import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { NO_NUL_PATTERN } from '../../common/text-sanitize';

/** Upper bound on free text sent to the writing tools. */
export const WRITING_TEXT_MAX_LENGTH = 2000;

/** `POST /v1/keyboard/proofread` — fix spelling and grammar of a draft. */
export class KeyboardProofreadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(WRITING_TEXT_MAX_LENGTH)
  @Matches(NO_NUL_PATTERN, { message: 'text must not contain NUL characters' })
  text!: string;
}
