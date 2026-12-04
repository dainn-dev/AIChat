# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

Monorepo: `backend/` (NestJS 10 / TypeScript / Node 22), `web/` (the Next.js 16 user portal, see below), `extension/` (Chippi Assistant browser extension) and `mobile/`. Backend commands below run from `backend/`. CI (`.github/workflows/ci.yml`) also runs with `working-directory: ./backend`.

The backend is the single API hub for three client surfaces: the Main App, the Keyboard Extension, and the Share Menu Extension. Ticket IDs in comments (`DAI-xxx`, `WS-n`, `MS-n`, `AC-xx`) refer to Jira epics, workstreams, and acceptance criteria. Keep using them when you add related code.

Note: `backend/README.md` still says the repo is "WS-1 scaffold only". It is out of date. Auth, the AI pipeline, usage/quota, screenshots, share, keyboard, and the memory engine are all implemented.

## Commands (from `backend/`)

```bash
cp .env.example .env && npm install
docker compose up -d db          # Postgres 16 + pgvector (add `redis` for memory extraction)
npm run migration:run            # required before e2e / start
npm run start:dev                # http://localhost:3000

npm run lint                     # ESLint, --max-warnings 0 (warnings fail CI)
npm run typecheck                # tsc --noEmit
npm run build
npm test                         # unit tests: src/**/*.spec.ts
npm test -- usage.service        # run a single unit test file by name pattern
npm test -- -t "test name"       # run a single test by name
npm run test:e2e                 # test/*.e2e-spec.ts
npm run test:e2e -- share        # run a single e2e file
USAGE_DB_TEST=1 npm test -- usage.service.integration   # DB-gated concurrency test (skipped otherwise)

npm run migration:generate -- src/database/migrations/<Name>
npm run migration:revert

npm run purge:legacy-optout      # ONE-OFF deploy step (opt-out erasure release); `:prod` variant runs dist/
npm run training:export -- --out training.jsonl   # fine-tuning dataset of training_opt_in users (docs/model-training.md)
npm run training:finetune -- --file training.jsonl # upload + start an OpenAI fine-tuning job (`--status <job>` to check)
```

**Deploy step (opt-out erasure release):** run `npm run purge:legacy-optout` (or `npm run purge:legacy-optout:prod` from a built image) once after deploying. It erases keyboard conversations and keyboard-only memories of users who opted out before opt-out deleted anything. It is idempotent and logs counts only; re-run it until `failed=0`. See `backend/docs/memory-privacy.md` §1.1.

CI order: lint → typecheck → build → unit → migrations → it checks that the `vector` extension exists and that a Top-K cosine query plans onto `idx_memories_embedding_hnsw` → e2e. Only `ai.e2e-spec.ts` and `keyboard-phase0-contract.e2e-spec.ts` build a minimal `TestingModule` with no DB (the latter mounts real controllers + `JwtAuthGuard` over mocked services to pin request validation). Every spec that imports `AppModule` (`auth`, `health`, `keyboard`, `keyboard-memory`, memory, screenshot, share) needs a migrated Postgres.

## Architecture

**Bootstrap** (`src/main.ts`): Sentry is initialized before the Nest app exists. It registers a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`), so unknown DTO fields are rejected. `AllExceptionsFilter` turns every error into the envelope `{ error: { code, message, details? } }`. E2E tests re-register the same pipe and filter by hand. Do the same in new e2e specs.

**Config**: all env vars are validated at boot (`src/config/env.validation.ts`) and mapped into typed namespaces (`app`, `llm`, `memory`, `usage`, `redis`, …) in `src/config/configuration.ts`. Read them with `config.getOrThrow<XConfig>('ns')`. Optional integrations (S3, Sentry, PostHog, LLM key, Redis) can be left blank, and the app still boots in degraded/stub mode.

**Provider abstraction with keyless stubs**: external AI dependencies sit behind injection tokens chosen by a `useFactory` from config:
- `LLM_PROVIDER` (`src/ai/ai.module.ts`): `openai` when `LLM_API_KEY` is set (`LLM_BASE_URL` points it at a gateway), otherwise a deterministic `StubLlmProvider`.
- Embedding provider (`src/ai/embedding/`) and `MEMORY_EXTRACTION_PROVIDER` (`src/memory/`) follow the same rule.
- `MEMORY_RETRIEVER`: `PgVectorMemoryRetriever`, or the no-op stub when `MEMORY_RETRIEVAL_ENABLED=false`. The pgvector retriever degrades to `[]` on any error.

Tests and local dev run on the stubs, so they never need an API key. New providers should implement the interface in `*-provider.interface.ts` and be added to the factory.

**Unified AI pipeline** (`src/ai/pipeline/ai-pipeline.service.ts`): every surface goes through `AiPipelineService`. The steps are normalize → memory retrieval (top-K, scoped by user/contact) → `ContextBuilder` prompt → provider. Then `OutputValidator` coerces the output, with bounded JSON-repair retries (`LLM_MAX_REPAIR_RETRIES`). Model drift degrades gracefully (fallback reply, original text) and never throws. Only a transport/upstream failure becomes a 502. Every provider call goes through `AiRequestLogger`, tagged with `AiSource` (main/keyboard/share) for attribution. It currently emits a PostHog event and a Sentry breadcrumb only. `persist()` is still a no-op TODO, so no `ai_requests` rows are written yet.

**Surfaces are thin layers over shared services**:
- `keyboard/`: reply/rewrite/translate. Each call is wrapped in `UsageService.runWithQuota` and returns a live usage snapshot. `reply`/`rewrite` take optional `lang` (`en`|`vi`, `OutputLang`; omitted → `ContextBuilder` tells the model to mirror the conversation's language). `reply` takes optional `contact_label` (passed as `PipelineContext.contactLabel` for per-contact memory retrieval) and `remember`, and returns `conversation_id` (nullable).
- `conversations/`: keyboard capture persistence, `GET /conversations` (owner-scoped, paginated, metadata only, no message content) and `DELETE /conversations/:id` (Android Phase 0). `KeyboardService.reply` calls `ConversationsService.persistKeyboardCapture` only after a successful generation, and waits at most `PERSIST_TIMEOUT_MS`. It stores only when `users.memory_opt_in` is true, `platform` and `contact_label` are present, and `remember !== false`. It find-or-creates the `source = 'keyboard'` conversation for `(user, platform, contact_label)` under a `pg_advisory_xact_lock`. It appends only what the pure `messagesToAppend()` (`conversation-merge.ts`) returns: the longest suffix/prefix overlap with the stored tail is removed first; only when there is no overlap is a window of ≥3 messages already in the last `MERGE_HISTORY_LIMIT` (500) messages treated as a scroll-up and skipped. Messages are written with `source = 'keyboard'`. Then it enqueues memory extraction. It is best-effort: errors are logged and it returns `null`, never throws. Erasure is owner-scoped (another user's id → 404). It deletes the conversation, its messages (cascade), linked screenshots, and extracted memories with no remaining `memory_sources` link. Manual memories are never deleted.
- `extension/` (`/v1/ext/*`, `docs/extension-api.md`): translate/draft/tone/reply for the Chippi browser extension. The extension holds no provider URL, model or key. Prompts are built server-side (`ext-prompts.ts`, answer in `<result>` tags, `extractResult` rejects reasoning or cut-off output as 502 `AI_BAD_OUTPUT` so the `assist` unit is refunded). Calls go through `AiPipelineService.completeText` with `PipelineContext.tier`, which picks `LLM_MODEL_<TIER>`. Text is not stored.
- `live/` (`/v1/live/*`, same doc): live-session features moved from the extension's MyJavis code: subtitle translation (uncounted, spend cap only), summary (`assist`), copilot `suggest`/`review` and `hints` (`copilot`), and screen reading `vision` (`vision`, image as a data URL; the JSON body limit is 4 MB in `main.ts`). `hints` is SSE: `AiPipelineService.streamText` → `LlmProvider.stream` (optional; providers without it send one delta). A silent hint is refunded, and errors after the stream opens are sent as an `error` event. The extension calls these (and `/v1/ext/*`, `/v1/stt/stream`) by default; only a Max user who turns on own keys still uses the local prompts in `extension/myjavis`, so keep `live-prompts.ts` and those in step.
- `stt/` (`/v1/stt/stream`, same doc): WebSocket speech relay mounted on the HTTP server by `SttGateway` (`ws`, `noServer`). Auth is the first `start` message, not a header. `SttSession` maps provider events (`SttUpstream`: Soniox, Deepgram or the keyless `StubUpstream`, chosen by `STT_UPSTREAM_FACTORY` from `stt` config) onto a provider-neutral protocol. Deepgram originals are translated through `LiveService.translate`. `SttMeter` reserves `stt_seconds` in 15 s blocks ahead of the audio (bytes / 32 000) and refunds the unused part on close, into the month of each block. Every await in `start` re-checks the socket so slots and reservations are never leaked.
- `share/`: composes `ScreenshotsService.ingest` and `analyze` with `AiSource.Share`. It does not duplicate logic.
- `screenshots/`: OCR runs on-device in the clients. The backend stores the extracted messages, and an OCR failure returns 422 before any quota is spent.
- `billing/` (`/v1/billing/*`, `docs/billing-api.md`): prepaid plans through PayOS (`PaymentGateway` behind `PAYMENT_GATEWAY`; `PayosGateway` signs requests and checks webhook HMACs). `payment_orders` fixes plan, period and server-side price (`BILLING_PRICE_<TIER>_<PERIOD>`); `fulfill()` is the one idempotent path from the signed webhook or from asking PayOS when the portal shows a pending order, and applies `planAfterPurchase` (`plan-term.ts`) under row locks. `users.tier_expires_at` (NULL on a paid tier = no end date) lapses back to `free` via an hourly sweep and `expirePlanIfDue` on token issue and `GET /me`. Access tokens carry the tier, so a change shows after the next refresh.
- `ai/` (`/ai/*`), `auth/` (`/auth/*`, `/me`, `PATCH /me/settings` for `memory_opt_in`; portal account flows in `AccountService`: email verification and password reset through single-use hashed `auth_tokens`, Google sign-in via `GoogleIdTokenVerifier` (`GOOGLE_CLIENT_IDS`), sessions labelled by `client`, `DELETE /me`; email through `mail/` (Resend, or log-only without a key); contract in `docs/account-api.md`), `memories/` (user-facing memory dashboard), `health/` (`/health`, `/ready`).

**Request rate limiting** (`src/rate-limit/`): sensitive auth/account routes use a `@RateLimit` + `RateLimitGuard` backed by atomic fixed-window counters in Postgres (`request_rate_limits`). It works across app instances and stores only HMACs of IP/email/token/user subjects. Production requires `RATE_LIMIT_KEY_SECRET`; set `TRUST_PROXY_HOPS` to the exact number of controlled proxies so `request.ip` cannot be spoofed. The portal is a BFF, so broad IP limits are intentionally high; identifier limits do the account protection and the deployment edge should absorb volumetric attacks. A rejection is 429 `RATE_LIMITED` with `retry_after_seconds` and `Retry-After`.

**Usage/quota and plans** (`src/usage/usage.service.ts`, `src/common/plans.ts`): the concurrency contract is reserve → release. `reserve()` is one atomic `INSERT … ON CONFLICT DO UPDATE … WHERE count + amount <= limit`, so limits cannot be overshot under concurrent load. `release()` refunds the same amount on failure. Always meter new AI, OCR or speech work through `runWithQuota(userId, tier, metric, work, now, amount)` rather than check-then-increment. It checks the daily spend cap first.
- Plans (`Tier`, `common/tiers.ts`): `free`, `plus`, `pro`, `max`. Features per plan are in `PLAN_FEATURES`. Gate a feature with `assertFeature(tier, Feature.X)`, which throws 403 `UPGRADE_REQUIRED` naming the cheapest plan that has it. Max = Pro + bring-your-own key.
- Metrics (`UsageMetric`): `replies`, `screenshots`, `assist`, `copilot`, `vision` are daily. `stt_seconds` and `tts_chars` are monthly: `METRIC_PERIOD`, with `usage_date` = the 1st of the month. Limits come from `USAGE_<TIER>_<LIMIT>` over the plan defaults in `configuration.ts`.
- Spend cap: `AiRequestLogger` prices every call with `LLM_PRICES` and calls `recordSpend`, so the per-plan daily USD cap is enforced for calls carrying a `userId`.

**Auth**: JWT access tokens plus refresh sessions (`auth_sessions`). There is no global guard. Protect a controller with `@UseGuards(JwtAuthGuard)` and get the user with `@CurrentUser()` (`AuthenticatedUser` has `sub` and `tier`). `JwtModule` is registered `global: true` on purpose, because Nest instantiates the guard in each host module (DAI-143).

**Memory engine**:
- **Read side**: `PgVectorMemoryRetriever` runs a cosine search over `memories.embedding` (HNSW index), using `MEMORY_COSINE_THRESHOLD` and a char budget.
- **Write side**: `MemoryModule.register()` is a `@Global` dynamic module. When `MEMORY_EXTRACTION_ENABLED=true` (needs Redis), it wires a BullMQ queue and `MemoryExtractionProcessor`. Otherwise a `NoopMemoryExtractionQueue` is bound so callers stay wiring-complete.
- **Enqueue**: fire-and-forget, debounced per conversation, and any queue error is swallowed. It must never fail or slow the caller's request.
- **Extraction**: `SensitiveDataFilter` drops or redacts sensitive categories *before* embedding or storage. `applyFactScopePolicy` (`fact-scope-policy.ts`) then holds any would-be-global fact not attributed to `me` as `pending_review`. `contact_label` goes through `sanitizeLabel` (`common/text-sanitize.ts`) before any prompt use. Facts below `MEMORY_HIGH_CONFIDENCE_THRESHOLD` go to `pending_review`.
- **Deletion**: deleting a memory is a hard delete (right to erasure; see `docs/memory-privacy.md`). Provenance is in `memory_sources` (memory ↔ conversation, both cascade). The writer links every written or deduplicated memory, and `source_ref` keeps only one source. Inside its transaction the writer re-checks (`FOR SHARE`) that the conversation exists and, for keyboard conversations, that the owner is still opted in; otherwise it drops the results. Remaining gaps are listed in `memory-privacy.md` §1.1.
- **Conversation source**: `conversations.source` (`content_source`, migration `ConversationSource1718800000000`) records the creating surface. Screenshots set `ocr`, Share sets `share` (via `ScreenshotsService.ingest(..., source)`), and the keyboard sets `keyboard`. Set it on every new conversation insert.
- **Cost bounds**: extraction reads at most `EXTRACTION_MAX_MESSAGES` (200) recent messages / `EXTRACTION_MAX_CHARS` (20k) (`memory/extraction-window.ts`). Every conversation (keyboard, screenshot, share) keeps a rolling `MAX_STORED_MESSAGES_PER_CONVERSATION` (2000), enforced in the append transaction via `conversations/message-retention.ts`.
- **Supersede**: the writer inserts first, then marks older contradictory singular facts `superseded` with `superseded_by = <new id>`. Erasing the superseding memory (conversation erasure or `DELETE /memories/:id`) reactivates them.
- **Opt-out at read time**: `PgVectorMemoryRetriever.OPT_OUT_FILTER` excludes extracted memories whose only `memory_sources` are keyboard conversations while the owner has `memory_opt_in = false`. This is defence in depth: every `PATCH /me/settings { memory_opt_in: false }` purges keyboard conversations and keyboard-only memories in one bounded transaction (`ConversationErasureService.purgeKeyboardConversations`, also used by the legacy backfill), so normally nothing is left to filter.
- **Opt-in**: `users.memory_opt_in` (default false, migration `UserMemoryOptIn1718700000000`) gates keyboard capture storage only. Screenshot/share ingestion is not gated by it.

**Model training** (`src/training/`, `docs/model-training.md`): `users.training_opt_in` (default false, separate from `memory_opt_in`) lets messages stored after `training_opt_in_at` be exported as OpenAI fine-tuning examples (`buildExamples`: prompt from `ContextBuilder.buildReplyPrompt`, answer = the user's real reply, `SensitiveDataFilter` applied, no ids or contact labels). Export and fine-tuning are manual scripts; switching models is `LLM_REPLY_MODEL`. Opt-out and erasure do not remove data from an already trained model.

**Database**: TypeORM, `synchronize: false`. Every schema change must be a migration in `src/database/migrations/`. Entities are auto-discovered by the `**/*.entity.ts` glob. `data-source-options.ts` is shared by the runtime and the migration CLI (`data-source.ts`). The migrations glob excludes `*.spec.ts`, so you can colocate migration specs. Migrations run inside a transaction, so `CREATE INDEX` is non-concurrent (it locks writes on the table while it builds). That is fine at current table sizes. For a large hot table, ship the index in a separate migration with `transaction = false` and `CREATE INDEX CONCURRENTLY`. The Phase 0 migrations (`ConversationSource`, `MemorySources`, `MemorySupersededBy`) use plain `CREATE INDEX` on purpose. The embedding dimension (`EMBEDDING_DIMENSIONS`, default 1536) must match the `memories.embedding vector(N)` column.

## Web portal (`web/`)

Next.js 16 App Router, Tailwind 4. `web/AGENTS.md` applies: this Next version differs from older ones, so read `web/node_modules/next/dist/docs/` before using an API. Cache Components are off on purpose, because every page is per-user. Commands, from `web/`: `npm run dev` (port 3000 by default; use `-p 3001` next to the backend), `npm run lint`, `npx tsc --noEmit` (run `npx next typegen` first for `PageProps`), `npm run build`. Use Node 22: Next 16.5 fails on Node 27 pre-releases (`headers.hasOwnProperty`).
- The portal is a backend-for-frontend. Only its server calls the API (`src/lib/api.ts`, `BACKEND_URL`). Tokens live in httpOnly cookies `chippi_at`/`chippi_rt` (`src/lib/session*.ts`).
- `src/proxy.ts` (formerly middleware) rotates the refresh token when the access token has under 60 s left. It skips prefetches, so two rotations cannot race. It also redirects `/dashboard`, `/account`, `/billing` and `/connect-extension` to `/login?next=`.
- Mutations are Server Actions in `src/app/actions/`. Each one re-reads the session (`requireToken`). `safeNext` keeps post-login redirects same-site.
- `/connect-extension` hands a `client: "extension"` session to the extension over `externally_connectable` (`docs/account-api.md`).
- The plan copy on the site is `src/lib/plans.ts`. Keep it in step with `backend/src/common/plans.ts` and the defaults in `configuration.ts`. Prices are not in it: pages read them from `GET /v1/billing/plans`. `/billing` starts PayOS checkouts (Server Action `startCheckout` redirects to the checkout URL); `/billing/orders/[code]` is where PayOS sends the browser back, polls the order and then rotates the session so the token carries the new plan.

## Docs

`backend/docs/` holds the client↔backend contracts: `account-api.md` (portal accounts), `billing-api.md` (plans and PayOS payments), `extension-api.md` (browser extension, live sessions, speech relay), `share-api.md` and `phase3-integration.md` (Share Menu), `keyboard-api.md` and `phase4-integration.md` (Keyboard), and `memory-privacy.md`. `launch-checklist.md` is the production release gate. Update the matching doc when you change one of those endpoint contracts.
