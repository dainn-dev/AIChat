import { BadRequestException, Injectable } from '@nestjs/common';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiSource } from '../ai/enums/source.enum';
import { RewriteMode } from '../ai/enums/rewrite-mode.enum';
import { Tier } from '../common/tiers';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { estimateForSku } from '../usage/usage-estimate';
import { requestCharge, Sku, totalChars } from '../wallet/price-book';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { ConversationsService } from '../conversations/conversations.service';
import {
  KeyboardConversationSummaryResponse,
  KeyboardReplyDto,
  KeyboardReplyResponse,
  KeyboardRewriteDto,
  KeyboardTextResponse,
  KeyboardTranslateDto,
} from './dto/keyboard.dto';
import {
  KeyboardChatDto,
  KeyboardComposeDto,
  KeyboardProofreadDto,
  KeyboardSummarizeDto,
} from './dto/keyboard-writing.dto';

const DEFAULT_REPLY_COUNT = 3;

/**
 * Upper bound the reply waits for best-effort conversation persistence
 * (Android Phase 0). Past it the reply returns `conversation_id: null` and the
 * write finishes in the background.
 */
export const PERSIST_TIMEOUT_MS = 1500;

/**
 * Keyboard surface (P4-1 / DAI-136). Thin layer over the AI pipeline that the
 * iOS/Android keyboard extensions consume. Every call:
 *  - is attributed to the authenticated user and tagged `source: keyboard`;
 *  - charges the price-book price for its operation and text length (counted
 *    in the `reply` usage history); a downstream failure refunds it;
 *  - returns the live usage snapshot so the keyboard can show the wallet.
 *
 * `reply` additionally persists the captured conversation for opted-in users
 * (Android Phase 0) — only after a successful generation, best-effort and
 * time-bounded, so it can never fail or noticeably slow the reply.
 */
@Injectable()
export class KeyboardService {
  constructor(
    private readonly pipeline: AiPipelineService,
    private readonly usage: UsageService,
    private readonly conversations: ConversationsService,
  ) {}

  async reply(
    user: AuthenticatedUser,
    dto: KeyboardReplyDto,
  ): Promise<KeyboardReplyResponse> {
    const tier = user.tier;
    const charsIn = totalChars(...dto.conversation.map((m) => m.content));
    const { replies, stickerTags } = await this.usage.meter({
      userId: user.sub,
      tier,
      charge: requestCharge(UsageMetric.Reply, Sku.ReplySuggest, charsIn),
      estimate: estimateForSku(Sku.ReplySuggest, charsIn),
      surface: 'keyboard',
      work: () =>
        this.pipeline.generateRepliesWithStickers(
          {
            messages: dto.conversation,
            tone: dto.tone,
            count: dto.count ?? DEFAULT_REPLY_COUNT,
            lang: dto.lang,
          },
          {
            source: AiSource.Keyboard,
            userId: user.sub,
            // Per-contact memory scoping (MS-3, Android Phase 0).
            contactLabel: dto.contact_label,
          },
        ),
    });
    // Reached only on a successful generation: meter() releases the hold and
    // rethrows when the pipeline fails, so nothing is persisted then.
    const [conversationId, usage] = await Promise.all([
      this.persistCapture(user, dto),
      this.snapshot(user.sub, tier),
    ]);
    return {
      suggestions: replies,
      sticker_tags: stickerTags,
      conversation_id: conversationId,
      usage,
    };
  }

  async rewrite(
    user: AuthenticatedUser,
    dto: KeyboardRewriteDto,
  ): Promise<KeyboardTextResponse> {
    const sku =
      dto.mode === RewriteMode.Expand ? Sku.WriteExpand : Sku.WriteEdit;
    return this.runText(user, sku, dto.text.length, () =>
      this.pipeline.rewrite(
        { text: dto.text, tone: dto.tone, mode: dto.mode, lang: dto.lang },
        this.pipelineContext(user),
      ),
    );
  }

  async proofread(
    user: AuthenticatedUser,
    dto: KeyboardProofreadDto,
  ): Promise<KeyboardTextResponse> {
    return this.runText(user, Sku.WriteEdit, dto.text.length, () =>
      this.pipeline.proofread({ text: dto.text }, this.pipelineContext(user)),
    );
  }

  async summarize(
    user: AuthenticatedUser,
    dto: KeyboardSummarizeDto,
  ): Promise<KeyboardTextResponse | KeyboardConversationSummaryResponse> {
    if (dto.conversation === undefined && dto.text !== undefined) {
      const { text, lang } = dto;
      return this.runText(user, Sku.TextSummarize, text.length, () =>
        this.pipeline.summarize({ text, lang }, this.pipelineContext(user)),
      );
    }
    if (!dto.conversation || dto.text !== undefined) {
      throw new BadRequestException(
        'Provide either text or conversation, not both.',
      );
    }
    const { conversation, lang, contact_label } = dto;
    const chars = totalChars(...conversation.map((message) => message.content));
    const analysis = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Reply, Sku.ChatAnalyze, chars),
      estimate: estimateForSku(Sku.ChatAnalyze, chars),
      surface: 'keyboard',
      work: () =>
        this.pipeline.analyze(
          { messages: conversation, lang },
          {
            ...this.pipelineContext(user),
            contactLabel: contact_label,
          },
        ),
    });
    return {
      summary: analysis.summary,
      interest_score: analysis.interest_score,
      red_flags: analysis.red_flags,
      degraded: analysis.degraded,
      usage: await this.snapshot(user.sub, user.tier),
    };
  }

  async compose(
    user: AuthenticatedUser,
    dto: KeyboardComposeDto,
  ): Promise<KeyboardTextResponse> {
    return this.runText(user, Sku.WriteCompose, dto.instruction.length, () =>
      this.pipeline.compose(
        { instruction: dto.instruction, tone: dto.tone, lang: dto.lang },
        this.pipelineContext(user),
      ),
    );
  }

  async chat(
    user: AuthenticatedUser,
    dto: KeyboardChatDto,
  ): Promise<KeyboardTextResponse> {
    const chars = totalChars(...dto.messages.map((m) => m.content));
    return this.runText(user, Sku.AssistantChat, chars, () =>
      this.pipeline.chat(
        { turns: dto.messages, lang: dto.lang },
        this.pipelineContext(user),
      ),
    );
  }

  async translate(
    user: AuthenticatedUser,
    dto: KeyboardTranslateDto,
  ): Promise<KeyboardTextResponse> {
    return this.runText(user, Sku.TranslateMessage, dto.text.length, () =>
      this.pipeline.translate(
        {
          text: dto.text,
          targetLang: dto.target_lang,
          sourceLang: dto.source_lang,
        },
        this.pipelineContext(user),
      ),
    );
  }

  /** Meters one text-producing call and attaches the live usage snapshot. */
  private async runText(
    user: AuthenticatedUser,
    sku: Sku,
    chars: number,
    call: () => Promise<string>,
  ): Promise<KeyboardTextResponse> {
    const tier = user.tier;
    const text = await this.usage.meter({
      userId: user.sub,
      tier,
      charge: requestCharge(UsageMetric.Reply, sku, chars),
      estimate: estimateForSku(sku, chars),
      surface: 'keyboard',
      work: call,
    });
    return { text, usage: await this.snapshot(user.sub, tier) };
  }

  private pipelineContext(user: AuthenticatedUser) {
    return { source: AiSource.Keyboard, userId: user.sub };
  }

  /** Best-effort, time-bounded persistence; resolves `null` instead of failing. */
  private async persistCapture(
    user: AuthenticatedUser,
    dto: KeyboardReplyDto,
  ): Promise<string | null> {
    const write = this.conversations
      .persistKeyboardCapture({
        userId: user.sub,
        platform: dto.platform,
        contactLabel: dto.contact_label,
        remember: dto.remember,
        messages: dto.conversation,
      })
      .catch(() => null); // defensive: the service already never throws
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), PERSIST_TIMEOUT_MS);
    });
    try {
      return await Promise.race([write, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private snapshot(userId: string, tier: Tier) {
    return this.usage.getUsageSummary(userId, tier);
  }
}
