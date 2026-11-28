# AIChat Backend API

The central backend API for the AIChat product. It serves the Main App, the
Keyboard Extension and the Share Menu Extension (architecture spec DAI-118).
Production runs on a Raspberry Pi behind a Cloudflare tunnel
(`https://chat-api.dainn.online`, see [`deploy/pi/README.md`](./deploy/pi/README.md)).

Implemented: auth (JWT + refresh sessions), the unified AI pipeline (reply,
rewrite, analyze, translate, correct, write, summarize), usage quotas and the
Pro spend cap, screenshots (on-device OCR, server stores the messages), share,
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
{ "error": { "code": "QUOTA_EXCEEDED", "message": "…", "details": {} } }
```

Common codes: `UNAUTHORIZED` (401), validation (400), `SPEND_CAP_EXCEEDED`
(402), `QUOTA_EXCEEDED` (429), provider failure (502).

## Configuration

All configuration comes from environment variables, validated at boot
(`src/config/env.validation.ts`). The full set with defaults lives in
[`.env.example`](./.env.example). Optional integrations (S3, Sentry, PostHog,
LLM key, Redis) may be left blank; the service boots in degraded/stub mode.

## AI cost control

- Every AI route requires a bearer token and is metered by
  `UsageService.runWithQuota`: Free has daily counts, Pro is bounded by a daily
  USD spend cap (`USAGE_PRO_DAILY_SPEND_CAP_USD`, default 20).
- Every provider call writes one `ai_requests` row (metadata only: type,
  source, model, tokens, latency, status, estimated `cost_micro_usd`) and adds
  its cost to `spend_counters`. Costs are estimated from `LLM_PRICE_*` /
  `LLM_MODEL_PRICES`; keep them in line with the provider's prices.
- `npm run spend:report -- --days 7` prints spend per day and surface and the
  top users by spend (`spend:report:prod` from a built image).

Not yet counted: embeddings and memory extraction calls (bounded separately by
`MEMORY_EXTRACTION_DAILY_BUDGET`).

## Credits, legal pages, account deletion

- Prepaid AI credits ("gói lượt") by VietQR bank transfer through payOS, spent once the free daily quota is
  used: [`docs/credits-api.md`](./docs/credits-api.md). Without `PAYOS_*` keys a stub provider is used locally and
  buying is disabled in production.
- `GET /legal/privacy` and `GET /legal/delete-account` (linked from the Google Play listing), `POST
  /me/delete-account`, `POST /v1/ai/reports`: [`docs/memory-privacy.md`](./docs/memory-privacy.md) §1.4.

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
| `npm run spend:report`        | AI spend per day / surface, top spenders              |
| `npm run credits:grant`       | Grant prepaid credits to a user (`--email --credits`) |
| `npm run purge:legacy-optout` | One-off opt-out erasure backfill (`docs/memory-privacy.md` §1.1) |
| `npm run training:export`     | Fine-tuning dataset export (`docs/model-training.md`) |
| `npm run training:finetune`   | Start/check an OpenAI fine-tuning job                 |

## CI

`.github/workflows/ci.yml` spins up a `pgvector/pgvector:pg16` service, then
lints, typechecks, builds, runs unit tests, applies migrations, asserts the
`vector` extension and the HNSW index plan, and runs the e2e suite.
