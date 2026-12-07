# AIChat Backend API

The central backend API for the AIChat product. It serves the Main App, the
Keyboard Extension and the Share Menu Extension (architecture spec DAI-118).
Production runs on a Raspberry Pi behind a Cloudflare tunnel
(`https://chat-api.dainn.online`, see [`deploy/pi/README.md`](./deploy/pi/README.md)).

Implemented: auth (JWT + refresh sessions), the unified AI pipeline (reply,
rewrite, analyze, translate, correct, write, summarize), prepaid VND wallet and usage-based billing, screenshots (on-device OCR, server stores the messages), share,
keyboard, keyboard conversation capture and erasure, and the memory engine
(pgvector retrieval + BullMQ extraction). See [`../CLAUDE.md`](../CLAUDE.md) for
the architecture and [`docs/`](./docs) for the client contracts.

## Stack

- **NestJS 10** (TypeScript) on Node 22
- **PostgreSQL 16 + pgvector** via TypeORM (migrations, no `synchronize`)
- **Redis + BullMQ** for memory extraction (optional)
- **OpenAI-compatible LLM + embeddings**, with keyless deterministic stubs for
  local dev and tests
- **Observability**: Sentry (errors) + PostHog (product analytics)
- **Jest** unit + e2e tests, ESLint + Prettier, GitHub Actions CI

## Getting started

```bash
cp .env.example .env        # adjust as needed
npm install

docker compose up -d db     # Postgres 16 + pgvector (add `redis` for memory extraction)
npm run migration:run
npm run start:dev           # http://localhost:3000
```

Without `LLM_API_KEY` the app uses the stub LLM and embedding providers, so it
runs and tests pass with no external account.

### Error envelope

Every failure responds with the common envelope:

```json
{ "error": { "code": "INSUFFICIENT_BALANCE", "message": "…", "details": {} } }
```

Common codes: `UNAUTHORIZED` (401), validation (400), `INSUFFICIENT_BALANCE`
(402), `RATE_LIMITED` (429), provider failure (502).

## Configuration

All configuration comes from environment variables, validated at boot
(`src/config/env.validation.ts`). The full set with defaults lives in
[`.env.example`](./.env.example). Optional integrations (S3, Sentry, PostHog,
LLM key, Redis) may be left blank; the service boots in degraded/stub mode.

## Wallet and accounts

- `UsageService.meter` reserves a wallet hold before provider work, charges measured usage on success, and releases the hold on failure. See [Billing API](./docs/billing-api.md).
- The [portal](../web/README.md) handles sign-in, extension connection, and PayOS wallet top-ups.
- `npm run billing:daily-report` reports customer charges and provider cost separately.
- `GET /legal/privacy`, `GET /legal/delete-account`, `POST /me/delete-account`, and `POST /v1/ai/reports` remain available for Android.

## Database & migrations

Schema changes go through TypeORM migrations in `src/database/migrations/`
only (`synchronize` is off).

```bash
npm run migration:run       # apply pending migrations
npm run migration:revert    # roll back the latest
npm run migration:generate -- src/database/migrations/<Name>
```

## Scripts

| Script                        | Description                                           |
| ----------------------------- | ----------------------------------------------------- |
| `npm run start:dev`           | Watch-mode dev server                                 |
| `npm run build`               | Compile to `dist/`                                    |
| `npm run lint`                | ESLint (zero warnings allowed)                        |
| `npm run typecheck`           | `tsc --noEmit`                                        |
| `npm test`                    | Unit tests                                            |
| `npm run test:e2e`            | End-to-end tests (most need a migrated database)      |
| `npm run migration:run`       | Apply DB migrations                                   |
| `npm run billing:daily-report` | Report wallet charges and provider costs             |
| `npm run purge:legacy-optout` | One-off opt-out erasure backfill (`docs/memory-privacy.md` §1.1) |
| `npm run training:export`     | Fine-tuning dataset export (`docs/model-training.md`) |
| `npm run training:finetune`   | Start/check an OpenAI fine-tuning job                 |

## CI

`.github/workflows/ci.yml` spins up a `pgvector/pgvector:pg16` service, then
lints, typechecks, builds, runs unit tests, applies migrations, asserts the
`vector` extension and the HNSW index plan, and runs the e2e suite.
