import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PaymentsConfig } from '../config/configuration';
import { CreditsService } from '../usage/credits.service';
import { CreditPack } from './credit-packs';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from './payment-provider.interface';

export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'expired';

export interface OrderView {
  id: string;
  order_code: number;
  pack_id: string;
  credits: number;
  amount_vnd: number;
  status: OrderStatus;
  checkout_url: string | null;
  qr_code: string | null;
  expires_at: string;
  paid_at: string | null;
}

interface OrderRow {
  id: string;
  user_id: string | null;
  order_code: string;
  pack_id: string;
  credits: number;
  amount_vnd: number;
  status: OrderStatus;
  checkout_url: string | null;
  qr_code: string | null;
  expires_at: Date;
  paid_at: Date | null;
}

/** Bank transfer notes are short and ASCII-only; payOS allows 25 chars. */
const DESCRIPTION_MAX = 25;

/**
 * Prepaid credit orders over payOS VietQR (docs/credits-api.md).
 *
 * Money in is confirmed two ways, both idempotent: the signed payOS webhook,
 * and an authenticated status lookup when the app polls an order. Either one
 * runs {@link markPaid}, which locks the order row, grants the pack's credits
 * once (a partial unique index allows one `purchase` ledger row per order) and
 * only if the amount paid covers the order.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly cfg: PaymentsConfig;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly credits: CreditsService,
    config: ConfigService,
  ) {
    this.cfg = config.getOrThrow<PaymentsConfig>('payments');
  }

  packs(): CreditPack[] {
    return this.cfg.packs;
  }

  async overview(userId: string) {
    return {
      balance: await this.credits.balance(userId),
      packs: this.cfg.packs.map((p) => ({
        id: p.id,
        credits: p.credits,
        price_vnd: p.priceVnd,
      })),
      payments_available: this.provider.name !== 'disabled',
    };
  }

  async createOrder(userId: string, packId: string): Promise<OrderView> {
    const pack = this.cfg.packs.find((p) => p.id === packId);
    if (!pack) {
      throw new BadRequestException({
        code: 'UNKNOWN_PACK',
        message: 'Unknown credit pack.',
      });
    }
    const expiresAt = new Date(Date.now() + this.cfg.orderTtlMinutes * 60_000);
    const [row]: OrderRow[] = await this.dataSource.query(
      `INSERT INTO payment_orders
         (user_id, provider, pack_id, credits, amount_vnd, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        userId,
        this.provider.name,
        pack.id,
        pack.credits,
        pack.priceVnd,
        expiresAt,
      ],
    );
    const orderCode = Number(row.order_code);
    try {
      const link = await this.provider.createPaymentLink({
        orderCode,
        amountVnd: pack.priceVnd,
        description: `AIChat ${orderCode}`.slice(0, DESCRIPTION_MAX),
        returnUrl: this.cfg.returnUrl,
        cancelUrl: this.cfg.cancelUrl,
        expiresAt,
      });
      // No RETURNING: TypeORM returns [rows, count] for UPDATE, not rows.
      await this.dataSource.query(
        `UPDATE payment_orders
            SET checkout_url = $2, qr_code = $3, provider_ref = $4
          WHERE id = $1`,
        [row.id, link.checkoutUrl, link.qrCode, link.providerRef],
      );
      return this.view({
        ...row,
        checkout_url: link.checkoutUrl,
        qr_code: link.qrCode,
      });
    } catch (err) {
      // No checkout exists, so nobody can pay this order.
      await this.dataSource.query(
        `UPDATE payment_orders SET status = 'cancelled' WHERE id = $1`,
        [row.id],
      );
      throw err;
    }
  }

  /** Owner-scoped. A pending order is checked with the provider first. */
  async getOrder(userId: string, orderId: string): Promise<OrderView> {
    let row = await this.findOwned(userId, orderId);
    if (row.status === 'pending') {
      await this.syncWithProvider(row);
      row = await this.findOwned(userId, orderId);
    }
    return this.view(row);
  }

  /** payOS webhook. Always resolves: unknown or unsigned calls are ignored. */
  async handleWebhook(body: unknown): Promise<void> {
    const payment = this.provider.verifyWebhook(body);
    if (!payment) return;
    const granted = await this.markPaid(
      payment.orderCode,
      payment.amountVnd,
      payment.providerRef,
    );
    this.logger.log(
      `payOS webhook order=${payment.orderCode} granted=${granted}`,
    );
  }

  /**
   * Marks the order paid and grants its credits, once. Returns false when the
   * order is unknown (e.g. payOS's webhook test call), already paid, or the
   * amount does not cover it.
   */
  async markPaid(
    orderCode: number,
    amountPaidVnd: number,
    providerRef: string | null,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const [order]: OrderRow[] = await manager.query(
        `SELECT * FROM payment_orders WHERE order_code = $1 FOR UPDATE`,
        [orderCode],
      );
      if (!order || order.status === 'paid') return false;
      if (amountPaidVnd < order.amount_vnd) {
        this.logger.warn(
          `Order ${orderCode}: paid ${amountPaidVnd} < ${order.amount_vnd} VND; not granted`,
        );
        return false;
      }
      await manager.query(
        `UPDATE payment_orders
            SET status = 'paid', paid_at = now(),
                provider_ref = COALESCE($2, provider_ref)
          WHERE id = $1`,
        [order.id, providerRef],
      );
      // The account was deleted after paying: the record stays, no credits.
      if (order.user_id) {
        await this.credits.grant(
          manager,
          order.user_id,
          order.credits,
          'purchase',
          {
            orderId: order.id,
          },
        );
      }
      return true;
    });
  }

  private async syncWithProvider(row: OrderRow): Promise<void> {
    try {
      const { status, amountPaidVnd } = await this.provider.getStatus(
        Number(row.order_code),
      );
      if (status === 'paid') {
        await this.markPaid(Number(row.order_code), amountPaidVnd, null);
        return;
      }
      if (status === 'cancelled' || status === 'expired') {
        await this.setStatus(row.id, status);
        return;
      }
    } catch (err) {
      // The provider is unreachable: report the stored status, retry next poll.
      this.logger.warn(
        `Order ${row.order_code} status check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      await this.setStatus(row.id, 'expired');
    }
  }

  private async setStatus(id: string, status: OrderStatus): Promise<void> {
    await this.dataSource.query(
      `UPDATE payment_orders SET status = $2 WHERE id = $1 AND status = 'pending'`,
      [id, status],
    );
  }

  private async findOwned(userId: string, orderId: string): Promise<OrderRow> {
    const rows: OrderRow[] = await this.dataSource.query(
      `SELECT * FROM payment_orders WHERE id = $1 AND user_id = $2`,
      [orderId, userId],
    );
    if (!rows.length) {
      throw new NotFoundException({
        code: 'ORDER_NOT_FOUND',
        message: 'Order not found.',
      });
    }
    return rows[0];
  }

  private view(row: OrderRow): OrderView {
    return {
      id: row.id,
      order_code: Number(row.order_code),
      pack_id: row.pack_id,
      credits: row.credits,
      amount_vnd: row.amount_vnd,
      status: row.status,
      checkout_url: row.checkout_url,
      qr_code: row.qr_code,
      expires_at: new Date(row.expires_at).toISOString(),
      paid_at: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    };
  }
}
