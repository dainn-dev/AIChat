import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmConfig } from '../../config/configuration';
import {
  LLM_PROVIDER,
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmProvider,
  LlmPrompt,
} from '../provider/llm-provider.interface';
import {
  MEMORY_RETRIEVER,
  MemoryRetriever,
} from '../memory/memory-retriever.interface';
import { Normalizer } from './normalizer';
import {
  AnalyzeContext,
  ChatContext,
  ComposeContext,
  ContextBuilder,
  ProofreadContext,
  SummarizeContext,
  ReplyContext,
  RewriteContext,
  TranslateContext,
} from './context-builder';
import { OutputValidator } from '../validation/output-validator';
import { AiRequestLogger } from '../logging/ai-request-logger.service';
import { AiMessageDto } from '../dto/ai-message.dto';
import { AnalyzeResponse } from '../dto/analyze.dto';
import { ReplyCandidate } from '../dto/reply.dto';
import { Tone } from '../enums/tone.enum';
import { RewriteMode } from '../enums/rewrite-mode.enum';
import { OutputLang } from '../enums/output-lang.enum';
import { StickerTag } from '../enums/sticker-tag';
import { AiRequestType, AiSource } from '../enums/source.enum';
import { Tier } from '../../common/tiers';

export interface PipelineContext {
  source: AiSource;
  userId?: string;
  conversationId?: string;
  /** Active contact for memory scoping (MS-3); optional, defaults to global. */
  contactLabel?: string;
  /** The user's plan: picks the plan's model (`LLM_MODEL_<TIER>`) when set. */
  tier?: Tier;
}

/** Options of a plain-text call ({@link AiPipelineService.completeText}). */
export interface TextCallOptions {
  maxOutputTokens?: number;
  temperature?: number;
  /** Longer than `LLM_REQUEST_TIMEOUT_MS`, for long outputs. */
  timeoutMs?: number;
  /** Aborts the upstream call (client disconnected). */
  signal?: AbortSignal;
}

export interface ReplyInput {
  messages: AiMessageDto[];
  tone: Tone;
  count: number;
  userGoal?: string;
  relationshipStage?: string;
  /** Explicit output language (keyboard EN/VI toggle); omitted → auto. */
  lang?: OutputLang;
}

/** Replies plus keyboard sticker suggestions from the same provider call. */
export interface RepliesWithStickers {
  replies: ReplyCandidate[];
  /** 0-3 tags from `STICKER_TAGS`; `[]` when none or when output degraded. */
  stickerTags: StickerTag[];
}

export interface AnalyzeInput {
  messages: AiMessageDto[];
  lang?: OutputLang;
  userGoal?: string;
  relationshipStage?: string;
}

export interface RewriteInput {
  text: string;
  tone?: Tone;
  mode?: RewriteMode;
  /** Explicit output language (keyboard EN/VI toggle); omitted → auto. */
  lang?: OutputLang;
}

export interface TranslateInput {
  text: string;
  targetLang: string;
  sourceLang?: string;
}

export interface ProofreadInput {
  text: string;
}

export interface SummarizeInput {
  text: string;
  lang?: OutputLang;
}

export interface ComposeInput {
  instruction: string;
  tone?: Tone;
  lang?: OutputLang;
}

export interface ChatInput {
  turns: ChatContext['turns'];
  lang?: OutputLang;
}

/** Answer used when the model returns nothing, keyed by output language. */
export const CHAT_FALLBACK: Record<OutputLang, string> = {
  [OutputLang.En]: "Sorry, I couldn't answer that. Please try again.",
  [OutputLang.Vi]: 'Xin lỗi, mình chưa trả lời được. Bạn thử lại nhé.',
};

/** Characters of the input returned (plus an ellipsis) when the summary is empty. */
export const SUMMARY_FALLBACK_CHARS = 280;

/** First `SUMMARY_FALLBACK_CHARS` chars of `text`, never splitting a surrogate pair. */
function summaryFallback(text: string): string {
  if (text.length <= SUMMARY_FALLBACK_CHARS) return text;
  let end = SUMMARY_FALLBACK_CHARS;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

/** Request types whose provider output is plain text rather than JSON. */
export const PLAIN_TEXT_TYPES: ReadonlySet<AiRequestType> = new Set([
  AiRequestType.Rewrite,
  AiRequestType.Translate,
  AiRequestType.Proofread,
  AiRequestType.Summarize,
  AiRequestType.Compose,
  AiRequestType.Chat,
  AiRequestType.Copilot,
  AiRequestType.Vision,
]);

/**
 * The single unified AI pipeline (DAI-124 §1.2): normalize → memory retrieval
 * (stubbed to `[]` in Phase 1) → context build → LLM, behind the provider
 * abstraction. Every entry point validates/clamps provider output and records
 * an audit row, so callers (the `/ai/*` endpoints) get a guaranteed-valid,
 * already-logged result.
 */
@Injectable()
export class AiPipelineService {
  private readonly logger = new Logger(AiPipelineService.name);
  private readonly maxRepairRetries: number;
  private readonly tierModels: LlmConfig['tierModels'];
  private readonly visionModel?: string;

  constructor(
    @Inject(LLM_PROVIDER) private readonly provider: LlmProvider,
    @Inject(MEMORY_RETRIEVER) private readonly memory: MemoryRetriever,
    private readonly normalizer: Normalizer,
    private readonly contextBuilder: ContextBuilder,
    private readonly validator: OutputValidator,
    private readonly requestLog: AiRequestLogger,
    config: ConfigService,
  ) {
    const llm = config.getOrThrow<LlmConfig>('llm');
    this.maxRepairRetries = Math.max(0, llm.maxRepairRetries);
    this.tierModels = llm.tierModels ?? {};
    this.visionModel = llm.visionModel?.trim() || undefined;
  }

  async generateReplies(
    input: ReplyInput,
    ctx: PipelineContext,
  ): Promise<ReplyCandidate[]> {
    const { replies } = await this.runReply(input, ctx, false);
    return replies;
  }

  /**
   * Keyboard reply (sticker suggestions): same single provider call as
   * {@link generateReplies}, but the prompt also asks for `sticker_tags`, which
   * are coerced best-effort — bad tags never fail the call or force a retry.
   */
  async generateRepliesWithStickers(
    input: ReplyInput,
    ctx: PipelineContext,
  ): Promise<RepliesWithStickers> {
    return this.runReply(input, ctx, true);
  }

  private async runReply(
    input: ReplyInput,
    ctx: PipelineContext,
    stickerTags: boolean,
  ): Promise<RepliesWithStickers> {
    const messages = this.normalizer.normalize(input.messages);
    const memories = await this.memory.retrieve({
      userId: ctx.userId,
      contactLabel: ctx.contactLabel,
      conversationText: this.flatten(messages),
      topK: 5,
    });

    const replyCtx: ReplyContext = {
      messages,
      memories,
      tone: input.tone,
      count: input.count,
      userGoal: input.userGoal,
      relationshipStage: input.relationshipStage,
      lang: input.lang,
      stickerTags,
    };
    const prompt = this.contextBuilder.buildReplyPrompt(replyCtx);

    const { parsed, result } = await this.completeJson(
      prompt,
      AiRequestType.Reply,
      ctx,
    );

    const candidates = this.validator.toReplyCandidates(
      parsed,
      input.tone,
      input.count,
    );
    // Drift fallback: always return at least one usable reply (AC-R1).
    if (candidates.length === 0) {
      await this.logStatusOverride(
        ctx,
        AiRequestType.Reply,
        result,
        'degraded',
      );
      return {
        replies: [
          {
            tone: input.tone,
            text: "Hey! I'd love to keep this going — what's next?",
          },
        ],
        // Tags would describe replies we discarded; suggest none.
        stickerTags: [],
      };
    }
    return {
      replies: candidates,
      stickerTags: stickerTags ? this.validator.toStickerTags(parsed) : [],
    };
  }

  async analyze(
    input: AnalyzeInput,
    ctx: PipelineContext,
  ): Promise<Omit<AnalyzeResponse, 'usage'>> {
    const messages = this.normalizer.normalize(input.messages);
    const memories = await this.memory.retrieve({
      userId: ctx.userId,
      contactLabel: ctx.contactLabel,
      conversationText: this.flatten(messages),
      topK: 5,
    });

    const analyzeCtx: AnalyzeContext = {
      messages,
      memories,
      lang: input.lang,
      userGoal: input.userGoal,
      relationshipStage: input.relationshipStage,
    };
    const prompt = this.contextBuilder.buildAnalyzePrompt(analyzeCtx);

    const { parsed } = await this.completeJson(
      prompt,
      AiRequestType.Analysis,
      ctx,
    );

    // Always coerces to a valid response — never throws on drift (AC-N2).
    return this.validator.toAnalyzeResponse(parsed);
  }

  async rewrite(input: RewriteInput, ctx: PipelineContext): Promise<string> {
    const rewriteCtx: RewriteContext = {
      text: input.text,
      tone: input.tone,
      mode: input.mode,
      lang: input.lang,
    };
    const prompt = this.contextBuilder.buildRewritePrompt(rewriteCtx);

    const { result } = await this.complete(prompt, AiRequestType.Rewrite, ctx);
    const text = result.text.trim();
    return text.length > 0 ? text : input.text;
  }

  /** Translate `text` into `targetLang` (keyboard surface, P4-1 / DAI-136). */
  async translate(
    input: TranslateInput,
    ctx: PipelineContext,
  ): Promise<string> {
    const translateCtx: TranslateContext = {
      text: input.text,
      targetLang: input.targetLang,
      sourceLang: input.sourceLang,
    };
    const prompt = this.contextBuilder.buildTranslatePrompt(translateCtx);

    const { result } = await this.complete(
      prompt,
      AiRequestType.Translate,
      ctx,
    );
    const text = result.text.trim();
    // Degrade to the original text rather than returning empty on drift.
    return text.length > 0 ? text : input.text;
  }

  /** Fix spelling/grammar of `text` (keyboard grammar checker). */
  async proofread(
    input: ProofreadInput,
    ctx: PipelineContext,
  ): Promise<string> {
    const proofreadCtx: ProofreadContext = { text: input.text };
    const prompt = this.contextBuilder.buildProofreadPrompt(proofreadCtx);

    const { result } = await this.complete(
      prompt,
      AiRequestType.Proofread,
      ctx,
    );
    const text = result.text.trim();
    // Degrade to the original text rather than returning empty on drift.
    return text.length > 0 ? text : input.text;
  }

  /** Condense `text` into a few bullets (keyboard summarizer). */
  async summarize(
    input: SummarizeInput,
    ctx: PipelineContext,
  ): Promise<string> {
    const summarizeCtx: SummarizeContext = {
      text: input.text,
      lang: input.lang,
    };
    const prompt = this.contextBuilder.buildSummarizePrompt(summarizeCtx);

    const { result } = await this.complete(
      prompt,
      AiRequestType.Summarize,
      ctx,
    );
    const text = result.text.trim();
    // Degrade to the start of the original text rather than returning empty.
    return text.length > 0 ? text : summaryFallback(input.text);
  }

  /** Write a message from the user's instruction (keyboard "Write with AI"). */
  async compose(input: ComposeInput, ctx: PipelineContext): Promise<string> {
    const composeCtx: ComposeContext = {
      instruction: input.instruction,
      tone: input.tone,
      lang: input.lang,
    };
    const prompt = this.contextBuilder.buildComposePrompt(composeCtx);

    const { result } = await this.complete(prompt, AiRequestType.Compose, ctx);
    const text = result.text.trim();
    // Degrade to the instruction itself rather than returning empty.
    return text.length > 0 ? text : input.instruction;
  }

  /** Stateless assistant chat. No memory retrieval, nothing persisted. */
  async chat(input: ChatInput, ctx: PipelineContext): Promise<string> {
    const prompt = this.contextBuilder.buildChatPrompt({
      turns: input.turns,
      lang: input.lang,
    });
    const { result } = await this.complete(prompt, AiRequestType.Chat, ctx);
    const text = result.text.trim();
    return text.length > 0 ? text : CHAT_FALLBACK[input.lang ?? OutputLang.En];
  }

  /**
   * Calls the provider expecting JSON, with bounded repair retries on
   * unparseable output. Returns the parsed value (possibly `null` after
   * exhausting retries — callers degrade gracefully rather than 500).
   */
  private async completeJson(
    prompt: LlmPrompt,
    type: AiRequestType,
    ctx: PipelineContext,
  ): Promise<{
    parsed: unknown | null;
    result: LlmCompletionResult;
    status: 'ok' | 'degraded';
  }> {
    let lastResult: LlmCompletionResult | null = null;

    for (let attempt = 0; attempt <= this.maxRepairRetries; attempt++) {
      const { result } = await this.complete(prompt, type, ctx, attempt > 0);
      lastResult = result;
      const parsed = this.validator.parseJsonLoose(result.text);
      if (parsed !== null) {
        return { parsed, result, status: 'ok' };
      }
      this.logger.warn(
        `Provider returned unparseable JSON for ${type} (attempt ${attempt + 1}).`,
      );
    }

    // Exhausted retries: degrade, never throw.
    return { parsed: null, result: lastResult!, status: 'degraded' };
  }

  /**
   * One plain-text provider call for a caller that builds its own prompt (the
   * browser extension's chat tools and live-session features). Logged, priced
   * and routed to the plan's model like every pipeline call; the caller
   * validates the text.
   */
  async completeText(
    prompt: LlmPrompt,
    type: AiRequestType,
    ctx: PipelineContext,
    options: TextCallOptions = {},
  ): Promise<string> {
    const { result } = await this.complete(prompt, type, ctx, false, {
      expectJson: false,
      ...options,
    });
    return result.text;
  }

  /**
   * {@link completeText}, streamed: `onDelta` gets each piece of text as it
   * arrives. Providers without streaming deliver the whole text as one piece.
   */
  async streamText(
    prompt: LlmPrompt,
    type: AiRequestType,
    ctx: PipelineContext,
    onDelta: (delta: string) => void,
    options: TextCallOptions = {},
  ): Promise<string> {
    const { result } = await this.complete(prompt, type, ctx, false, {
      expectJson: false,
      ...options,
      onDelta,
    });
    return result.text;
  }

  /** Single provider call wrapped in timing + audit logging. */
  private async complete(
    prompt: LlmPrompt,
    type: AiRequestType,
    ctx: PipelineContext,
    isRetry = false,
    options: TextCallOptions & {
      expectJson?: boolean;
      onDelta?: (delta: string) => void;
    } = {},
  ): Promise<{ result: LlmCompletionResult }> {
    const startedAt = Date.now();
    try {
      const model =
        (type === AiRequestType.Vision ? this.visionModel : undefined) ??
        (ctx.tier ? this.tierModels[ctx.tier] : undefined);
      const { onDelta, expectJson, ...rest } = options;
      const request: LlmCompletionRequest = {
        prompt,
        type,
        // Reply/analysis expect JSON; the writing tools return plain text.
        expectJson: expectJson ?? !PLAIN_TEXT_TYPES.has(type),
        ...(rest.maxOutputTokens
          ? { maxOutputTokens: rest.maxOutputTokens }
          : {}),
        ...(rest.temperature !== undefined
          ? { temperature: rest.temperature }
          : {}),
        ...(rest.timeoutMs ? { timeoutMs: rest.timeoutMs } : {}),
        ...(rest.signal ? { signal: rest.signal } : {}),
        ...(model ? { model } : {}),
      };
      let result: LlmCompletionResult;
      if (onDelta && this.provider.stream) {
        result = await this.provider.stream(request, onDelta);
      } else {
        result = await this.provider.complete(request);
        if (onDelta && result.text) onDelta(result.text);
      }
      await this.requestLog.record({
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        type,
        source: ctx.source,
        provider: result.provider,
        model: result.model,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        latencyMs: Date.now() - startedAt,
        status: 'ok',
      });
      return { result };
    } catch (err) {
      await this.requestLog.record({
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        type,
        source: ctx.source,
        provider: this.provider.name,
        model: 'unknown',
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: Date.now() - startedAt,
        status: 'error',
        errorCode: isRetry ? 'LLM_RETRY_FAILED' : 'LLM_UPSTREAM_ERROR',
      });
      this.logger.error(
        `LLM provider "${this.provider.name}" failed for ${type}`,
        err instanceof Error ? err.stack : String(err),
      );
      // Transport/upstream failure (distinct from model drift) → 502.
      throw new BadGatewayException('AI provider is temporarily unavailable.');
    }
  }

  private async logStatusOverride(
    ctx: PipelineContext,
    type: AiRequestType,
    result: LlmCompletionResult,
    status: 'degraded',
  ): Promise<void> {
    await this.requestLog.record({
      userId: ctx.userId,
      conversationId: ctx.conversationId,
      type,
      source: ctx.source,
      provider: result.provider,
      model: result.model,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: 0,
      status,
      errorCode: 'OUTPUT_DEGRADED',
    });
  }

  private flatten(messages: { sender: string; content: string }[]): string {
    return messages.map((m) => `${m.sender}: ${m.content}`).join('\n');
  }
}
