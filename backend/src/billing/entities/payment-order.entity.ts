import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { BillingPeriod, PaidTier } from '../../config/configuration';

export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'expired';

/**
 * One checkout: a plan and period at a fixed price, paid through a PayOS link.
 * Kept when the account is deleted (`user_id` becomes NULL) as a record of
 * the payment; it holds no name, email or bank details of the payer.
 */
@Entity('payment_orders')
export class PaymentOrder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The PayOS `orderCode`, from `payment_order_code_seq`. */
  @Column({
    name: 'order_code',
    type: 'bigint',
    unique: true,
    transformer: { to: (v: number) => v, from: (v: string) => Number(v) },
  })
  orderCode: number;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'varchar', length: 16 })
  tier: PaidTier;

  @Column({ type: 'varchar', length: 8 })
  period: BillingPeriod;

  @Column({ type: 'int' })
  days: number;

  /** VND. */
  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: OrderStatus;

  @Column({
    name: 'payment_link_id',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  paymentLinkId: string | null;

  @Column({ name: 'checkout_url', type: 'text', nullable: true })
  checkoutUrl: string | null;

  @Column({ name: 'link_expires_at', type: 'timestamptz' })
  linkExpiresAt: Date;

  /** Bank transaction reference from PayOS. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  reference: string | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  /** The plan's end date this payment produced. */
  @Column({ name: 'plan_expires_at', type: 'timestamptz', nullable: true })
  planExpiresAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
