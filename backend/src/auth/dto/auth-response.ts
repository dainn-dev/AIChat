import { User } from '../entities/user.entity';
import { Tier } from '../../common/tiers';
import { UsageSummary } from '../../usage/dto/usage-summary';

/**
 * Client-safe projection of a {@link User}. Deliberately omits `passwordHash`
 * and any other sensitive column.
 */
export interface PublicUser {
  id: string;
  email: string;
  display_name: string | null;
  tier: Tier;
  /** When a paid plan ends; null on free or on a plan with no end date. */
  tier_expires_at: string | null;
  created_at: string;
  email_verified: boolean;
  /** False for Google-only accounts until a password is set. */
  has_password: boolean;
  google_linked: boolean;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    tier: user.tier,
    tier_expires_at: user.tierExpiresAt?.toISOString() ?? null,
    created_at: user.createdAt.toISOString(),
    email_verified: Boolean(user.emailVerifiedAt),
    has_password: Boolean(user.passwordHash),
    google_linked: Boolean(user.googleSub),
  };
}

/** Response for `/auth/signup` and `/auth/login`. */
export interface AuthTokensResponse {
  user: PublicUser;
  access_token: string;
  refresh_token: string;
}

/** Response for `/auth/refresh`. */
export interface RefreshResponse {
  access_token: string;
  refresh_token: string;
}

/** Usage block surfaced by `GET /me`. `*_limit` is `null` for unlimited (Pro). */
export interface UsageView {
  replies_used: number;
  replies_limit: number | null;
  screenshots_used: number;
  screenshots_limit: number | null;
}

/** User-controlled settings (Android Phase 0). */
export interface UserSettingsView {
  /** Store keyboard-captured conversations so the Memory engine learns from them. */
  memory_opt_in: boolean;
  /** Allow stored conversations to be used for model training (docs/model-training.md). */
  training_opt_in: boolean;
}

export function toSettingsView(user: User): UserSettingsView {
  return {
    memory_opt_in: user.memoryOptIn,
    training_opt_in: user.trainingOptIn,
  };
}

/** Response for `GET /me`. */
export interface MeResponse {
  user: PublicUser;
  tier: Tier;
  /** Legacy `*_used`/`*_limit` fields plus `metrics` for every metered action. */
  usage: UsageSummary;
  settings: UserSettingsView;
}

/**
 * Response for `PATCH /me/settings`. `deleted` is present whenever the
 * request set `memory_opt_in: false` (the keyboard-data purge always runs
 * then; counts may be 0) and absent for `memory_opt_in: true`.
 */
export interface SettingsResponse {
  settings: UserSettingsView;
  deleted?: {
    /** Keyboard-captured conversations erased (messages cascade). */
    conversations: number;
    /** Extracted memories erased because no other source remained. */
    memories: number;
  };
}
