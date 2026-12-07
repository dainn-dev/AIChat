import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type UsageEventStatus = 'held' | 'settled' | 'released' | 'expired';

/** One shadow audit row per customer-visible metered request. */
@Entity({ name: 'usage_events' })
export class UsageEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'settled_at', type: 'timestamptz', nullable: true })
  settledAt!: Date | null;

  @Column({ type: 'text' })
  sku!: string;

  @Column({ type: 'text', nullable: true })
  metric!: string | null;

  @Column({ type: 'integer', default: 1 })
  units!: number;

  @Column({ type: 'text' })
  surface!: string;

  @Column({ type: 'text' })
  status!: UsageEventStatus;

  @Column({ name: 'held_vnd', type: 'integer', default: 0 })
  heldVnd!: number;

  @Column({ name: 'hold_expires_at', type: 'timestamptz', nullable: true })
  holdExpiresAt!: Date | null;

  @Column({ name: 'charged_vnd', type: 'integer', default: 0 })
  chargedVnd!: number;

  @Column({ name: 'shadow_charge_vnd', type: 'integer', default: 0 })
  shadowChargeVnd!: number;

  @Column({ name: 'price_version', type: 'text' })
  priceVersion!: string;

  @Column({ name: 'usd_vnd_rate', type: 'numeric' })
  usdVndRate!: string;

  @Column({ name: 'input_tokens', type: 'bigint', default: 0 })
  inputTokens!: string;

  @Column({ name: 'input_tokens_measured', type: 'boolean', default: false })
  inputTokensMeasured!: boolean;

  @Column({ name: 'output_tokens', type: 'bigint', default: 0 })
  outputTokens!: string;

  @Column({ name: 'provider_calls', type: 'integer', default: 0 })
  providerCalls!: number;

  @Column({ name: 'audio_ms', type: 'bigint', default: 0 })
  audioMs!: string;

  @Column({ type: 'integer', default: 0 })
  images!: number;

  @Column({ name: 'chars_in', type: 'bigint', default: 0 })
  charsIn!: string;

  @Column({ name: 'provider_cost_micro_usd', type: 'bigint', default: 0 })
  providerCostMicroUsd!: string;

  @Column({ type: 'text', nullable: true })
  model!: string | null;

  @Column({ type: 'text', nullable: true })
  provider!: string | null;

  @Column({ name: 'error_code', type: 'text', nullable: true })
  errorCode!: string | null;

  @Column({ name: 'session_id', type: 'text', nullable: true })
  sessionId!: string | null;
}
