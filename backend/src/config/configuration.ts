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
  /** PEM CA bundle (or path to one) used to verify the server certificate. */
  sslCa?: string;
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

/** @deprecated Historical prepaid-plan records only; plans are no longer sold. */
export type BillingPeriod = 'month' | 'year';
/** @deprecated Historical prepaid-plan records only; plans are no longer sold. */
export type PaidTier = 'plus' | 'pro' | 'max';

/**
 * Pay-as-you-go wallet: top-up boundaries and whether charging is on. Prices
 * are the versioned price book in `src/wallet/price-book.ts`.
 */
export interface WalletConfig {
  /** False in local/test by default; production charges unless explicitly disabled. */
  chargingEnabled: boolean;
  minTopupVnd: number;
  maxTopupVnd: number;
  topupStepVnd: number;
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
   * Legacy per-tier model overrides (`LLM_MODEL_FREE` …). These may affect
   * model selection but never wallet prices or feature access. Unset → default.
   */
  tierModels: Partial<Record<'free' | 'plus' | 'pro' | 'max', string>>;
  /** Model for image input (`LLM_VISION_MODEL`); unset → the selected text model. */
  visionModel?: string;
  /** Legacy env fallback for deployments not yet seeded into provider_prices. */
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
type SttCredentials =
  | { provider: 'stub'; apiKey?: never }
  | { provider: 'soniox' | 'deepgram'; apiKey: string };

export type SttConfig = SttCredentials & {
  sonioxModel: string;
  deepgramModel: string;
  /** Concurrent streams per user (a session streams tab and mic). */
  maxStreamsPerUser: number;
};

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

/** Payments through PayOS (VietQR bank transfer). */
export interface BillingConfig {
  payos: {
    clientId?: string;
    apiKey?: string;
    checksumKey?: string;
    baseUrl: string;
  };
  /** How long a wallet top-up checkout link stays payable. */
  linkTtlMinutes: number;
}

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

/** Resolve the provider and its credential together; never borrow another key. */
function sttCredentials(): SttCredentials {
  if (process.env.STT_API_KEY?.trim()) {
    throw new Error(
      'STT_API_KEY is no longer supported. Move it to SONIOX_API_KEY or DEEPGRAM_API_KEY, as appropriate, and unset STT_API_KEY.',
    );
  }
  const soniox = process.env.SONIOX_API_KEY?.trim();
  const deepgram = process.env.DEEPGRAM_API_KEY?.trim();
  const provider =
    process.env.STT_PROVIDER?.trim() ||
    (soniox ? 'soniox' : deepgram ? 'deepgram' : 'stub');

  switch (provider) {
    case 'stub':
      return { provider };
    case 'soniox':
      if (!soniox)
        throw new Error('STT_PROVIDER=soniox requires SONIOX_API_KEY.');
      return { provider, apiKey: soniox };
    case 'deepgram':
      if (!deepgram)
        throw new Error('STT_PROVIDER=deepgram requires DEEPGRAM_API_KEY.');
      return { provider, apiKey: deepgram };
    default:
      throw new Error('STT_PROVIDER must be soniox, deepgram, or stub.');
  }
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
    sslCa: process.env.DATABASE_SSL_CA || undefined,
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
  wallet: {
    chargingEnabled: toBool(
      process.env.WALLET_CHARGING_ENABLED,
      process.env.NODE_ENV === 'production',
    ),
    minTopupVnd: toInt(process.env.WALLET_MIN_TOPUP_VND, 10_000),
    maxTopupVnd: toInt(process.env.WALLET_MAX_TOPUP_VND, 10_000_000),
    topupStepVnd: toInt(process.env.WALLET_TOPUP_STEP_VND, 1_000),
  } satisfies WalletConfig,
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
    ...sttCredentials(),
    sonioxModel: process.env.STT_SONIOX_MODEL?.trim() || 'stt-rt-v4',
    deepgramModel: process.env.STT_DEEPGRAM_MODEL?.trim() || 'nova-3',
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
    linkTtlMinutes: toInt(process.env.BILLING_LINK_TTL_MINUTES, 15),
  } satisfies BillingConfig,
});
