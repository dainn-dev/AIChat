import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/jwt-payload';
import {
  BillingOverview,
  BillingService,
  OrderView,
  PlanPriceView,
} from './billing.service';
import { CheckoutDto } from './dto/checkout.dto';

/** Plans, checkout and the PayOS webhook (`docs/billing-api.md`). */
@Controller('v1/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** Public: prices of every plan on sale, for the pricing page. */
  @Get('plans')
  plans(): { currency: 'VND'; enabled: boolean; plans: PlanPriceView[] } {
    return {
      currency: 'VND',
      enabled: this.billing.enabled,
      plans: this.billing.plans(),
    };
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  overview(@CurrentUser() user: AuthenticatedUser): Promise<BillingOverview> {
    return this.billing.overview(user.sub);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutDto,
  ): Promise<{ order_code: number; checkout_url: string }> {
    return this.billing.checkout(user.sub, dto.tier, dto.period);
  }

  @Get('orders/:orderCode')
  @UseGuards(JwtAuthGuard)
  order(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode', ParseIntPipe) orderCode: number,
  ): Promise<OrderView> {
    return this.billing.order(user.sub, orderCode);
  }

  /**
   * Called by PayOS. Authenticated by the HMAC signature of `data`, not by a
   * token. Any 2xx tells PayOS the event arrived; unknown orders (such as the
   * test event PayOS sends when the URL is registered) are acknowledged too.
   * `unknown` body: the global ValidationPipe leaves it as sent.
   */
  @Post('payos/webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(@Body() body: unknown): Promise<{ success: true }> {
    await this.billing.handleWebhook(body);
    return { success: true };
  }
}
