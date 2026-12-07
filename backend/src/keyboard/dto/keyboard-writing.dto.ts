import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
  ValidationOptions,
  registerDecorator,
} from 'class-validator';
import { ChatRole } from '../../ai/enums/chat-role.enum';
import { Tone } from '../../ai/enums/tone.enum';
import { OutputLang } from '../../ai/enums/output-lang.enum';
import { NO_NUL_PATTERN, sanitizeLabelInput } from '../../common/text-sanitize';
import { Transform } from 'class-transformer';
import { AiMessageDto } from '../../ai/dto/ai-message.dto';
import { CONTACT_LABEL_MAX_LENGTH } from './keyboard.dto';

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
  @ValidateIf(
    (dto: KeyboardSummarizeDto) =>
      dto.text !== undefined || dto.conversation === undefined,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(SUMMARIZE_MAX_LENGTH)
  @Matches(NO_NUL_PATTERN, { message: 'text must not contain NUL characters' })
  text?: string;

  @ValidateIf((dto: KeyboardSummarizeDto) => dto.conversation !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AiMessageDto)
  conversation?: AiMessageDto[];

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    sanitizeLabelInput(value, Number.MAX_SAFE_INTEGER),
  )
  @IsString()
  @Matches(NO_NUL_PATTERN, {
    message: 'contact_label must not contain NUL characters',
  })
  @MinLength(1)
  @MaxLength(CONTACT_LABEL_MAX_LENGTH)
  contact_label?: string;

  /** Explicit summary language; omitted → same language as the text. */
  @IsOptional()
  @IsEnum(OutputLang)
  lang?: OutputLang;
}

/** Upper bound on the instruction sent to Write with AI. */
export const COMPOSE_MAX_LENGTH = 2000;

/** `POST /v1/keyboard/compose` - write a message from the user's instruction. */
export class KeyboardComposeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(COMPOSE_MAX_LENGTH)
  @Matches(NO_NUL_PATTERN, {
    message: 'instruction must not contain NUL characters',
  })
  instruction!: string;

  /** Optional tone; omitted -> no tone guidance. */
  @IsOptional()
  @IsEnum(Tone)
  tone?: Tone;

  /** Explicit output language; omitted -> language of the instruction. */
  @IsOptional()
  @IsEnum(OutputLang)
  lang?: OutputLang;
}

/** Upper bound on one chat turn, and on the number of turns per request. */
export const CHAT_TURN_MAX_LENGTH = 2000;
export const CHAT_MAX_TURNS = 12;

/**
 * The last element of the array must be an object whose role is `user`.
 * Never throws: anything else (not an array, empty, non-object last element)
 * simply fails validation.
 */
export function LastTurnFromUser(options?: ValidationOptions) {
  return (target: object, propertyName: string): void => {
    registerDecorator({
      name: 'lastTurnFromUser',
      target: target.constructor,
      propertyName,
      options: {
        message: 'the last message must be from the user',
        ...options,
      },
      validator: {
        validate(value: unknown): boolean {
          if (!Array.isArray(value) || value.length === 0) return false;
          const last: unknown = value[value.length - 1];
          return (
            typeof last === 'object' &&
            last !== null &&
            (last as { role?: unknown }).role === ChatRole.User
          );
        },
      },
    });
  };
}

export class ChatTurnDto {
  @IsEnum(ChatRole)
  role!: ChatRole;

  @IsString()
  @MinLength(1)
  @MaxLength(CHAT_TURN_MAX_LENGTH)
  @Matches(NO_NUL_PATTERN, {
    message: 'content must not contain NUL characters',
  })
  content!: string;
}

/** `POST /v1/keyboard/chat` - stateless assistant chat; the client sends the history. */
export class KeyboardChatDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CHAT_MAX_TURNS)
  @ValidateNested({ each: true })
  @Type(() => ChatTurnDto)
  @LastTurnFromUser()
  messages!: ChatTurnDto[];

  /** Explicit answer language; omitted -> language of the last user message. */
  @IsOptional()
  @IsEnum(OutputLang)
  lang?: OutputLang;
}
