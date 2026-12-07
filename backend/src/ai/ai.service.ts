import { Injectable } from '@nestjs/common';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { estimateForSku } from '../usage/usage-estimate';
import { requestCharge, Sku, totalChars } from '../wallet/price-book';
import {
  AiPipelineService,
  PipelineContext,
} from './pipeline/ai-pipeline.service';
import { ReplyRequestDto, ReplyResponse } from './dto/reply.dto';
import { RewriteRequestDto, RewriteResponse } from './dto/rewrite.dto';
import { AnalyzeRequestDto, AnalyzeResponse } from './dto/analyze.dto';
import { AiSource } from './enums/source.enum';

const DEFAULT_REPLY_COUNT = 3;

/**
 * Thin orchestration layer between the `/ai/*` controllers and the pipeline.
 * Maps request DTOs to pipeline inputs and shapes the response contract.
 *
 * Each call is one metered generation (`UsageMetric.Reply`, like every
 * keyboard action) run through `meter`, so the wallet hold is placed before
 * calling the LLM and the response carries the live usage snapshot. Source is always `app`.
 */
@Injectable()
export class AiService {
  constructor(
    private readonly pipeline: AiPipelineService,
    private readonly usage: UsageService,
  ) {}

  async reply(
    user: AuthenticatedUser,
    dto: ReplyRequestDto,
  ): Promise<ReplyResponse> {
    const replies = await this.metered(
      user,
      Sku.ReplySuggest,
      this.conversationChars(dto),
      (ctx) =>
        this.pipeline.generateReplies(
          {
            messages: dto.messages,
            tone: dto.tone,
            count: dto.count ?? DEFAULT_REPLY_COUNT,
            userGoal: dto.user_goal,
            relationshipStage: dto.relationship_stage,
          },
          ctx,
        ),
    );
    return { replies, usage: await this.snapshot(user) };
  }

  async rewrite(
    user: AuthenticatedUser,
    dto: RewriteRequestDto,
  ): Promise<RewriteResponse> {
    const text = await this.metered(
      user,
      Sku.WriteEdit,
      dto.text.length,
      (ctx) => this.pipeline.rewrite({ text: dto.text, tone: dto.tone }, ctx),
    );
    return { text, usage: await this.snapshot(user) };
  }

  async analyze(
    user: AuthenticatedUser,
    dto: AnalyzeRequestDto,
  ): Promise<AnalyzeResponse> {
    const analysis = await this.metered(
      user,
      Sku.ChatAnalyze,
      this.conversationChars(dto),
      (ctx) =>
        this.pipeline.analyze(
          {
            messages: dto.messages,
            userGoal: dto.user_goal,
            relationshipStage: dto.relationship_stage,
          },
          ctx,
        ),
    );
    return { ...analysis, usage: await this.snapshot(user) };
  }

  private metered<T>(
    user: AuthenticatedUser,
    sku: Sku,
    chars: number,
    work: (ctx: PipelineContext) => Promise<T>,
  ): Promise<T> {
    return this.usage.meter({
      userId: user.sub,
      tier: user.tier,
      charge: requestCharge(UsageMetric.Reply, sku, chars),
      estimate: estimateForSku(sku, chars),
      surface: 'app',
      work: () =>
        work({ source: AiSource.App, userId: user.sub, tier: user.tier }),
    });
  }

  private snapshot(user: AuthenticatedUser) {
    return this.usage.getUsageSummary(user.sub, user.tier);
  }

  private conversationChars(
    dto: Pick<
      AnalyzeRequestDto,
      'messages' | 'user_goal' | 'relationship_stage'
    >,
  ): number {
    return totalChars(
      ...dto.messages.map((message) => message.content),
      dto.user_goal,
      dto.relationship_stage,
    );
  }
}
