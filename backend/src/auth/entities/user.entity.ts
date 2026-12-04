import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Tier } from '../../common/tiers';

/**
 * Application user. Created on signup with the default `free` tier
 * (DAI-124 FR-A1, FR-A6). `password_hash` is never serialized to clients.
 */
@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Stored normalized to lowercase by AuthService so uniqueness is effectively
  // case-insensitive without depending on the `citext` extension.
  @Column({ type: 'varchar', length: 320, unique: true })
  email: string;

  /** Null for accounts created with Google until a password is set. */
  @Column({ name: 'password_hash', type: 'text', nullable: true })
  passwordHash: string | null;

  /** Set by the verification link, or at once for Google accounts. */
  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  /** Google account id (`sub` of the ID token) once linked. */
  @Column({ name: 'google_sub', type: 'varchar', length: 255, nullable: true })
  googleSub: string | null;

  @Column({ name: 'display_name', type: 'text', nullable: true })
  displayName: string | null;

  @Column({ type: 'varchar', length: 16, default: Tier.Free })
  tier: Tier;

  /**
   * When a paid plan ends (then the user is back on `free`). Null on a paid
   * tier = no end date. See migration Billing1719500000000.
   */
  @Column({ name: 'tier_expires_at', type: 'timestamptz', nullable: true })
  tierExpiresAt: Date | null;

  /**
   * Opt-in for keyboard conversation capture + memory learning (Android
   * Phase 0). Defaults to false; see migration UserMemoryOptIn1718700000000.
   */
  @Column({ name: 'memory_opt_in', type: 'boolean', default: false })
  memoryOptIn: boolean;

  /**
   * Consent to use this user's stored conversations for model training
   * (docs/model-training.md). Defaults to false; see migration
   * UserTrainingOptIn1719100000000.
   */
  @Column({ name: 'training_opt_in', type: 'boolean', default: false })
  trainingOptIn: boolean;

  /** When the current training opt-in started; null while opted out. */
  @Column({ name: 'training_opt_in_at', type: 'timestamptz', nullable: true })
  trainingOptInAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
