import { Injectable } from '@nestjs/common';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiSource } from '../ai/enums/source.enum';
import { Tier } from '../common/tiers';
import { Tier as UsageTier, UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { ConversationsService } from '../conversations/conversations.service';
import {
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
 *  - is metered against the shared per-user daily generation counter (Free=20),
 *    via the reserve→release lifecycle, so a downstream failure refunds the slot;
 *  - returns the live usage snapshot so the keyboard can render remaining quota.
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
    const tier = this.toUsageTier(user.tier);
    const { replies, stickerTags } = await this.usage.runWithQuota(
      user.sub,
      tier,
      UsageMetric.Reply,
      () =>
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
    );
    // Reached only on a successful generation: runWithQuota rethrows (after
    // refunding) when the pipeline fails, so nothing is persisted then.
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
    return this.runText(user, () =>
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
    return this.runText(user, () =>
      this.pipeline.proofread({ text: dto.text }, this.pipelineContext(user)),
    );
  }

  async summarize(
    user: AuthenticatedUser,
    dto: KeyboardSummarizeDto,
  ): Promise<KeyboardTextResponse> {
    return this.runText(user, () =>
      this.pipeline.summarize(
        { text: dto.text, lang: dto.lang },
        this.pipelineContext(user),
      ),
    );
  }

  async compose(
    user: AuthenticatedUser,
    dto: KeyboardComposeDto,
  ): Promise<KeyboardTextResponse> {
    return this.runText(user, () =>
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
    return this.runText(user, () =>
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
    return this.runText(user, () =>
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
    call: () => Promise<string>,
  ): Promise<KeyboardTextResponse> {
    const tier = this.toUsageTier(user.tier);
    const text = await this.usage.runWithQuota(
      user.sub,
      tier,
      UsageMetric.Reply,
      call,
    );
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

  private snapshot(userId: string, tier: UsageTier) {
    return this.usage.getUsageSummary(userId, tier);
  }

  private toUsageTier(tier: Tier): UsageTier {
    return tier === Tier.Pro ? UsageTier.Pro : UsageTier.Free;
  }
}
