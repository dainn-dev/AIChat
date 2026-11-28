import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Matches } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { PaymentsService } from './payments.service';

export class CreateOrderDto {
  @Matches(/^[a-z0-9_-]{1,32}$/)
  pack_id!: string;
}

/** Prepaid credits: balance, packs, orders (docs/credits-api.md). */
@Controller('v1/credits')
@UseGuards(JwtAuthGuard)
export class CreditsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.payments.overview(user.sub);
  }

  @Post('orders')
  @HttpCode(HttpStatus.CREATED)
  createOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ) {
    return this.payments.createOrder(user.sub, dto.pack_id);
  }

  @Get('orders/:id')
  getOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.payments.getOrder(user.sub, id);
  }
}

const page = (title: string, body: string) =>
  `<!doctype html><html lang="vi"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<title>${title}</title></head><body style="font-family:sans-serif;` +
  `max-width:32rem;margin:3rem auto;padding:0 1rem;text-align:center">` +
  `<h2>${title}</h2><p>${body}</p></body></html>`;

/**
 * payOS callbacks. The webhook is public (payOS cannot send a bearer token):
 * only signed bodies have any effect, and it always answers 200 so payOS's
 * webhook-URL check and retries succeed.
 */
@Controller('v1/payments')
export class PaymentsWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('payos/webhook')
  @HttpCode(HttpStatus.OK)
  async payosWebhook(@Body() body: unknown) {
    await this.payments.handleWebhook(body);
    return { success: true };
  }

  @Get('return')
  @Header('content-type', 'text/html; charset=utf-8')
  returned(): string {
    return page(
      'Đã nhận thanh toán',
      'Lượt sẽ được cộng trong giây lát. Hãy quay lại ứng dụng DBoard.',
    );
  }

  @Get('cancel')
  @Header('content-type', 'text/html; charset=utf-8')
  cancelled(): string {
    return page(
      'Đã huỷ thanh toán',
      'Bạn chưa bị trừ tiền. Hãy quay lại ứng dụng DBoard.',
    );
  }
}
