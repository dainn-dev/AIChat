import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NO_NUL_PATTERN } from '../../common/text-sanitize';
import {
  LANG_OR_AUTO_PATTERN,
  LANG_PATTERN,
  TermPairDto,
  TERMS_MAX,
} from '../../live/dto/live.dto';

export const STT_TERMS_MAX = 100;

/** First message of a `/v1/stt/stream` connection. */
export class SttStartDto {
  @IsIn(['start'])
  type!: 'start';

  /** The access token (browsers cannot set headers on a WebSocket). */
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  token!: string;

  @Matches(LANG_OR_AUTO_PATTERN, {
    message: 'from must be a language code or auto',
  })
  from!: string;

  @Matches(LANG_PATTERN, { message: 'to must be a language code' })
  to!: string;

  @IsOptional()
  @IsIn(['transcribe', 'translate'])
  mode?: 'transcribe' | 'translate';

  @IsOptional()
  @IsBoolean()
  two_way?: boolean;

  /** Words to recognize (names, jargon). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(STT_TERMS_MAX)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  @Matches(NO_NUL_PATTERN, { each: true })
  terms?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TERMS_MAX)
  @ValidateNested({ each: true })
  @Type(() => TermPairDto)
  translation_terms?: TermPairDto[];

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(5000)
  endpoint_delay_ms?: number;
}
