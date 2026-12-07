import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NO_NUL_PATTERN } from '../../common/text-sanitize';
import { UsageSummary } from '../../usage/dto/usage-summary';
import {
  DRAFT_ACTIONS,
  DraftAction,
  EXT_LANGS,
  EXT_TONES,
  ExtLang,
  ExtTone,
} from '../ext-prompts';

/** Longest text a chat tool accepts (a long chat message or draft). */
export const EXT_TEXT_MAX = 8000;
/** Messages of context for reply suggestions, and the length of each. */
export const EXT_CONTEXT_MAX = 20;
export const EXT_MESSAGE_MAX = 4000;

const LANG_CODES = Object.keys(EXT_LANGS);

class ExtTextDto {
  @IsString()
  @MinLength(1)
  @MaxLength(EXT_TEXT_MAX)
  @Matches(NO_NUL_PATTERN, { message: 'text must not contain NUL characters' })
  text!: string;
}

/** `POST /v1/ext/translate`: a chat message or the input, into `lang`. */
export class ExtTranslateDto extends ExtTextDto {
  @IsIn(LANG_CODES)
  lang!: ExtLang;

  /** Sent by auto-translate (no click): needs a plan with that feature. */
  @IsOptional()
  @IsBoolean()
  auto?: boolean;
}

/** `POST /v1/ext/draft`: rewrite the user's draft. */
export class ExtDraftDto extends ExtTextDto {
  @IsIn(DRAFT_ACTIONS as unknown as string[])
  action!: DraftAction;

  /** Target language of `translate`; ignored by the other actions. */
  @IsOptional()
  @IsIn(LANG_CODES)
  lang?: ExtLang;
}

/** `POST /v1/ext/tone`: the draft in another tone. */
export class ExtToneDto extends ExtTextDto {
  @IsIn(EXT_TONES as unknown as string[])
  tone!: ExtTone;
}

export class ExtMessageDto {
  @IsIn(['me', 'them'])
  sender!: 'me' | 'them';

  @IsString()
  @MinLength(1)
  @MaxLength(EXT_MESSAGE_MAX)
  @Matches(NO_NUL_PATTERN, {
    message: 'content must not contain NUL characters',
  })
  content!: string;
}

/** `POST /v1/ext/reply`: suggestions answering the latest messages. */
export class ExtReplyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(EXT_CONTEXT_MAX)
  @ValidateNested({ each: true })
  @Type(() => ExtMessageDto)
  conversation!: ExtMessageDto[];

  @IsIn(EXT_TONES as unknown as string[])
  tone!: ExtTone;
}

export interface ExtTextsResponse {
  texts: string[];
  usage: UsageSummary;
}
