import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  JoinColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from './user.entity';

export type SessionClient = 'web' | 'extension' | 'mobile';

/**
 * Session store (DAI-124 §2 `auth_sessions`). Each row binds access tokens
 * and holds the current refresh token. We persist only a SHA-256 hash of the opaque token —
 * never the token itself — so a DB leak does not expose live credentials.
 *
 * Rotation replaces the hash in place (FR-A3). Logout sets `revoked_at`
 * and invalidates both access and refresh credentials (FR-A4).
 */
@Entity('auth_sessions')
export class AuthSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Index({ unique: true })
  @Column({ name: 'refresh_token_hash', type: 'text' })
  refreshTokenHash: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  /** Which client holds the session; null for sessions from before phase 3. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  client: SessionClient | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
