import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import type { AuthConfig, BillingConfig } from '../config/configuration';
import { linkEmail, MailService } from '../mail/mail.service';
import {
  WalletLedgerView,
  WalletPriceView,
  WalletService,
} from '../wallet/wallet.service';
import { MIN_CHARGE_VND } from '../wallet/price-book';
import { WalletTopupOrder } from './entities/wallet-topup-order.entity';
import {
  PAYMENT_GATEWAY,
  type PaymentGateway,
  type WebhookPayment,
} from './payment-gateway';

export interface WalletBillingConfigView {
  currency: 'VND';
  enabled: boolean;
  min_topup_vnd: number;
  max_topup_vnd: number;
  topup_step_vnd: number;
  /** Version of the price book every charge records. */
  price_book_version: string;
  /** Every request charges at least this much. */
  min_charge_vnd: number;
  /** One rule per priced operation (SKU); see `src/wallet/price-book.ts`. */
  prices: WalletPriceView[];
}

export interface WalletTopupOrderView {
  order_code: number;
  amount_vnd: number;
  /** A pending order with a lapsed link is displayed as expired. */
  status: WalletTopupOrder['status'];
  created_at: string;
  paid_at: string | null;
  /** Present only while the link is still payable. */
  checkout_url: string | null;
}

export interface BillingOverview extends WalletBillingConfigView {
  balance_vnd: number;
  orders: WalletTopupOrderView[];
  transactions: WalletLedgerView[];
}

export type FulfillOutcome = 'paid' | 'already_paid' | 'unknown' | 'underpaid';

/** Reuse a pending link only if it stays payable at least this long. */
const REUSE_MARGIN_MS = 2 * 60_000;
const CHECKOUTS_PER_HOUR = 10;
/** Ask PayOS about one order at most this often (the portal polls every 3 s). */
const RECONCILE_EVERY_MS = 2_000;
const HISTORY = 50;

/** Arbitrary-amount prepaid VND wallet top-ups through PayOS. */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly cfg: BillingConfig;
  private readonly portalUrl: string;
  private readonly lastReconcile = new Map<number, number>();

  constructor(
    @InjectRepository(WalletTopupOrder)
    private readonly orders: Repository<WalletTopupOrder>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly wallet: WalletService,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    this.cfg = config.getOrThrow<BillingConfig>('billing');
    this.portalUrl = config.getOrThrow<AuthConfig>('auth').portalUrl;
  }

  get enabled(): boolean {
    return this.gateway.enabled;
  }

  config(): WalletBillingConfigView {
    return {
      currency: 'VND',
      enabled: this.enabled,
      min_topup_vnd: this.wallet.minTopupVnd,
      max_topup_vnd: this.wallet.maxTopupVnd,
      topup_step_vnd: this.wallet.topupStepVnd,
      price_book_version: this.wallet.priceBookVersion,
      min_charge_vnd: MIN_CHARGE_VND,
      prices: this.wallet.prices(),
    };
  }

  async overview(userId: string): Promise<BillingOverview> {
    await this.mustFindUser(userId);
    const [balanceVnd, orders, transactions] = await Promise.all([
      this.wallet.balance(userId),
      this.orders.find({
        where: { userId },
        order: { createdAt: 'DESC' },
        take: HISTORY,
      }),
      this.wallet.history(userId, HISTORY),
    ]);
    return {
      ...this.config(),
      balance_vnd: balanceVnd,
      orders: orders.map((order) => this.view(order)),
      transactions,
    };
  }

  /** Starts or reuses a checkout for an exact VND wallet top-up amount. */
  async checkout(
    userId: string,
    amount: number,
  ): Promise<{ order_code: number; checkout_url: string }> {
    this.assertTopupAmount(amount);
    if (!this.gateway.enabled) {
      throw new ServiceUnavailableException({
        code: 'BILLING_UNAVAILABLE',
        message: 'Payments are not available right now.',
      });
    }
    await this.mustFindUser(userId);

    const now = new Date();
    const reusable = await this.orders.findOne({
      where: {
        userId,
        amountVnd: amount,
        status: 'pending',
        linkExpiresAt: MoreThan(new Date(now.getTime() + REUSE_MARGIN_MS)),
      },
      order: { createdAt: 'DESC' },
    });
    if (reusable?.checkoutUrl) {
      return {
        order_code: reusable.orderCode,
        checkout_url: reusable.checkoutUrl,
      };
    }

    const recent = await this.orders.count({
      where: {
        userId,
        createdAt: MoreThan(new Date(now.getTime() - 3600_000)),
      },
    });
    if (recent >= CHECKOUTS_PER_HOUR) {
      throw new HttpException(
        {
          code: 'TOO_MANY_CHECKOUTS',
          message: 'Too many checkouts. Try again in an hour.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const linkExpiresAt = new Date(
      now.getTime() + this.cfg.linkTtlMinutes * 60_000,
    );
    const [row] = (await this.orders.query(
      `INSERT INTO wallet_topup_orders (user_id, amount_vnd, link_expires_at)
       VALUES ($1, $2, $3) RETURNING id, order_code`,
      [userId, amount, linkExpiresAt],
    )) as Array<{ id: string; order_code: string }>;
    const orderCode = Number(row.order_code);

    let link: { checkoutUrl: string; paymentLinkId: string | null };
    try {
      link = await this.gateway.createLink({
        orderCode,
        amount,
        // Kept short for bank-transfer descriptions accepted by PayOS banks.
        description: `CW${orderCode}`.slice(0, 25),
        returnUrl: `${this.portalUrl}/billing/orders/${orderCode}`,
        cancelUrl: `${this.portalUrl}/billing/orders/${orderCode}`,
        expiresAt: linkExpiresAt,
      });
    } catch (err) {
      this.logger.error(
        `wallet checkout ${orderCode}: payment link failed`,
        err instanceof Error ? err.message : String(err),
      );
      await this.orders.update(row.id, { status: 'cancelled' });
      throw new BadGatewayException({
        code: 'PAYMENT_PROVIDER_ERROR',
        message: 'The payment service did not answer. Try again in a moment.',
      });
    }
    await this.orders.update(row.id, {
      checkoutUrl: link.checkoutUrl,
      paymentLinkId: link.paymentLinkId,
    });
    return { order_code: orderCode, checkout_url: link.checkoutUrl };
  }

  /** Returns one owner-scoped order, reconciling pending status with PayOS. */
  async order(
    userId: string,
    orderCode: number,
  ): Promise<WalletTopupOrderView> {
    let order = await this.orders.findOne({ where: { orderCode, userId } });
    if (!order) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'No such order.',
      });
    }
    if (order.status === 'pending' && this.gateway.enabled) {
      await this.reconcile(order);
      order = (await this.orders.findOne({ where: { id: order.id } })) ?? order;
    }
    return this.view(order);
  }

  /** PayOS webhook, authenticated by the signature checked by the gateway. */
  async handleWebhook(body: unknown): Promise<FulfillOutcome | 'ignored'> {
    const payment: WebhookPayment | null = this.gateway.verifyWebhook(body);
    if (!payment) {
      throw new BadRequestException({
        code: 'INVALID_SIGNATURE',
        message: 'Invalid signature.',
      });
    }
    if (!payment.success) return 'ignored';
    return this.fulfill(payment.orderCode, payment.amount, payment.reference);
  }

  /**
   * Credits the expected top-up exactly once in the same transaction that marks
   * its order paid. Extra money reported by the provider is never minted into
   * the wallet; underpayments are left unfulfilled for manual reconciliation.
   */
  async fulfill(
    orderCode: number,
    amountPaid: number,
    reference: string | null,
  ): Promise<FulfillOutcome> {
    const result = await this.orders.manager.transaction(async (manager) => {
      const [order] = (await manager.query(
        `SELECT id, user_id, amount_vnd, status
           FROM wallet_topup_orders
          WHERE order_code = $1 FOR UPDATE`,
        [orderCode],
      )) as Array<{
        id: string;
        user_id: string | null;
        amount_vnd: number;
        status: WalletTopupOrder['status'];
      }>;
      if (!order) return { outcome: 'unknown' as const };
      if (order.status === 'paid') {
        return { outcome: 'already_paid' as const };
      }
      if (amountPaid < order.amount_vnd) {
        this.logger.error(
          `wallet order ${orderCode}: paid ${amountPaid} of ${order.amount_vnd} VND; balance not credited`,
        );
        return { outcome: 'underpaid' as const };
      }

      let receipt: { email: string; balanceVnd: number } | null = null;
      if (order.user_id) {
        const [user] = (await manager.query(
          `SELECT email FROM users WHERE id = $1 FOR KEY SHARE`,
          [order.user_id],
        )) as Array<{ email: string }>;
        if (user) {
          const balanceVnd = await this.wallet.creditTopup(
            manager,
            order.user_id,
            order.amount_vnd,
            order.id,
          );
          receipt = { email: user.email, balanceVnd };
        }
      }
      await manager.query(
        `UPDATE wallet_topup_orders
            SET status = 'paid', paid_at = now(), reference = $2, updated_at = now()
          WHERE id = $1`,
        [order.id, reference?.slice(0, 64) ?? null],
      );
      return { outcome: 'paid' as const, order, receipt };
    });

    if (result.outcome === 'paid') {
      this.logger.log(
        `wallet order ${orderCode} paid (${result.order.amount_vnd} VND)`,
      );
      if (result.receipt) {
        void this.sendReceipt(result.order.amount_vnd, result.receipt);
      }
    }
    return result.outcome;
  }

  private assertTopupAmount(amount: number): void {
    const valid =
      Number.isSafeInteger(amount) &&
      amount >= this.wallet.minTopupVnd &&
      amount <= this.wallet.maxTopupVnd &&
      amount % this.wallet.topupStepVnd === 0;
    if (!valid) {
      throw new BadRequestException({
        code: 'INVALID_TOPUP_AMOUNT',
        message: `Amount must be from ${this.wallet.minTopupVnd} to ${this.wallet.maxTopupVnd} VND in increments of ${this.wallet.topupStepVnd} VND.`,
        details: {
          min_topup_vnd: this.wallet.minTopupVnd,
          max_topup_vnd: this.wallet.maxTopupVnd,
          topup_step_vnd: this.wallet.topupStepVnd,
        },
      });
    }
  }

  private async reconcile(order: WalletTopupOrder): Promise<void> {
    const now = Date.now();
    if (
      now - (this.lastReconcile.get(order.orderCode) ?? 0) <
      RECONCILE_EVERY_MS
    ) {
      return;
    }
    if (this.lastReconcile.size > 1000) this.lastReconcile.clear();
    this.lastReconcile.set(order.orderCode, now);
    try {
      const state = await this.gateway.getStatus(order.orderCode);
      if (state.status === 'paid') {
        await this.fulfill(order.orderCode, state.amountPaid, state.reference);
      } else if (state.status !== 'pending') {
        await this.orders.update(
          { id: order.id, status: 'pending' },
          { status: state.status },
        );
      }
    } catch (err) {
      // A later signed webhook can still fulfill the order.
      this.logger.warn(
        `wallet order ${order.orderCode}: status check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async sendReceipt(
    amountVnd: number,
    receipt: { email: string; balanceVnd: number },
  ): Promise<void> {
    await this.mail
      .send(
        linkEmail({
          to: receipt.email,
          subject: 'Your Chippi wallet has been credited',
          intro: `Thank you for your payment. ${amountVnd.toLocaleString('vi-VN')} VND was added to your wallet. Your new balance is ${receipt.balanceVnd.toLocaleString('vi-VN')} VND.`,
          action: 'See your wallet',
          url: `${this.portalUrl}/billing`,
          outro: 'Keep this email as your receipt.',
        }),
      )
      .catch((err: unknown) =>
        this.logger.warn(
          `wallet receipt email failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }

  private async mustFindUser(userId: string): Promise<User> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User no longer exists.');
    return user;
  }

  private view(order: WalletTopupOrder): WalletTopupOrderView {
    const lapsed = order.linkExpiresAt.getTime() <= Date.now();
    const status =
      order.status === 'pending' && lapsed ? 'expired' : order.status;
    return {
      order_code: order.orderCode,
      amount_vnd: order.amountVnd,
      status,
      created_at: order.createdAt.toISOString(),
      paid_at: order.paidAt?.toISOString() ?? null,
      checkout_url: status === 'pending' ? order.checkoutUrl : null,
    };
  }
}
