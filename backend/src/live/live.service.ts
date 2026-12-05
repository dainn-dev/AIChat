import { BadGatewayException, Injectable } from '@nestjs/common';
import {
  AiPipelineService,
  PipelineContext,
} from '../ai/pipeline/ai-pipeline.service';
import { AiRequestType, AiSource } from '../ai/enums/source.enum';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { estimateForSku } from '../usage/usage-estimate';
import { requestCharge, Sku, totalChars } from '../wallet/price-book';
import {
  LiveHintsDto,
  LiveReviewDto,
  LiveReviewResponse,
  LiveSuggestDto,
  LiveSuggestResponse,
  LiveSummaryDto,
  LiveTextResponse,
  LiveTextWithUsage,
  LiveTranslateDto,
  LiveVisionDto,
} from './dto/live.dto';
import {
  cleanTranslation,
  CopilotLangs,
  hintPrompt,
  isSilent,
  mergePrompt,
  parseReview,
  parseSuggestions,
  SILENCE_TOKEN,
  reviewPrompt,
  splitDialogue,
  stripThinking,
  subtitlePrompt,
  suggestPrompt,
  summaryPrompt,
  tailLines,
  visionPrompt,
} from './live-prompts';

/** Long outputs (review JSON, merged summaries) outlast the default timeout. */
const LONG_CALL_MS = 120_000;

/** Where a streamed hint goes: the SSE response of the controller. */
export interface HintSink {
  /** Aborts the upstream call when the client goes away. */
  signal: AbortSignal;
  delta(text: string): void;
}

/** A silent hint is refunded: thrown inside the quota, caught outside. */
class SilentHint extends Error {}

/**
 * Live sessions of the browser extension (`/v1/live/*`): subtitle
 * translation, copilot suggestions and hints, summary, review and screen
 * reading. Prompts and models live here, so the extension holds no provider
 * URL, model or key. Nothing sent is stored.
 *
 * Metering (price book, `src/wallet/price-book.ts`): a subtitle line is a flat
 * price; summary, suggest and hints are priced by the characters sent; review
 * and screen reading are flat. Usage history counts `assist`, `copilot` and
 * `vision` as before.
 */
@Injectable()
export class LiveService {
  constructor(
    private readonly pipeline: AiPipelineService,
    private readonly usage: UsageService,
  ) {}

  async translate(
    user: AuthenticatedUser,
    dto: LiveTranslateDto,
  ): Promise<LiveTextResponse> {
    const session = this.usage.currentSession();
    const call = () =>
      this.pipeline.completeText(
        subtitlePrompt(
          dto.text,
          { from: dto.from, to: dto.to, twoWay: dto.two_way },
          dto.terms,
        ),
        AiRequestType.Translate,
        this.context(user),
        {
          maxOutputTokens: Math.min(2000, 400 + dto.text.length * 2),
          temperature: 0.2,
        },
      );
    const raw = session
      ? await call()
      : await this.usage.meter({
          userId: user.sub,
          tier: user.tier,
          charge: requestCharge(
            UsageMetric.Assist,
            Sku.LiveSubtitleLine,
            dto.text.length,
          ),
          estimate: estimateForSku(Sku.LiveSubtitleLine, dto.text.length, {
            maxOutputTokens: Math.min(2000, 400 + dto.text.length * 2),
          }),
          surface: 'live',
          work: call,
        });
    return { text: cleanTranslation(raw) };
  }

  async summary(
    user: AuthenticatedUser,
    dto: LiveSummaryDto,
  ): Promise<LiveTextWithUsage> {
    const text = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(
        UsageMetric.Assist,
        Sku.LiveSummary,
        dto.dialogue.length,
      ),
      estimate: estimateForSku(Sku.LiveSummary, dto.dialogue.length, {
        maxOutputTokens: Math.min(
          12_000,
          1_500 * Math.max(1, splitDialogue(dto.dialogue).length + 1),
        ),
      }),
      surface: 'live',
      work: async () => {
        const ask = async (prompt: ReturnType<typeof summaryPrompt>) =>
          stripThinking(
            await this.pipeline.completeText(
              prompt,
              AiRequestType.Summarize,
              this.context(user),
              {
                maxOutputTokens: 1500,
                temperature: 0.2,
                timeoutMs: LONG_CALL_MS,
              },
            ),
          );
        const parts = splitDialogue(dto.dialogue);
        if (!parts.length) throw unusableAnswer();
        const summaries: string[] = [];
        for (const part of parts)
          summaries.push(await ask(summaryPrompt(part, dto.language)));
        const out =
          summaries.length === 1
            ? summaries[0]
            : await ask(mergePrompt(summaries, dto.language));
        if (!out) throw unusableAnswer();
        return out;
      },
    });
    return {
      text,
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  async review(
    user: AuthenticatedUser,
    dto: LiveReviewDto,
  ): Promise<LiveReviewResponse> {
    const review = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(
        UsageMetric.Copilot,
        Sku.LiveReview,
        dto.dialogue.length,
      ),
      estimate: estimateForSku(Sku.LiveReview, dto.dialogue.length),
      surface: 'live',
      work: async () => {
        const raw = await this.pipeline.completeText(
          reviewPrompt(dto.preset, {
            dialogue: tailLines(dto.dialogue),
            hasMic: dto.has_mic,
            language: dto.language,
          }),
          AiRequestType.Copilot,
          this.context(user),
          { maxOutputTokens: 4000, timeoutMs: LONG_CALL_MS },
        );
        const parsed = parseReview(raw, dto.preset, dto.has_mic);
        if (!parsed) throw unusableAnswer();
        return parsed;
      },
    });
    return {
      review,
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  async suggest(
    user: AuthenticatedUser,
    dto: LiveSuggestDto,
  ): Promise<LiveSuggestResponse> {
    const charsIn = totalChars(
      dto.question,
      dto.recent,
      dto.context,
      dto.draft,
    );
    const suggestions = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Copilot, Sku.LiveSuggest, charsIn),
      estimate: estimateForSku(Sku.LiveSuggest, charsIn),
      surface: 'live',
      work: async () => {
        const raw = await this.pipeline.completeText(
          suggestPrompt(dto.preset, langs(dto), {
            question: dto.question,
            draft: dto.draft?.trim(),
            recent: dto.recent,
            context: dto.context,
          }),
          AiRequestType.Copilot,
          this.context(user),
          { maxOutputTokens: 800 },
        );
        const rows = parseSuggestions(raw, dto.suggestion_type);
        if (!rows.length) throw unusableAnswer();
        return rows;
      },
    });
    return {
      suggestions,
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  /**
   * Streams talking points into `sink`. Resolves `silent: true` when the
   * model has nothing to say (meeting remark not aimed at the user); such a
   * hint is not counted. Errors before the first delta reach the caller as
   * usual; the controller reports later ones inside the stream.
   */
  async hints(
    user: AuthenticatedUser,
    dto: LiveHintsDto,
    sink: HintSink,
  ): Promise<{ silent: boolean }> {
    try {
      const charsIn = totalChars(dto.question, dto.recent, dto.context);
      await this.usage.meter({
        userId: user.sub,
        tier: user.tier,
        charge: requestCharge(UsageMetric.Copilot, Sku.LiveHints, charsIn),
        estimate: estimateForSku(Sku.LiveHints, charsIn, {
          maxOutputTokens: 400,
        }),
        surface: 'live',
        work: async () => {
          // Held back while the text could still spell the silence token.
          const gate = new SilenceGate(sink);
          const full = await this.pipeline.streamText(
            hintPrompt(dto.preset, langs(dto), {
              question: dto.question,
              recent: dto.recent,
              context: dto.context,
            }),
            AiRequestType.Copilot,
            this.context(user),
            (d) => gate.push(d),
            { maxOutputTokens: 400, signal: sink.signal },
          );
          const answer = stripThinking(full);
          if (!answer || isSilent(answer)) throw new SilentHint();
          gate.flush();
        },
      });
      return { silent: false };
    } catch (err) {
      if (err instanceof SilentHint) return { silent: true };
      throw err;
    }
  }

  async vision(
    user: AuthenticatedUser,
    dto: LiveVisionDto,
  ): Promise<LiveTextWithUsage> {
    const text = await this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Vision, Sku.LiveVision),
      estimate: estimateForSku(Sku.LiveVision, 0, { images: 1 }),
      surface: 'live',
      work: async () => {
        const raw = stripThinking(
          await this.pipeline.completeText(
            visionPrompt(dto.image, dto.language),
            AiRequestType.Vision,
            this.context(user),
            {
              maxOutputTokens: 1500,
              temperature: 0.2,
              timeoutMs: LONG_CALL_MS,
            },
          ),
        );
        if (!raw) throw unusableAnswer();
        return isSilent(raw) ? '' : raw;
      },
    });
    return {
      text,
      usage: await this.usage.getUsageSummary(user.sub, user.tier),
    };
  }

  private context(user: AuthenticatedUser): PipelineContext {
    return { source: AiSource.Extension, userId: user.sub, tier: user.tier };
  }
}

const langs = (dto: LiveHintsDto): CopilotLangs => ({
  spoken: dto.spoken,
  reading: dto.reading,
  suggestionType: dto.suggestion_type,
});

/** Holds deltas back while they could still spell {@link SILENCE_TOKEN}. */
export class SilenceGate {
  private pending = '';
  private released = false;

  constructor(private readonly sink: Pick<HintSink, 'delta'>) {}

  push(delta: string): void {
    if (this.released) {
      this.sink.delta(delta);
      return;
    }
    this.pending += delta;
    // A reasoning block is never shown: wait for its end and drop it.
    const start = this.pending.trimStart();
    if (start.startsWith('<think>')) {
      const end = start.indexOf('</think>');
      if (end < 0) return;
      this.pending = start.slice(end + '</think>'.length);
    } else if ('<think>'.startsWith(start) && start) {
      return;
    }
    const head = this.pending.trimStart().toUpperCase();
    if (!head || SILENCE_TOKEN.startsWith(head) || isSilent(head)) return;
    this.flush();
  }

  /** Sends what is held back (the answer was not the silence token). */
  flush(): void {
    if (this.released) return;
    this.released = true;
    const text = this.pending.trimStart();
    if (text) this.sink.delta(text);
  }
}

const unusableAnswer = () =>
  new BadGatewayException({
    code: 'AI_BAD_OUTPUT',
    message: 'The AI returned an unusable answer. Please try again.',
  });
