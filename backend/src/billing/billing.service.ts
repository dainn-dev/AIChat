import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, MoreThan, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import type {
  AuthConfig,
  BillingConfig,
  BillingPeriod,
  PaidTier,
} from '../config/configuration';
import { Tier } from '../common/tiers';
import { linkEmail, MailService } from '../mail/mail.service';
import { PaymentOrder } from './entities/payment-order.entity';
import {
  PAYMENT_GATEWAY,
  type PaymentGateway,
  type WebhookPayment,
} from './payment-gateway';
import {
  BILLING_PERIODS,
  expirePlanIfDue,
  isActivePaid,
  PAID_TIERS,
  PERIOD_DAYS,
  planAfterPurchase,
  tierRank,
} from './plan-term';

export interface PlanPriceView {
  tier: PaidTier;
  period: BillingPeriod;
  days: number;
  /** VND. */
  amount: number;
}

export interface OrderView {
  order_code: number;
  tier: PaidTier;
  period: BillingPeriod;
  days: number;
  amount: number;
  /** `pending` with a lapsed link reads `expired`; a late payment still counts. */
  status: PaymentOrder['status'];
  created_at: string;
  paid_at: string | null;
  plan_expires_at: string | null;
  /** While the link can still be paid. */
  checkout_url: string | null;
}

export interface BillingOverview {
  tier: Tier;
  /** Null on free, or on a paid plan with no end date. */
  tier_expires_at: string | null;
  orders: OrderView[];
}

export type FulfillOutcome = 'paid' | 'already_paid' | 'unknown' | 'underpaid';

/** Reuse a pending link only if it stays payable at least this long. */
const REUSE_MARGIN_MS = 2 * 60_000;
/** Checkouts a user may start per hour. */
const CHECKOUTS_PER_HOUR = 10;
const SWEEP_INTERVAL_MS = 60 * 60_000;
/** Ask PayOS about one order at most this often (the portal polls every 3 s). */
const RECONCILE_EVERY_MS = 2_000;
const HISTORY = 20;

const NAMES: Record<PaidTier, string> = {
  plus: 'Plus',
  pro: 'Pro',
  max: 'Max',
};

/**
 * Prepaid plans paid through the {@link PaymentGateway} (PayOS).
 *
 * A checkout fixes the plan, period and price in a `payment_orders` row and
 * returns the provider's checkout URL. The plan changes only when the payment
 * is confirmed: by the signed webhook, or by asking the provider when the
 * portal shows the order (in case the webhook is late). Both go through
 * {@link fulfill}, which is idempotent. Plans do not renew by themselves; an
 * hourly sweep (and every token refresh) moves lapsed plans back to `free`.
 */
@Injectable()
export class BillingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);
  private readonly cfg: BillingConfig;
  private readonly portalUrl: string;
  private sweep?: NodeJS.Timeout;
  private readonly lastReconcile = new Map<number, number>();

  constructor(
    @InjectRepository(PaymentOrder)
    private readonly orders: Repository<PaymentOrder>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    this.cfg = config.getOrThrow<BillingConfig>('billing');
    this.portalUrl = config.getOrThrow<AuthConfig>('auth').portalUrl;
  }

  onApplicationBootstrap(): void {
    this.sweep = setInterval(() => void this.expireDue(), SWEEP_INTERVAL_MS);
    this.sweep.unref();
  }

  onModuleDestroy(): void {
    if (this.sweep) clearInterval(this.sweep);
  }

  get enabled(): boolean {
    return this.gateway.enabled;
  }

  /** Every plan and period on sale, cheapest plan first. */
  plans(): PlanPriceView[] {
    const out: PlanPriceView[] = [];
    for (const tier of PAID_TIERS) {
      for (const period of BILLING_PERIODS) {
        const amount = this.cfg.prices[tier][period];
        if (amount)
          out.push({ tier, period, days: PERIOD_DAYS[period], amount });
      }
    }
    return out;
  }

  async overview(userId: string): Promise<BillingOverview> {
    const user = await this.mustFindUser(userId);
    const orders = await this.orders.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: HISTORY,
    });
    return {
      tier: user.tier,
      tier_expires_at: user.tierExpiresAt?.toISOString() ?? null,
      orders: orders.map((o) => this.view(o)),
    };
  }

  /** Starts (or reuses) a checkout for `tier` and `period`. */
  async checkout(
    userId: string,
    tier: PaidTier,
    period: BillingPeriod,
  ): Promise<{ order_code: number; checkout_url: string }> {
    const amount = this.cfg.prices[tier]?.[period];
    if (!amount) {
      throw new BadRequestException({
        code: 'PLAN_NOT_SOLD',
        message: 'This plan is not on sale.',
      });
    }
    if (!this.gateway.enabled) {
      throw new ServiceUnavailableException({
        code: 'BILLING_UNAVAILABLE',
        message: 'Payments are not available right now.',
      });
    }

    const user = await this.mustFindUser(userId);
    const now = new Date();
    const current = { tier: user.tier, expiresAt: user.tierExpiresAt };
    if (isActivePaid(current, now)) {
      if (current.expiresAt === null) {
        throw new ConflictException({
          code: 'PLAN_NOT_RENEWABLE',
          message: 'Your plan has no end date, so there is nothing to renew.',
        });
      }
      if (tierRank(current.tier) > tierRank(tier)) {
        throw new ConflictException({
          code: 'PLAN_DOWNGRADE',
          message: `Your ${current.tier} plan is still running. You can switch to a smaller plan once it ends.`,
          details: { tier_expires_at: current.expiresAt.toISOString() },
        });
      }
    }

    const reusable = await this.orders.findOne({
      where: {
        userId,
        tier,
        period,
        amount,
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

    const days = PERIOD_DAYS[period];
    const linkExpiresAt = new Date(
      now.getTime() + this.cfg.linkTtlMinutes * 60_000,
    );
    const [row] = (await this.orders.query(
      `INSERT INTO payment_orders (user_id, tier, period, days, amount, link_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, order_code`,
      [userId, tier, period, days, amount, linkExpiresAt],
    )) as Array<{ id: string; order_code: string }>;
    const orderCode = Number(row.order_code);

    let link: { checkoutUrl: string; paymentLinkId: string | null };
    try {
      link = await this.gateway.createLink({
        orderCode,
        amount,
        // Shown on the bank transfer; PayOS limits some accounts to 9 characters.
        description: `CP${orderCode}`.slice(0, 25),
        returnUrl: `${this.portalUrl}/billing/orders/${orderCode}`,
        cancelUrl: `${this.portalUrl}/billing/orders/${orderCode}`,
        expiresAt: linkExpiresAt,
      });
    } catch (err) {
      this.logger.error(
        `checkout ${orderCode}: payment link failed`,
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

  /**
   * One of the user's orders. A pending order is first checked with the
   * provider, so the plan applies even if the webhook has not arrived.
   */
  async order(userId: string, orderCode: number): Promise<OrderView> {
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

  /** The PayOS webhook. Throws 400 when the signature does not match. */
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
   * Applies a confirmed payment once: marks the order paid and extends or
   * switches the user's plan ({@link planAfterPurchase}), in one transaction
   * with both rows locked. A payment after the link lapsed still counts.
   */
  async fulfill(
    orderCode: number,
    amountPaid: number,
    reference: string | null,
  ): Promise<FulfillOutcome> {
    const result = await this.orders.manager.transaction(async (m) => {
      const [order] = (await m.query(
        `SELECT id, user_id, tier, days, amount, status FROM payment_orders
         WHERE order_code = $1 FOR UPDATE`,
        [orderCode],
      )) as Array<{
        id: string;
        user_id: string | null;
        tier: PaidTier;
        days: number;
        amount: number;
        status: string;
      }>;
      if (!order) return { outcome: 'unknown' as const };
      if (order.status === 'paid') return { outcome: 'already_paid' as const };
      if (amountPaid < order.amount) {
        this.logger.error(
          `order ${orderCode}: paid ${amountPaid} of ${order.amount} VND; plan not applied`,
        );
        return { outcome: 'underpaid' as const };
      }

      const applied = order.user_id
        ? await this.applyPlan(m, order.user_id, order.tier, order.days)
        : null;
      await m.query(
        `UPDATE payment_orders SET status = 'paid', paid_at = now(), reference = $2,
           plan_expires_at = $3, updated_at = now()
         WHERE id = $1`,
        [order.id, reference?.slice(0, 64) ?? null, applied?.expiresAt ?? null],
      );
      return { outcome: 'paid' as const, order, applied };
    });

    if (result.outcome === 'paid') {
      this.logger.log(`order ${orderCode} paid (${result.order.tier})`);
      if (result.applied)
        void this.sendReceipt(result.order.tier, result.applied);
    }
    return result.outcome;
  }

  /** Moves every lapsed paid plan back to `free`. */
  async expireDue(): Promise<number> {
    try {
      const [, count] = (await this.users.query(
        `UPDATE users SET tier = 'free', tier_expires_at = NULL, updated_at = now()
         WHERE tier_expires_at <= now()`,
      )) as [unknown, number];
      if (count) this.logger.log(`plans expired: ${count}`);
      return count;
    } catch (err) {
      this.logger.error(
        'plan expiry sweep failed',
        err instanceof Error ? err.stack : String(err),
      );
      return 0;
    }
  }

  // ── internals ─────────────────────────────────────────────

  private async applyPlan(
    m: EntityManager,
    userId: string,
    tier: PaidTier,
    days: number,
  ): Promise<{ email: string; expiresAt: Date } | null> {
    const [user] = (await m.query(
      `SELECT email, tier, tier_expires_at FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    )) as Array<{ email: string; tier: Tier; tier_expires_at: Date | null }>;
    if (!user) return null;
    const next = planAfterPurchase(
      { tier: user.tier, expiresAt: user.tier_expires_at },
      { tier, days },
      this.cfg.prices,
      new Date(),
    );
    await m.query(
      `UPDATE users SET tier = $2, tier_expires_at = $3, updated_at = now() WHERE id = $1`,
      [userId, next.tier, next.expiresAt],
    );
    return { email: user.email, expiresAt: next.expiresAt };
  }

  private async reconcile(order: PaymentOrder): Promise<void> {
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
      // The webhook still applies the payment later.
      this.logger.warn(
        `order ${order.orderCode}: status check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async sendReceipt(
    tier: PaidTier,
    applied: { email: string; expiresAt: Date },
  ): Promise<void> {
    const until = applied.expiresAt.toISOString().slice(0, 10);
    await this.mail
      .send(
        linkEmail({
          to: applied.email,
          subject: `Your Chippi ${NAMES[tier]} plan is active`,
          intro: `Thank you for your payment. Your ${NAMES[tier]} plan runs until ${until} (UTC). It does not renew by itself.`,
          action: 'See your plan',
          url: `${this.portalUrl}/billing`,
          outro: 'Keep this email as your receipt.',
        }),
      )
      .catch((err: unknown) =>
        this.logger.warn(
          `receipt email failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }

  private async mustFindUser(userId: string): Promise<User> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User no longer exists.');
    if (await expirePlanIfDue(this.users, user)) {
      user.tier = Tier.Free;
      user.tierExpiresAt = null;
    }
    return user;
  }

  private view(o: PaymentOrder): OrderView {
    const lapsed = o.linkExpiresAt.getTime() <= Date.now();
    const status = o.status === 'pending' && lapsed ? 'expired' : o.status;
    return {
      order_code: o.orderCode,
      tier: o.tier,
      period: o.period,
      days: o.days,
      amount: o.amount,
      status,
      created_at: o.createdAt.toISOString(),
      paid_at: o.paidAt?.toISOString() ?? null,
      plan_expires_at: o.planExpiresAt?.toISOString() ?? null,
      checkout_url: status === 'pending' ? o.checkoutUrl : null,
    };
  }
}
