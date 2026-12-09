import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../../auth/jwt-payload';
import { PosthogService } from '../../observability/posthog.service';
import { RateLimit } from '../../rate-limit/rate-limit.decorator';
import { RateLimitGuard } from '../../rate-limit/rate-limit.guard';

export enum ReportSurface {
  Keyboard = 'keyboard',
  Share = 'share',
  App = 'app',
  Extension = 'extension',
  Live = 'live',
}

export enum ReportAction {
  Reply = 'reply',
  Summarize = 'summarize',
  Rewrite = 'rewrite',
  Write = 'write',
  Correct = 'correct',
  Translate = 'translate',
  Chat = 'chat',
}

export enum ReportReason {
  Inappropriate = 'inappropriate',
  Offensive = 'offensive',
  Sexual = 'sexual',
  Harmful = 'harmful',
  Inaccurate = 'inaccurate',
  Other = 'other',
}

export class CreateAiReportDto {
  @IsEnum(ReportSurface)
  surface!: ReportSurface;

  @IsEnum(ReportAction)
  action!: ReportAction;

  @IsOptional()
  @IsEnum(ReportReason)
  reason?: ReportReason;

  /** The AI output being reported. */
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content!: string;
}

/** In-app reporting required by Google Play's generative-AI policy. */
@Controller('v1/ai/reports')
@UseGuards(JwtAuthGuard, RateLimitGuard)
export class AiReportsController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly posthog: PosthogService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit({
    name: 'ai-report-user',
    limit: 20,
    windowMs: 60 * 60_000,
    subject: 'user',
  })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAiReportDto,
  ): Promise<{ id: string }> {
    const reason = dto.reason ?? ReportReason.Inappropriate;
    const [row]: Array<{ id: string }> = await this.dataSource.query(
      `INSERT INTO ai_content_reports (user_id, surface, action, reason, content)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [user.sub, dto.surface, dto.action, reason, dto.content],
    );
    this.posthog.capture(user.sub, 'ai_content_reported', {
      surface: dto.surface,
      action: dto.action,
      reason,
    });
    return { id: row.id };
  }
}
