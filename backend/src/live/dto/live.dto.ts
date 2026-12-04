import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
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
  LivePresetId,
  MinutesReview,
  ScoredReview,
  Suggestion,
  SuggestionType,
} from '../live-prompts';

/** A BCP 47 language code such as `vi`, `en-US` or `zh-Hant`. */
export const LANG_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
/** {@link LANG_PATTERN} or `auto` (detect the spoken language). */
export const LANG_OR_AUTO_PATTERN =
  /^(auto|[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2})$/;

export const SUBTITLE_TEXT_MAX = 2000;
export const TERMS_MAX = 50;
/** A whole session's dialogue for a summary (summarized part by part). */
export const SUMMARY_DIALOGUE_MAX = 120_000;
/** Review reads the most recent 16k chars; longer input is cut, not refused. */
export const REVIEW_DIALOGUE_MAX = 120_000;
export const COPILOT_RECENT_MAX = 8000;
export const COPILOT_CONTEXT_MAX = 12_000;
export const COPILOT_LINE_MAX = 4000;
/** A JPEG/PNG/WebP frame as a data URL, about 2 MB of image. */
export const IMAGE_DATA_URL_MAX = 2_800_000;

const PRESETS: LivePresetId[] = ['interview', 'meeting'];
const SUGGESTION_TYPES: SuggestionType[] = ['target', 'translation', 'both'];

const Lang = () =>
  Matches(LANG_PATTERN, { message: '$property must be a language code' });
const LangOrAuto = () =>
  Matches(LANG_OR_AUTO_PATTERN, {
    message: '$property must be a language code or auto',
  });
const NoNul = () =>
  Matches(NO_NUL_PATTERN, {
    message: '$property must not contain NUL characters',
  });

export class TermPairDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @NoNul()
  source!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @NoNul()
  target!: string;
}

/** `POST /v1/live/translate`: one subtitle line. */
export class LiveTranslateDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SUBTITLE_TEXT_MAX)
  @NoNul()
  text!: string;

  /** Spoken language or `auto`; with `two_way`, one language of the pair. */
  @LangOrAuto()
  from!: string;

  /** Target language; with `two_way`, the other language of the pair. */
  @Lang()
  to!: string;

  @IsOptional()
  @IsBoolean()
  two_way?: boolean;

  /** Glossary: always translate `source` as `target`. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TERMS_MAX)
  @ValidateNested({ each: true })
  @Type(() => TermPairDto)
  terms?: TermPairDto[];
}

/** `POST /v1/live/summary`: key points of a session. */
export class LiveSummaryDto {
  /** Labelled lines (`Others: …`, `Me: …`, `Screen: …`). */
  @IsString()
  @MinLength(1)
  @MaxLength(SUMMARY_DIALOGUE_MAX)
  @NoNul()
  dialogue!: string;

  @Lang()
  language!: string;
}

/** `POST /v1/live/review`: minutes of a meeting or a scored interview. */
export class LiveReviewDto {
  @IsIn(PRESETS)
  preset!: LivePresetId;

  @IsString()
  @MinLength(1)
  @MaxLength(REVIEW_DIALOGUE_MAX)
  @NoNul()
  dialogue!: string;

  /** Whether the user's microphone was captured. */
  @IsBoolean()
  has_mic!: boolean;

  @Lang()
  language!: string;
}

/** `POST /v1/live/hints` (streamed) and the base of `suggest`. */
export class LiveHintsDto {
  @IsIn(PRESETS)
  preset!: LivePresetId;

  @IsIn(SUGGESTION_TYPES)
  suggestion_type!: SuggestionType;

  @LangOrAuto()
  spoken!: string;

  @Lang()
  reading!: string;

  /** The latest line of the other side (may still be incomplete). */
  @IsString()
  @MaxLength(COPILOT_LINE_MAX)
  @NoNul()
  question!: string;

  /** Recent labelled dialogue. */
  @IsString()
  @MaxLength(COPILOT_RECENT_MAX)
  @NoNul()
  recent!: string;

  /** Excerpts the client picked from the user's documents. */
  @IsString()
  @MaxLength(COPILOT_CONTEXT_MAX)
  @NoNul()
  context!: string;
}

/** `POST /v1/live/suggest`: what to say next. */
export class LiveSuggestDto extends LiveHintsDto {
  @IsOptional()
  @IsString()
  @MaxLength(COPILOT_LINE_MAX)
  @NoNul()
  draft?: string;
}

/** `POST /v1/live/vision`: read one screen frame. */
export class LiveVisionDto {
  @IsString()
  @MaxLength(IMAGE_DATA_URL_MAX)
  @Matches(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, {
    message: 'image must be a base64 JPEG, PNG or WebP data URL',
  })
  image!: string;

  @Lang()
  language!: string;
}

export interface LiveTextResponse {
  text: string;
}

export interface LiveTextWithUsage extends LiveTextResponse {
  usage: UsageSummary;
}

export interface LiveSuggestResponse {
  suggestions: Suggestion[];
  usage: UsageSummary;
}

export interface LiveReviewResponse {
  review: MinutesReview | ScoredReview;
  usage: UsageSummary;
}
