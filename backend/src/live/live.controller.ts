import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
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
import { LiveService } from './live.service';

/** Live sessions of the browser extension. Contract: `docs/extension-api.md`. */
@Controller('v1/live')
@UseGuards(JwtAuthGuard)
export class LiveController {
  private readonly errors = new AllExceptionsFilter();

  constructor(private readonly live: LiveService) {}

  @Post('translate')
  @HttpCode(HttpStatus.OK)
  translate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveTranslateDto,
  ): Promise<LiveTextResponse> {
    return this.live.translate(user, dto);
  }

  @Post('summary')
  @HttpCode(HttpStatus.OK)
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveSummaryDto,
  ): Promise<LiveTextWithUsage> {
    return this.live.summary(user, dto);
  }

  @Post('review')
  @HttpCode(HttpStatus.OK)
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveReviewDto,
  ): Promise<LiveReviewResponse> {
    return this.live.review(user, dto);
  }

  @Post('suggest')
  @HttpCode(HttpStatus.OK)
  suggest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveSuggestDto,
  ): Promise<LiveSuggestResponse> {
    return this.live.suggest(user, dto);
  }

  @Post('vision')
  @HttpCode(HttpStatus.OK)
  vision(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveVisionDto,
  ): Promise<LiveTextWithUsage> {
    return this.live.vision(user, dto);
  }

  /**
   * Server-sent events: `{"delta":"…"}` per piece of text, then
   * `{"done":true,"silent":false}`. Errors before the stream opens are plain
   * JSON envelopes with their status; later ones arrive as `{"error":{…}}`.
   */
  @Post('hints')
  async hints(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LiveHintsDto,
    @Res() res: Response,
  ): Promise<void> {
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    const send = (event: unknown) => {
      if (!res.headersSent) {
        res.status(HttpStatus.OK);
        res.setHeader('content-type', 'text/event-stream; charset=utf-8');
        res.setHeader('cache-control', 'no-cache, no-transform');
        res.setHeader('x-accel-buffering', 'no');
        res.flushHeaders();
      }
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      const { silent } = await this.live.hints(user, dto, {
        signal: abort.signal,
        delta: (text) => send({ delta: text }),
      });
      send({ done: true, silent });
      res.end();
    } catch (err) {
      // Not started: the global filter answers with the right status.
      if (!res.headersSent) throw err;
      if (!abort.signal.aborted) {
        send({ error: this.errors.toEnvelope(err).envelope.error });
      }
      res.end();
    }
  }
}
