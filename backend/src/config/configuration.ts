/**
 * Typed application configuration, loaded from validated environment variables.
 * Access via `ConfigService.get('<namespace>')`.
 */
export interface AppConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[];
  /** Number of trusted reverse-proxy hops used to resolve `request.ip`. */
  trustProxyHops: number;
}

export interface RateLimitConfig {
  /** HMAC secret used before rate-limit subjects are persisted. */
  keySecret: string;
}

export interface DatabaseConfig {
  url?: string;
  host: string;
  port: number;
  user: string;
  password: string;
  name: string;
  ssl: boolean;
}

export interface S3Config {
  region: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  forcePathStyle: boolean;
}

export interface ObservabilityConfig {
  sentryDsn?: string;
  sentryTracesSampleRate: number;
  posthogApiKey?: string;
  posthogHost: string;
}

/**
 * Per-tier usage limits. `null` for a dimension means "unlimited"; `0` turns
 * the action off for the tier. Daily counters reset at 00:00 UTC, monthly ones
 * on the 1st (see `METRIC_PERIOD`).
 *
 * `dailySpendCapMicroUsd` is the per-user, per-day LLM spend ceiling in
 * micro-USD (1e-6 USD). It bounds abuse on "unlimited" plans (DAI-124 §5.10)
 * even when counts are uncapped.
 */
export interface TierLimits {
  repliesPerDay: number | null;
  screenshotsPerDay: number | null;
  /** Extension chat tools: translate, rewrite, tone, reply suggestions. */
  assistPerDay: number | null;
  copilotPerDay: number | null;
  visionPerDay: number | null;
  sttSecondsPerMonth: number | null;
  ttsCharsPerMonth: number | null;
  dailySpendCapMicroUsd: number | null;
}

export interface UsageConfig {
  free: TierLimits;
  plus: TierLimits;
  pro: TierLimits;
  max: TierLimits;
}

/**
 * LLM provider configuration. Per epic Decision #1 the default is the
 * OpenAI-compatible provider: with `apiKey` set and no explicit `LLM_PROVIDER`,
 * `provider` resolves to `openai`; keyless (local/test) it stays the
 * deterministic `stub` so the pipeline is fully exercisable. `baseUrl`
 * (`LLM_BASE_URL`) repoints the OpenAI client at a proxy/gateway. Swapping
 * providers is a config + binding change only — see `src/ai/provider`.
 */
export interface LlmConfig {
  provider: string;
  replyModel?: string;
  analysisModel?: string;
  apiKey?: string;
  baseUrl?: string;
  requestTimeoutMs: number;
  maxRepairRetries: number;
  /**
   * Model per plan (`LLM_MODEL_FREE` …), sent instead of `replyModel` /
   * `analysisModel` when the caller knows the user's tier. Unset → default.
   */
  tierModels: Partial<Record<'free' | 'plus' | 'pro' | 'max', string>>;
  /** Model for image input (`LLM_VISION_MODEL`); unset → the plan's model. */
  visionModel?: string;
  /**
   * USD per million tokens, `[input, output]`, by model, to price calls for the
   * spend cap (`LLM_PRICES` JSON). `default` applies to unlisted models.
   */
  prices: Record<string, [number, number]>;
}

/**
 * Embedding service configuration (Phase 2 / DAI-146, MS-1). Reuses the
 * Decision-#1 OpenAI credentials (`LLM_API_KEY` / `LLM_BASE_URL`) so the
 * embeddings endpoint shares the provider key/base with chat completions — set
 * once, used by both. `provider` resolves to `openai` when a key is present,
 * else the keyless deterministic `stub` (local/test), mirroring `LlmConfig`.
 *
 * `model` + `dimensions` are the locked working default: OpenAI
 * `text-embedding-3-small` at N=1536 (cosine distance). `dimensions` is sent to
 * the OpenAI embeddings API so N is pinned regardless of the model's native
 * size, and is the value MS-2's `vector(N)` column must match. Overriding to
 * `text-embedding-3-large` (3072) is a config-only change; the re-embed/backfill
 * path (FR-E5) migrates existing rows.
 */
export interface EmbeddingConfig {
  provider: string;
  model: string;
  dimensions: number;
  apiKey?: string;
  baseUrl?: string;
  requestTimeoutMs: number;
}

/**
 * Memory Engine knobs (Phase 2 / DAI-121). Retrieval (MS-3 / DAI-148): `enabled`
 * toggles the no-op fallback; `retrievalTopK` and `cosineThreshold` bound
 * relevance; `contextCharBudget` caps injected memory text (≈4 chars/token).
 * Extraction (MS-4 / DAI-149): `extractionEnabled` gates the BullMQ worker (off
 * unless Redis is configured); `highConfidenceThreshold` routes facts at/above
 * it to `active`, the rest to `pending_review`. Cost control (MS-6 / DAI-151):
 * `extractionDailyBudget` caps new extraction runs per user per UTC day.
 */
export interface MemoryConfig {
  enabled: boolean;
  retrievalTopK: number;
  cosineThreshold: number;
  contextCharBudget: number;
  extractionEnabled: boolean;
  highConfidenceThreshold: number;
  extractionDailyBudget: number;
}

/** Redis connection for the BullMQ extraction queue (MS-4 / DAI-149). */
/**
 * Speech-to-text relay (`/v1/stt/stream`). The server holds the provider key;
 * clients only see the relay protocol. Provider: `soniox` (transcribes and
 * translates), `deepgram` (transcribes; the LLM translates) or `stub`
 * (keyless, deterministic; local/test).
 */
export interface SttConfig {
  provider: 'soniox' | 'deepgram' | 'stub';
  apiKey?: string;
  sonioxModel: string;
  deepgramModel: string;
  /** Provider price, for the spend cap (`STT_PRICE_PER_HOUR_USD`). */
  pricePerHourMicroUsd: number;
  /** Concurrent streams per user (a session streams tab and mic). */
  maxStreamsPerUser: number;
}

export interface RedisConfig {
  host: string;
  port: number;
}

export interface AuthConfig {
  /** Secret used to sign/verify short-lived access JWTs. */
  jwtAccessSecret: string;
  /** Access-token lifetime, expressed as a `jsonwebtoken` duration string. */
  accessTokenTtl: string;
  /** Opaque refresh-token lifetime, in days. */
  refreshTokenTtlDays: number;
  /** bcrypt cost factor for password hashing. */
  bcryptRounds: number;
  /** OAuth client ids whose Google ID tokens are accepted (`GOOGLE_CLIENT_IDS`). */
  googleClientIds: string[];
  /** Base URL of the web portal, for links in emails (`PORTAL_URL`). */
  portalUrl: string;
  /** Lifetime of an email verification link, in hours. */
  verifyEmailTtlHours: number;
  /** Lifetime of a password reset link, in minutes. */
  resetPasswordTtlMinutes: number;
}

/**
 * Outgoing email. `resend` sends through the Resend HTTP API; `log` (no key)
 * only logs that a message would be sent, never its link.
 */
export interface MailConfig {
  provider: 'resend' | 'log';
  apiKey?: string;
  /** Sender, e.g. `Chippi <no-reply@example.com>`. */
  from: string;
}

/** A plan length you can buy. Paid plans are prepaid; nothing renews by itself. */
export type BillingPeriod = 'month' | 'year';
export type PaidTier = 'plus' | 'pro' | 'max';

/**
 * Payments through PayOS (VietQR bank transfer). Without the three PayOS keys
 * checkout answers 503 `BILLING_UNAVAILABLE`; nothing else changes.
 */
export interface BillingConfig {
  payos: {
    clientId?: string;
    apiKey?: string;
    checksumKey?: string;
    baseUrl: string;
  };
  /** VND per period; `null` = not sold (`BILLING_PRICE_<TIER>_<PERIOD>=off`). */
  prices: Record<PaidTier, Record<BillingPeriod, number | null>>;
  /** How long a checkout link stays payable. */
  linkTtlMinutes: number;
}

/** A VND price: blank → `fallback`, `off`/`none` → null (not sold). */
const toPrice = (
  value: string | undefined,
  fallback: number,
): number | null => {
  if (value === undefined || value.trim() === '') return fallback;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'off' || trimmed === 'none') return null;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const prices = (tier: string, month: number, year: number) => ({
  month: toPrice(process.env[`BILLING_PRICE_${tier}_MONTH`], month),
  year: toPrice(process.env[`BILLING_PRICE_${tier}_YEAR`], year),
});

const toBool = (value: string | undefined, fallback = false): boolean => {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
};

/** Parse a non-negative integer env var, falling back when unset/blank. */
const toInt = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** Parse a float env var, falling back when unset/blank/non-numeric. */
const toFloat = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Parse an optional USD spend cap (e.g. "20" or "20.50") into micro-USD.
 * An unset/blank/`unlimited`/`0` value disables the cap (returns `null`).
 */
const toSpendCapMicroUsd = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === '' || trimmed === 'unlimited' || trimmed === 'none') {
    return null;
  }
  const usd = parseFloat(trimmed);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  return Math.round(usd * 1_000_000);
};

/** A count limit: blank → `fallback`, `unlimited`/`none` → null, else a non-negative integer. */
const toLimit = (
  value: string | undefined,
  fallback: number | null,
): number | null => {
  if (value === undefined || value.trim() === '') return fallback;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'unlimited' || trimmed === 'none') return null;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const LIMIT_ENV: Record<
  Exclude<keyof TierLimits, 'dailySpendCapMicroUsd'>,
  string
> = {
  repliesPerDay: 'REPLIES_PER_DAY',
  screenshotsPerDay: 'SCREENSHOTS_PER_DAY',
  assistPerDay: 'ASSIST_PER_DAY',
  copilotPerDay: 'COPILOT_PER_DAY',
  visionPerDay: 'VISION_PER_DAY',
  sttSecondsPerMonth: 'STT_SECONDS_PER_MONTH',
  ttsCharsPerMonth: 'TTS_CHARS_PER_MONTH',
};

/** One tier's limits: `USAGE_<TIER>_<LIMIT>` env vars over the plan defaults. */
function tierLimits(tier: string, defaults: TierLimits): TierLimits {
  const out = { ...defaults };
  for (const [key, name] of Object.entries(LIMIT_ENV) as [
    keyof typeof LIMIT_ENV,
    string,
  ][]) {
    out[key] = toLimit(process.env[`USAGE_${tier}_${name}`], defaults[key]);
  }
  const cap = process.env[`USAGE_${tier}_DAILY_SPEND_CAP_USD`];
  if (cap !== undefined) out.dailySpendCapMicroUsd = toSpendCapMicroUsd(cap);
  return out;
}

/** `LLM_PRICES` JSON: `{"model": [inUsdPerMTok, outUsdPerMTok], "default": [..]}`. */
function toPrices(value: string | undefined): Record<string, [number, number]> {
  if (!value?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    const out: Record<string, [number, number]> = {};
    if (parsed && typeof parsed === 'object') {
      for (const [model, pair] of Object.entries(parsed)) {
        if (
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((n) => Number.isFinite(n) && n >= 0)
        ) {
          out[model] = [pair[0] as number, pair[1] as number];
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** `STT_PROVIDER`, else the provider whose key is set, else the stub. */
function sttProvider(): SttConfig['provider'] {
  const explicit = process.env.STT_PROVIDER?.trim();
  if (explicit === 'soniox' || explicit === 'deepgram' || explicit === 'stub') {
    return explicit;
  }
  if (process.env.SONIOX_API_KEY?.trim()) return 'soniox';
  if (process.env.DEEPGRAM_API_KEY?.trim()) return 'deepgram';
  return 'stub';
}

export default () => ({
  app: {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: parseInt(process.env.PORT ?? '3000', 10),
    corsOrigins: (process.env.CORS_ORIGINS ?? '*')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    trustProxyHops: toInt(process.env.TRUST_PROXY_HOPS, 0),
  } satisfies AppConfig,
  rateLimit: {
    // A separate secret is preferable. Falling back to the JWT secret keeps
    // local/test bootable while still making stored subjects non-reversible.
    keySecret:
      process.env.RATE_LIMIT_KEY_SECRET?.trim() ||
      process.env.JWT_ACCESS_SECRET ||
      'dev-rate-limit-secret-change-me',
  } satisfies RateLimitConfig,
  database: {
    url: process.env.DATABASE_URL,
    host: process.env.DATABASE_HOST ?? 'localhost',
    port: parseInt(process.env.DATABASE_PORT ?? '5432', 10),
    user: process.env.DATABASE_USER ?? 'aichat',
    password: process.env.DATABASE_PASSWORD ?? 'aichat',
    name: process.env.DATABASE_NAME ?? 'aichat',
    ssl: toBool(process.env.DATABASE_SSL),
  } satisfies DatabaseConfig,
  s3: {
    region: process.env.S3_REGION ?? 'us-east-1',
    bucket: process.env.S3_BUCKET ?? 'aichat-screenshots',
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: toBool(process.env.S3_FORCE_PATH_STYLE),
  } satisfies S3Config,
  observability: {
    sentryDsn: process.env.SENTRY_DSN,
    sentryTracesSampleRate: parseFloat(
      process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1',
    ),
    posthogApiKey: process.env.POSTHOG_API_KEY,
    posthogHost: process.env.POSTHOG_HOST ?? 'https://us.i.posthog.com',
  } satisfies ObservabilityConfig,
  usage: {
    // Defaults follow the published plans; every number is overridable.
    free: tierLimits('FREE', {
      repliesPerDay: 20,
      screenshotsPerDay: 5,
      assistPerDay: 30,
      copilotPerDay: 0,
      visionPerDay: 0,
      sttSecondsPerMonth: 30 * 60,
      ttsCharsPerMonth: 0,
      // Bounds what counts do not: live subtitles are uncounted.
      dailySpendCapMicroUsd: 1_000_000,
    }),
    plus: tierLimits('PLUS', {
      repliesPerDay: 300,
      screenshotsPerDay: 50,
      assistPerDay: 500,
      // Hints fire after each remark of the other side during a meeting.
      copilotPerDay: 1000,
      visionPerDay: 20,
      sttSecondsPerMonth: 10 * 3600,
      ttsCharsPerMonth: 0,
      dailySpendCapMicroUsd: 5_000_000,
    }),
    pro: tierLimits('PRO', {
      repliesPerDay: null,
      screenshotsPerDay: null,
      assistPerDay: null,
      copilotPerDay: null,
      visionPerDay: 200,
      sttSecondsPerMonth: 40 * 3600,
      ttsCharsPerMonth: 300_000,
      // Default Pro abuse ceiling: $20/user/day. Set to "unlimited" to disable.
      dailySpendCapMicroUsd: 20_000_000,
    }),
    max: tierLimits('MAX', {
      repliesPerDay: null,
      screenshotsPerDay: null,
      assistPerDay: null,
      copilotPerDay: null,
      visionPerDay: 500,
      sttSecondsPerMonth: 100 * 3600,
      ttsCharsPerMonth: 1_000_000,
      dailySpendCapMicroUsd: 50_000_000,
    }),
  } satisfies UsageConfig,
  llm: {
    // Decision #1: default to the OpenAI-compatible provider when a key is
    // available, else the keyless deterministic stub (local/test). An explicit
    // LLM_PROVIDER always wins; `LLM_BASE_URL` repoints OpenAI at a proxy.
    provider:
      process.env.LLM_PROVIDER ?? (process.env.LLM_API_KEY ? 'openai' : 'stub'),
    replyModel: process.env.LLM_REPLY_MODEL,
    analysisModel: process.env.LLM_ANALYSIS_MODEL,
    apiKey: process.env.LLM_API_KEY,
    baseUrl: process.env.LLM_BASE_URL,
    requestTimeoutMs: parseInt(
      process.env.LLM_REQUEST_TIMEOUT_MS ?? '30000',
      10,
    ),
    maxRepairRetries: parseInt(process.env.LLM_MAX_REPAIR_RETRIES ?? '1', 10),
    tierModels: {
      free: process.env.LLM_MODEL_FREE?.trim() || undefined,
      plus: process.env.LLM_MODEL_PLUS?.trim() || undefined,
      pro: process.env.LLM_MODEL_PRO?.trim() || undefined,
      max: process.env.LLM_MODEL_MAX?.trim() || undefined,
    },
    visionModel: process.env.LLM_VISION_MODEL?.trim() || undefined,
    prices: toPrices(process.env.LLM_PRICES),
  } satisfies LlmConfig,
  embedding: {
    // Mirrors the LLM provider resolution: `openai` when a key is present
    // (shared LLM_API_KEY), else the keyless deterministic stub. An explicit
    // EMBEDDING_PROVIDER always wins.
    provider:
      process.env.EMBEDDING_PROVIDER ??
      (process.env.LLM_API_KEY ? 'openai' : 'stub'),
    // Locked working default (DAI-146): text-embedding-3-small @ N=1536, cosine.
    model: process.env.EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
    dimensions: toInt(process.env.EMBEDDING_DIMENSIONS, 1536),
    // Shares the Decision-#1 OpenAI credentials/base with the chat provider.
    apiKey: process.env.LLM_API_KEY,
    baseUrl: process.env.LLM_BASE_URL,
    // Defaults to the shared LLM timeout unless an embedding-specific one is set.
    requestTimeoutMs: toInt(
      process.env.EMBEDDING_REQUEST_TIMEOUT_MS,
      toInt(process.env.LLM_REQUEST_TIMEOUT_MS, 30000),
    ),
  } satisfies EmbeddingConfig,
  memory: {
    enabled: !['0', 'false', 'no', 'off'].includes(
      (process.env.MEMORY_RETRIEVAL_ENABLED ?? 'true').toLowerCase(),
    ),
    retrievalTopK: toInt(process.env.MEMORY_RETRIEVAL_TOP_K, 5),
    cosineThreshold: toFloat(process.env.MEMORY_COSINE_THRESHOLD, 0.75),
    contextCharBudget: toInt(process.env.MEMORY_CONTEXT_CHAR_BUDGET, 1200),
    // Off by default: the worker needs Redis, so enable it explicitly.
    extractionEnabled: ['1', 'true', 'yes', 'on'].includes(
      (process.env.MEMORY_EXTRACTION_ENABLED ?? 'false').toLowerCase(),
    ),
    highConfidenceThreshold: toFloat(
      process.env.MEMORY_HIGH_CONFIDENCE_THRESHOLD,
      0.7,
    ),
    extractionDailyBudget: toInt(
      process.env.MEMORY_EXTRACTION_DAILY_BUDGET,
      200,
    ),
  } satisfies MemoryConfig,
  stt: {
    provider: sttProvider(),
    apiKey:
      process.env.STT_API_KEY?.trim() ||
      process.env.SONIOX_API_KEY?.trim() ||
      process.env.DEEPGRAM_API_KEY?.trim() ||
      undefined,
    sonioxModel: process.env.STT_SONIOX_MODEL?.trim() || 'stt-rt-v4',
    deepgramModel: process.env.STT_DEEPGRAM_MODEL?.trim() || 'nova-3',
    pricePerHourMicroUsd: Math.round(
      (parseFloat(process.env.STT_PRICE_PER_HOUR_USD ?? '') || 0) * 1_000_000,
    ),
    maxStreamsPerUser: toInt(process.env.STT_MAX_STREAMS_PER_USER, 2),
  } satisfies SttConfig,
  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: toInt(process.env.REDIS_PORT, 6379),
  } satisfies RedisConfig,
  auth: {
    // A dev/test default keeps the service bootable without secrets, matching
    // the scaffold's local-first philosophy. MUST be overridden in production.
    // `||` (not `??`): `.env.example` ships `JWT_ACCESS_SECRET=` blank, and an
    // empty secret makes every token sign/verify throw.
    jwtAccessSecret:
      process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me',
    accessTokenTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshTokenTtlDays: parseInt(
      process.env.REFRESH_TOKEN_TTL_DAYS ?? '30',
      10,
    ),
    bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS ?? '10', 10),
    googleClientIds: (process.env.GOOGLE_CLIENT_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
    portalUrl: (process.env.PORTAL_URL || 'http://localhost:3001').replace(
      /\/+$/,
      '',
    ),
    verifyEmailTtlHours: toInt(process.env.VERIFY_EMAIL_TTL_HOURS, 48),
    resetPasswordTtlMinutes: toInt(process.env.RESET_PASSWORD_TTL_MINUTES, 60),
  } satisfies AuthConfig,
  mail: {
    provider: process.env.RESEND_API_KEY?.trim() ? 'resend' : 'log',
    apiKey: process.env.RESEND_API_KEY?.trim() || undefined,
    from: process.env.MAIL_FROM?.trim() || 'Chippi <no-reply@localhost>',
  } satisfies MailConfig,
  billing: {
    payos: {
      clientId: process.env.PAYOS_CLIENT_ID?.trim() || undefined,
      apiKey: process.env.PAYOS_API_KEY?.trim() || undefined,
      checksumKey: process.env.PAYOS_CHECKSUM_KEY?.trim() || undefined,
      baseUrl: (
        process.env.PAYOS_BASE_URL?.trim() || 'https://api-merchant.payos.vn'
      ).replace(/\/+$/, ''),
    },
    // Placeholder prices until the real ones are set: a year costs 10 months.
    prices: {
      plus: prices('PLUS', 99_000, 990_000),
      pro: prices('PRO', 249_000, 2_490_000),
      max: prices('MAX', 399_000, 3_990_000),
    },
    linkTtlMinutes: toInt(process.env.BILLING_LINK_TTL_MINUTES, 15),
  } satisfies BillingConfig,
});
