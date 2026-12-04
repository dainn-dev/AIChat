import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import {
  AiPipelineService,
  PipelineContext,
} from '../ai/pipeline/ai-pipeline.service';
import { LlmPrompt } from '../ai/provider/llm-provider.interface';
import { AiRequestType, AiSource } from '../ai/enums/source.enum';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { assertFeature, Feature } from '../common/plans';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import {
  ExtDraftDto,
  ExtReplyDto,
  ExtTextsResponse,
  ExtToneDto,
  ExtTranslateDto,
} from './dto/ext.dto';
import {
  draftPrompt,
  extractResult,
  parseReplies,
  replyPrompt,
  tonePrompt,
  translatePrompt,
} from './ext-prompts';

/** Room for models that think before answering, so the result is not cut off. */
export const tokensFor = (text: string): number =>
  Math.min(4000, 800 + Math.ceil(text.length * 2));
const REPLY_TOKENS = 1200;

/**
 * Chat tools of the browser extension (`/v1/ext/*`). The extension holds no
 * provider URL, model or key: it sends the text, the server builds the prompt,
 * picks the plan's model, meters the `assist` quota (refunded on failure) and
 * returns only the answer. Errors carry stable codes, never provider details.
 */
@Injectable()
export class ExtensionService {
  constructor(
    private readonly pipeline: AiPipelineService,
    private readonly usage: UsageService,
  ) {}

  async translate(
    user: AuthenticatedUser,
    dto: ExtTranslateDto,
  ): Promise<ExtTextsResponse> {
    if (dto.auto) assertFeature(user.tier, Feature.AutoTranslate);
    return this.one(
      user,
      translatePrompt(dto.text, dto.lang),
      AiRequestType.Translate,
      dto.text,
    );
  }

  async draft(
    user: AuthenticatedUser,
    dto: ExtDraftDto,
  ): Promise<ExtTextsResponse> {
    if (dto.action === 'translate' && !dto.lang) {
      throw new BadRequestException('lang is required to translate.');
    }
    const type =
      dto.action === 'translate'
        ? AiRequestType.Translate
        : dto.action === 'proofread'
          ? AiRequestType.Proofread
          : AiRequestType.Rewrite;
    return this.one(
      user,
      draftPrompt(dto.text, dto.action, dto.lang ?? 'en'),
      type,
      dto.text,
    );
  }

  tone(user: AuthenticatedUser, dto: ExtToneDto): Promise<ExtTextsResponse> {
    return this.one(
      user,
      tonePrompt(dto.text, dto.tone),
      AiRequestType.Rewrite,
      dto.text,
    );
  }

  async reply(
    user: AuthenticatedUser,
    dto: ExtReplyDto,
  ): Promise<ExtTextsResponse> {
    const texts = await this.usage.runWithQuota(
      user.sub,
      user.tier,
      UsageMetric.Assist,
      async () => {
        const raw = await this.pipeline.completeText(
          replyPrompt(dto.conversation, dto.tone),
          AiRequestType.Reply,
          this.context(user),
          { maxOutputTokens: REPLY_TOKENS },
        );
        const replies = parseReplies(raw);
        if (!replies.length) throw unusableAnswer();
        return replies;
      },
    );
    return {
      texts,
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  private async one(
    user: AuthenticatedUser,
    prompt: LlmPrompt,
    type: AiRequestType,
    text: string,
  ): Promise<ExtTextsResponse> {
    const out = await this.usage.runWithQuota(
      user.sub,
      user.tier,
      UsageMetric.Assist,
      async () => {
        const raw = await this.pipeline.completeText(
          prompt,
          type,
          this.context(user),
          { maxOutputTokens: tokensFor(text) },
        );
        const result = extractResult(raw);
        // Reasoning or a cut-off answer: refund and let the user retry.
        if (result === null) throw unusableAnswer();
        return result || text;
      },
    );
    return {
      texts: [out],
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  private context(user: AuthenticatedUser): PipelineContext {
    return { source: AiSource.Extension, userId: user.sub, tier: user.tier };
  }
}

const unusableAnswer = () =>
  new BadGatewayException({
    code: 'AI_BAD_OUTPUT',
    message: 'The AI returned an unusable answer. Please try again.',
  });
