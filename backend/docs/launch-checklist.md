# Launch checklist

Use this before the first production release and for major environment changes.
Never paste secret values into tickets, logs or source control.

## 1. Public identity and legal review

- [ ] Set `LEGAL_OPERATOR_NAME`, `LEGAL_CONTACT_EMAIL` and
  `LEGAL_OPERATOR_ADDRESS` in the portal environment. Until all three are set,
  `/terms` and `/privacy` display a launch-blocker notice.
- [ ] Have Vietnamese counsel review the Terms and Privacy Policy, especially
  the 24-hour outage refund threshold, liability limit, cross-border processing
  and optional model training.
- [ ] Verify the support mailbox is monitored. Test one refund request and one
  privacy/deletion request end to end.
- [ ] Record the retention periods for logs and backups and confirm they match
  the Privacy Policy.
- [ ] Confirm processor/data-processing terms for hosting, LLM, embeddings,
  speech, email, analytics, monitoring and PayOS.

## 2. Backend production environment

Production refuses to boot unless these safeguards are explicit:

- [ ] `NODE_ENV=production`.
- [ ] `JWT_ACCESS_SECRET`: unique random value, at least 32 characters.
- [ ] `RATE_LIMIT_KEY_SECRET`: a different unique random value, at least 32
  characters.
- [ ] `CORS_ORIGINS`: exact HTTPS client origins; never `*`.
- [ ] `PORTAL_URL`: public HTTPS portal origin.
- [ ] `TRUST_PROXY_HOPS`: exact number of reverse proxies/load balancers under
  your control (`0` for direct traffic, commonly `1` behind one proxy). An
  incorrect value makes source-IP request limits ineffective or groups users
  under the proxy address.
- [ ] Production Postgres 16 has `vector` and `pgcrypto`; backups and restore
  tests are enabled.
- [ ] Run `npm run migration:run`, including the `request_rate_limits` table.
- [ ] After the opt-out erasure release, run
  `npm run purge:legacy-optout:prod` until it reports `failed=0`.
- [ ] Configure TLS at the edge. Apply volumetric/request-size limiting there;
  application limits protect account identifiers but are not a DDoS control.
- [ ] Restrict `/ready` and infrastructure logs as appropriate; configure
  Sentry/PostHog without request-body capture.

## 3. Wallet prices and providers

- [ ] Review `WALLET_MIN_TOPUP_VND`, `WALLET_MAX_TOPUP_VND`,
  `WALLET_TOPUP_STEP_VND`, and active immutable rows in `price_book`. Remove stale
  `WALLET_PRICE_*` lines from production env (they are ignored). Compare
  `GET /v1/billing/config`, the portal Wallet/Pricing pages, and the displayed
  per-unit prices. Confirm production has `WALLET_CHARGING_ENABLED=true`.
- [ ] Set PayOS client, API and checksum keys through the secret manager.
  Register `https://<api>/v1/billing/payos/webhook`; verify the webhook and a
  browser return to `/billing/orders/<code>`.
- [ ] Make one low-value sandbox/test top-up if the PayOS account supports it.
  Confirm exact wallet credit, duplicate-webhook idempotency, underpayment
  handling and receipt email. Reverse/refund the test payment according to
  PayOS procedure.
- [ ] Configure `RESEND_API_KEY` and a verified `MAIL_FROM`. Test verification,
  password-reset and payment-receipt delivery without logging links or tokens.
- [ ] Set Google web/mobile client IDs and verify the production redirect/origin
  configuration.
- [ ] Insert and review versioned `provider_prices` rows for every active LLM/STT
  model; do not use legacy `LLM_PRICES` or `STT_PRICE_PER_HOUR_USD` for billing.
  Run `npm run billing:daily-report -- --date=<UTC-date>` and investigate each
  alert. Follow `docs/billing-reconciliation.md` for monthly invoice checks.
- [ ] Test a successful charge, exact provider-failure refund, concurrent
  insufficient-balance rejection, STT final affordable block, and settlement
  of unused STT seconds against a production-shaped database.

## 4. Portal and extension

- [ ] Build the portal with its production `BACKEND_URL`, legal variables,
  Google client ID, extension IDs and store URL.
- [ ] Check production response headers: CSP, HSTS, frame protection, MIME
  protection, referrer policy and permissions policy. Test Google sign-in after
  any CSP change.
- [ ] Build the extension with `WXT_API_URL=https://<api>` and
  `WXT_PORTAL_URL=https://<portal>`. Inspect the generated manifest and
  `lib/config.js`; neither may contain a provider key.
- [ ] Publish a stable extension ID and put it in
  `NEXT_PUBLIC_EXTENSION_IDS`. Do not use a path-derived unpacked ID in
  production.
- [ ] Test portal → `/connect-extension` → extension handoff, token refresh,
  remote session revocation and sign-out.
- [ ] On real Meet/Teams calls, test speech reconnect, one-way/two-way
  translation, wallet exhaustion, copilot, summary and screen reading.
- [ ] Verify the options page has no own-API-key section, an install upgraded
  from an older build has no `secrets` in `storage.local`, and content scripts
  cannot read the `chippi_auth` tokens.

## 5. Release verification

From `backend/`:

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run migration:run
npm run test:e2e
```

From `web/` (Node 22):

```bash
npm run lint
npx next typegen
npx tsc --noEmit
npm run build
```

From `extension/`:

```bash
npm run typecheck
npm test
npm run build
```

Then smoke-test signup, email verification, password reset, Google login,
extension connection, each AI surface, wallet exhaustion, top-up checkout,
webhook fulfillment, charge/refund history, opt-out deletion and account
deletion. Confirm no
request content, access token, refresh token, provider key or payment key is
present in browser logs, server logs, Sentry or analytics.

## 6. Rollback and incident readiness

- [ ] Record the previous deploy image and database backup/restore procedure.
- [ ] Assign owners for provider outage, leaked credential, payment mismatch,
  abusive account and personal-data incidents.
- [ ] Practice rotating JWT, request-limit, PayOS, email, AI and speech secrets.
  Rotating JWT signs users out; plan the communication.
- [ ] Monitor 5xx/429 rates, provider latency, spend, STT concurrency, webhook
  failures, mail failures and database capacity after release.
