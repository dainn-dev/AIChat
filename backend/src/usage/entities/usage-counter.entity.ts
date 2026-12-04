import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { UsageMetric } from '../usage.constants';

/**
 * One historical usage counter per (user, metric, period key). Wallet balance,
 * not this count, controls access. The unique constraint makes concurrent
 * `INSERT ... ON CONFLICT DO UPDATE` increments race-free.
 *
 * Daily metrics use the UTC day; monthly metrics use the month's first day.
 *
 * `user_id` intentionally carries no FK to `users`: the users table lands in a
 * sibling workstream (WS-2) and migration ordering is not guaranteed. It is a
 * plain indexed uuid; referential integrity can be added once schemas merge.
 */
@Entity('usage_counters')
@Unique('usage_counters_unique', ['userId', 'metric', 'usageDate'])
@Index('idx_usage_counters_user_date', ['userId', 'usageDate'])
export class UsageCounter {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid', { name: 'user_id' })
  userId: string;

  @Column('text')
  metric: UsageMetric;

  @Column('date', { name: 'usage_date' })
  usageDate: string;

  @Column('integer', { default: 0 })
  count: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
