# Account API (web portal)

Contract between the web portal (`web/`) and the backend for accounts:
sign-up, sign-in (password or Google), email verification, password reset,
profile, sessions and account deletion.

The portal calls these endpoints from its own server. The browser never
receives tokens, except on `/connect-extension`, where they are passed
straight on to the extension. Errors use the usual envelope:
`{ "error": { "code", "message", "details?" } }`.

## Sessions and clients

`POST /auth/signup`, `POST /auth/login` and `POST /auth/google` accept an
optional `client` field: `web`, `extension` or `mobile`. It is stored on the
refresh session so the portal can list it, and `/auth/refresh` keeps it.
Sessions created before this release have `client: null`.

Access tokens are bound to the issuing session. Refresh rotates the refresh
credential in place without changing the session ID. Use the latest refresh
token for logout; stale and unknown refresh tokens still return `204` without
revoking a session. Logout and explicit session revocation reject subsequent
requests from that session, including requests with access tokens issued before
its last refresh. Password changes and resets revoke all prior sessions.

On rollout, access tokens issued before session binding are rejected. Clients
can obtain a new access token with a valid refresh token or sign in again.
Speech WebSocket sessions check revocation on `start`; an already open stream
and HTTP requests already authorized are not interrupted.

`PublicUser` (returned by `/auth/*` and `GET /me`) gained these fields:

| Field | Meaning |
|---|---|
| `email_verified` | The email was confirmed, by link or by Google. |
| `has_password` | `false` for Google-only accounts until they set a password. |
| `google_linked` | A Google account is linked. |
| `tier_expires_at` | Historical plan compatibility only. New wallet purchases never change it and it does not gate access. |

`GET /me` → `usage` includes the current
`wallet: { currency: "VND", balance_vnd }`. `usage.metrics` holds every metered
action as `{ used, limit: null, period }`; `used` is
historical activity, not a quota (see `billing-api.md` and `extension-api.md`).

## Public endpoints

| Endpoint | Body | Result |
|---|---|---|
| `POST /auth/signup` | `{ email, password, display_name?, client? }` | `201` `{ user, access_token, refresh_token }`. Also emails a verification link (best effort). |
| `POST /auth/login` | `{ email, password, client? }` | `200` as signup. `401` for a wrong password, an unknown email, or a Google-only account. |
| `POST /auth/google` | `{ id_token, client? }` | `200` `{ user, access_token, refresh_token, created }`. See [Google sign-in](#google-sign-in). |
| `POST /auth/email/verify` | `{ token }` | `204`. `400 INVALID_LINK` if the token is used, expired or unknown. |
| `POST /auth/password/forgot` | `{ email }` | `204` whether or not the account exists. At most one email a minute per account. |
| `POST /auth/password/reset` | `{ token, password }` | `204`. Sets the password, signs out every session and marks the email verified. `400 INVALID_LINK` on a bad token. |

Email links point to `${PORTAL_URL}/verify-email?token=…` and
`${PORTAL_URL}/reset-password?token=…`. The token is 32 random bytes
(base64url) and single-use; only its SHA-256 hash is stored, in `auth_tokens`.

### Request limits

Sensitive account routes use atomic PostgreSQL fixed-window counters, shared by
all backend instances. Counter subjects are HMACed with
`RATE_LIMIT_KEY_SECRET`; raw IP addresses, emails and tokens are never written
to the counter table. `TRUST_PROXY_HOPS` must equal the number of reverse
proxies controlled by the deployment (keep `0` for direct traffic), otherwise
`request.ip` must not be trusted.

| Route | Identifier limit | Broad source-IP limit |
|---|---:|---:|
| `signup` | 5 / email / hour | 500 / hour |
| `login` | 20 / email / 15 min | 1000 / 15 min |
| `google` | 10 / ID token / min | 1000 / 15 min |
| `email/verify` | 10 / token / hour | 500 / hour |
| `password/forgot` | 3 / email / hour | 300 / hour |
| `password/reset` | 10 / token / hour | 300 / hour |
| `refresh`, `logout` | 10 / refresh token / min | 3000 / 15 min |

The broad limits are deliberately high because the portal is a BFF and many
browser users may reach the API from the portal server's IP. The identifier
limits provide the primary account protection; the deployment edge should also
apply volumetric limits before traffic reaches Node.

A rejected request returns `429`:

```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many requests. Try again later.",
    "details": { "retry_after_seconds": 60 }
  }
}
```

It also carries `Retry-After`, `X-RateLimit-Limit`,
`X-RateLimit-Remaining: 0` and `X-RateLimit-Reset` headers.

- A verification link lasts `VERIFY_EMAIL_TTL_HOURS` (default 48).
- A reset link lasts `RESET_PASSWORD_TTL_MINUTES` (default 60).

The portal verifies only when the user clicks a button, not when the page
loads. Mail scanners open links, and must not use up the token.

### Google sign-in

The portal renders Google Identity Services and sends its `credential` as
`id_token`. The backend checks the token with Google's `tokeninfo` endpoint:
signature, expiry, issuer, and an audience listed in `GOOGLE_CLIENT_IDS`.
Then:

1. If a user is linked to this Google `sub`, it signs that user in.
2. Otherwise, the Google email must be verified (`401` if not):
   - If an account has the same email, Google is linked to it. If that
     account is already linked to another Google account, the result is
     `409 GOOGLE_ACCOUNT_MISMATCH`.
   - If no account has that email, a new account is created: verified, with
     no password and a zero-balance wallet. The legacy tier field is `free`.
     `created` is `true`.

`503 GOOGLE_DISABLED` when `GOOGLE_CLIENT_IDS` is empty.

## Authenticated endpoints (`Authorization: Bearer`)

| Endpoint | Body | Result |
|---|---|---|
| `PATCH /me/profile` | `{ display_name }` (≤ 80 chars; `""` clears it) | `200` `PublicUser` |
| `POST /me/email/verification` | – | `204`. `409 EMAIL_ALREADY_VERIFIED`; `429 TOO_SOON` within a minute of the last email. |
| `POST /me/password` | `{ current_password?, new_password, client? }` | `200` `{ access_token, refresh_token }`. `current_password` is required when the account has one (`403 WRONG_PASSWORD`). Every session is revoked; the returned one replaces the caller's. |
| `GET /me/sessions` | – | Active sessions, newest first: `[{ id, client, created_at, expires_at }]` (at most 50). |
| `POST /me/sessions` | `{ client: "extension" \| "mobile" }` | `201` `{ access_token, refresh_token }`: a new session for another client. The portal's "Connect extension" uses it. |
| `DELETE /me/sessions/:id` | – | `204`. `404` if the session is not the caller's. |
| `DELETE /me` | `{ confirm_email, password? }` | `204`. `confirm_email` must match (`400 CONFIRMATION_MISMATCH`). `password` is required when the account has one (`403 WRONG_PASSWORD`). |

Additional per-user limits: `PATCH /me/settings` 10/minute,
`POST /me/email/verification` 5/hour, `POST /me/password` 5/hour,
`POST /me/sessions` 20/hour, and `DELETE /me` 5/hour.

`DELETE /me` erases the user row and everything that cascades from it:
sessions, tokens, conversations, messages, screenshots and memories. In the
same transaction it also deletes `usage_counters` and `spend_counters`,
which have no foreign key. The wallet and its ledger cascade with the user, so
any remaining balance is removed (the portal warns before confirmation).
Historical plan orders (`payment_orders`) and wallet top-up orders
(`wallet_topup_orders`) are kept for accounting with `user_id` set to `NULL`.
They hold no name, email or bank details.

## Connecting the extension

`/connect-extension` on the portal does the following:

1. Pings each id in `NEXT_PUBLIC_EXTENSION_IDS` with
   `chrome.runtime.sendMessage(id, { type: "chippi.ping" })`. The extension
   answers `{ ok: true }`.
2. On click, calls `POST /me/sessions { client: "extension" }` from the
   portal server.
3. Sends `{ type: "chippi.connect", access_token, refresh_token }` to the
   extension, which answers `{ ok: true }` once it has stored them.

The extension lists the portal's origin under `externally_connectable`
(set at build time by `WXT_PORTAL_URL`) and accepts these two messages from
that origin only (`extension/myjavis/background.js`). Its service worker keeps
the tokens and refreshes them; a `401` from `/auth/refresh` (for example after
the session is revoked on `/account`) signs the extension out. Signing out in
the extension calls `POST /auth/logout`.
