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
import {
  ExtDraftDto,
  ExtReplyDto,
  ExtTextsResponse,
  ExtToneDto,
  ExtTranslateDto,
} from './dto/ext.dto';
import { ExtensionService } from './extension.service';

/**
 * Browser extension chat tools. Auth-protected, metered on the per-user
 * `assist` quota, tagged `source: extension`. See docs/extension-api.md.
 */
@Controller('v1/ext')
@UseGuards(JwtAuthGuard)
export class ExtensionController {
  constructor(private readonly ext: ExtensionService) {}

  @Post('translate')
  @HttpCode(HttpStatus.OK)
  translate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ExtTranslateDto,
  ): Promise<ExtTextsResponse> {
    return this.ext.translate(user, dto);
  }

  @Post('draft')
  @HttpCode(HttpStatus.OK)
  draft(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ExtDraftDto,
  ): Promise<ExtTextsResponse> {
    return this.ext.draft(user, dto);
  }

  @Post('tone')
  @HttpCode(HttpStatus.OK)
  tone(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ExtToneDto,
  ): Promise<ExtTextsResponse> {
    return this.ext.tone(user, dto);
  }

  @Post('reply')
  @HttpCode(HttpStatus.OK)
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ExtReplyDto,
  ): Promise<ExtTextsResponse> {
    return this.ext.reply(user, dto);
  }
}
