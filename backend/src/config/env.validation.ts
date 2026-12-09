import 'reflect-metadata';
import { plainToInstance, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

/**
 * Schema for the subset of environment variables that must be present and
 * well-formed for the app to boot. Optional integrations (S3 credentials,
 * Sentry DSN, PostHog key) are intentionally not required here so the service
 * can boot in local/dev without external accounts.
 */
class EnvironmentVariables {
  @IsEnum(NodeEnv)
  @IsOptional()
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(65535)
  @IsOptional()
  PORT = 3000;

  @IsString()
  @IsOptional()
  CORS_ORIGINS?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  @IsOptional()
  TRUST_PROXY_HOPS?: number;

  @IsString()
  @IsOptional()
  RATE_LIMIT_KEY_SECRET?: string;

  @IsString()
  @IsOptional()
  PORTAL_URL?: string;

  @IsString()
  @IsOptional()
  DATABASE_URL?: string;

  @IsString()
  @IsOptional()
  DATABASE_HOST?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(65535)
  @IsOptional()
  DATABASE_PORT?: number;

  @IsString()
  @IsOptional()
  DATABASE_USER?: string;

  @IsString()
  @IsOptional()
  DATABASE_PASSWORD?: string;

  @IsString()
  @IsOptional()
  DATABASE_NAME?: string;

  @IsString()
  @IsOptional()
  DATABASE_SSL?: string;

  @IsString()
  @IsOptional()
  DATABASE_SSL_CA?: string;

  @IsString()
  @IsOptional()
  DATABASE_SSL_REJECT_UNAUTHORIZED_OVERRIDE?: string;

  // ── Auth ────────────────────────────────────────────────────────────
  // Optional in dev/test (a default secret is used so the app still boots);
  // set a strong, unique JWT_ACCESS_SECRET in production.
  @IsString()
  @IsOptional()
  JWT_ACCESS_SECRET?: string;

  @IsString()
  @IsOptional()
  JWT_ACCESS_TTL?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  REFRESH_TOKEN_TTL_DAYS?: number;

  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(15)
  @IsOptional()
  BCRYPT_ROUNDS?: number;

  // ── Wallet billing ───────────────────────────────────────────────────
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  WALLET_MIN_TOPUP_VND?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  WALLET_MAX_TOPUP_VND?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  WALLET_TOPUP_STEP_VND?: number;
}

export function validateEnv(config: Record<string, unknown>) {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, {
    skipMissingProperties: false,
  });
  const messages = errors.map(
    (e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
  );

  const minTopup = Number(config.WALLET_MIN_TOPUP_VND ?? 10_000);
  const maxTopup = Number(config.WALLET_MAX_TOPUP_VND ?? 10_000_000);
  const topupStep = Number(config.WALLET_TOPUP_STEP_VND ?? 1_000);
  if (
    Number.isFinite(minTopup) &&
    Number.isFinite(maxTopup) &&
    maxTopup < minTopup
  ) {
    messages.push(
      'WALLET_MAX_TOPUP_VND: must be greater than or equal to WALLET_MIN_TOPUP_VND',
    );
  }
  if (
    Number.isFinite(minTopup) &&
    Number.isFinite(topupStep) &&
    minTopup % topupStep !== 0
  ) {
    messages.push(
      'WALLET_MIN_TOPUP_VND: must be an exact multiple of WALLET_TOPUP_STEP_VND',
    );
  }

  if (
    Number.isFinite(maxTopup) &&
    Number.isFinite(topupStep) &&
    maxTopup % topupStep !== 0
  ) {
    messages.push(
      'WALLET_MAX_TOPUP_VND: must be an exact multiple of WALLET_TOPUP_STEP_VND',
    );
  }

  // Production must never silently inherit local-development security values.
  if (validated.NODE_ENV === NodeEnv.Production) {
    const jwtSecret = String(config.JWT_ACCESS_SECRET ?? '').trim();
    const rateLimitSecret = String(config.RATE_LIMIT_KEY_SECRET ?? '').trim();
    const cors = String(config.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    const portalUrl = String(config.PORTAL_URL ?? '').trim();

    if (jwtSecret.length < 32 || jwtSecret.includes('change-me')) {
      messages.push(
        'JWT_ACCESS_SECRET: must be a unique 32+ character production secret',
      );
    }
    if (rateLimitSecret.length < 32 || rateLimitSecret.includes('change-me')) {
      messages.push(
        'RATE_LIMIT_KEY_SECRET: must be a unique 32+ character production secret',
      );
    } else if (rateLimitSecret === jwtSecret) {
      messages.push(
        'RATE_LIMIT_KEY_SECRET: must differ from JWT_ACCESS_SECRET',
      );
    }
    if (!cors.length || cors.includes('*')) {
      messages.push('CORS_ORIGINS: must list explicit origins in production');
    }
    if (!portalUrl.startsWith('https://')) {
      messages.push('PORTAL_URL: must use https in production');
    }
  }

  if (
    ['1', 'true', 'yes', 'on'].includes(
      String(
        config.DATABASE_SSL_REJECT_UNAUTHORIZED_OVERRIDE ?? '',
      ).toLowerCase(),
    )
  ) {
    messages.push(
      'DATABASE_SSL_REJECT_UNAUTHORIZED_OVERRIDE: is unsupported (Postgres TLS always verifies the certificate)',
    );
  }

  if (messages.length > 0) {
    throw new Error(
      `Invalid environment configuration:\n${messages
        .map((message) => `  - ${message}`)
        .join('\n')}`,
    );
  }
  return validated;
}
