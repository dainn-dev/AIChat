import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { OutputLang } from '../../ai/enums/output-lang.enum';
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

/** Upper bound on text sent to the summarizer (long messages / threads). */
export const SUMMARIZE_MAX_LENGTH = 8000;

/** `POST /v1/keyboard/summarize` — condense a long message for a phone screen. */
export class KeyboardSummarizeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SUMMARIZE_MAX_LENGTH)
  @Matches(NO_NUL_PATTERN, { message: 'text must not contain NUL characters' })
  text!: string;

  /** Explicit summary language; omitted → same language as the text. */
  @IsOptional()
  @IsEnum(OutputLang)
  lang?: OutputLang;
}
