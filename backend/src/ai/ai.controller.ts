import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { AiService } from './ai.service';
import { ReplyRequestDto, ReplyResponse } from './dto/reply.dto';
import { RewriteRequestDto, RewriteResponse } from './dto/rewrite.dto';
import { AnalyzeRequestDto, AnalyzeResponse } from './dto/analyze.dto';

/**
 * Unified AI endpoints (DAI-124 §3): reply / rewrite / analyze, on inline
 * `messages[]` / `text` (stateless).
 *
 * Every call is a paid LLM call, so the routes require a bearer token and each
 * is metered through `UsageService.runWithQuota` (daily quota + spend cap),
 * exactly like the keyboard surface.
 */
@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Post('reply')
  @HttpCode(HttpStatus.OK)
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReplyRequestDto,
  ): Promise<ReplyResponse> {
    return this.ai.reply(user, dto);
  }

  @Post('rewrite')
  @HttpCode(HttpStatus.OK)
  rewrite(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RewriteRequestDto,
  ): Promise<RewriteResponse> {
    return this.ai.rewrite(user, dto);
  }

  @Post('analyze')
  @HttpCode(HttpStatus.OK)
  analyze(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AnalyzeRequestDto,
  ): Promise<AnalyzeResponse> {
    return this.ai.analyze(user, dto);
  }
}
