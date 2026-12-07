import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type WalletTopupOrderStatus =
  | 'pending'
  | 'paid'
  | 'cancelled'
  | 'expired';

/**
 * One arbitrary-VND PayOS wallet top-up. The row remains after account
 * deletion (`user_id` becomes NULL) as a minimal accounting record.
 */
@Entity('wallet_topup_orders')
export class WalletTopupOrder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** PayOS `orderCode`, allocated from `wallet_topup_order_code_seq`. */
  @Column({
    name: 'order_code',
    type: 'bigint',
    unique: true,
    transformer: { to: (v: number) => v, from: (v: string) => Number(v) },
  })
  orderCode: number;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  /** VND fixed when the checkout is created. */
  @Column({ name: 'amount_vnd', type: 'int' })
  amountVnd: number;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: WalletTopupOrderStatus;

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

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
