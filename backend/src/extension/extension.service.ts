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
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { estimateForSku } from '../usage/usage-estimate';
import { requestCharge, Sku, totalChars } from '../wallet/price-book';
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
 * picks the configured model, charges the price-book price for the operation
 * and text length (refunded on failure) and returns only the answer. Errors carry stable codes, never
 * provider details.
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
    return this.one(
      user,
      translatePrompt(dto.text, dto.lang),
      AiRequestType.Translate,
      dto.text,
      Sku.TranslateMessage,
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
    const sku =
      dto.action === 'translate'
        ? Sku.TranslateMessage
        : dto.action === 'expand'
          ? Sku.WriteExpand
          : Sku.WriteEdit;
    return this.one(
      user,
      draftPrompt(dto.text, dto.action, dto.lang ?? 'en'),
      type,
      dto.text,
      sku,
    );
  }

  tone(user: AuthenticatedUser, dto: ExtToneDto): Promise<ExtTextsResponse> {
    return this.one(
      user,
      tonePrompt(dto.text, dto.tone),
      AiRequestType.Rewrite,
      dto.text,
      Sku.WriteEdit,
    );
  }

  async reply(
    user: AuthenticatedUser,
    dto: ExtReplyDto,
  ): Promise<ExtTextsResponse> {
    const charsIn = totalChars(...dto.conversation.map((m) => m.content));
    const texts = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Assist, Sku.ReplySuggest, charsIn),
      estimate: estimateForSku(Sku.ReplySuggest, charsIn, {
        maxOutputTokens: REPLY_TOKENS,
      }),
      surface: 'extension',
      work: async () => {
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
    });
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
    sku: Sku,
  ): Promise<ExtTextsResponse> {
    const out = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Assist, sku, text.length),
      estimate: estimateForSku(sku, text.length, {
        maxOutputTokens: tokensFor(text),
      }),
      surface: 'extension',
      work: async () => {
        const raw = await this.pipeline.completeText(
          prompt,
          type,
          this.context(user),
          { maxOutputTokens: tokensFor(text) },
        );
        const result = extractResult(raw);
        // Reasoning or a cut-off answer: release the hold and let the user retry.
        if (result === null) throw unusableAnswer();
        return result || text;
      },
    });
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
