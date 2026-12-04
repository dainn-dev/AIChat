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
  WalletBillingConfigView,
  WalletTopupOrderView,
} from './billing.service';
import { CheckoutDto } from './dto/checkout.dto';

/** Wallet top-ups and PayOS webhook (`docs/billing-api.md`). */
@Controller('v1/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** Public pricing and permitted top-up range. */
  @Get('config')
  config(): WalletBillingConfigView {
    return this.billing.config();
  }

  /** @deprecated Compatibility endpoint for old portal builds. */
  @Get('plans')
  plans(): WalletBillingConfigView & { plans: [] } {
    return { ...this.billing.config(), plans: [] };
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
    return this.billing.checkout(user.sub, dto.amount);
  }

  @Get('orders/:orderCode')
  @UseGuards(JwtAuthGuard)
  order(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderCode', ParseIntPipe) orderCode: number,
  ): Promise<WalletTopupOrderView> {
    return this.billing.order(user.sub, orderCode);
  }

  /**
   * Called by PayOS. Authentication is the HMAC signature of `data`, not a JWT.
   * Unknown orders are acknowledged because PayOS sends a test event when a
   * webhook URL is registered.
   */
  @Post('payos/webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(@Body() body: unknown): Promise<{ success: true }> {
    await this.billing.handleWebhook(body);
    return { success: true };
  }
}
