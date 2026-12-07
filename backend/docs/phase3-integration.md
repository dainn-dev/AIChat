# Phase 3 (Share Menu) — Client → Backend Integration Guide

> For the Frontend/Mobile agents building DAI-131–135. Every backend dependency
> for Phase 3 is implemented; this maps each issue to the endpoints, payloads
> and wallet/error behavior it consumes.

## Conventions

- **Base URL:** API host (local dev: `http://localhost:3000`).
- **Auth:** all Phase-3 calls require `Authorization: Bearer <access_token>`.
- **Error envelope:**
  ```json
  { "error": { "code": "STRING_CODE", "message": "…", "details": { } } }
  ```
  Handle `UNAUTHORIZED` (401), validation (400),
  `INSUFFICIENT_BALANCE` (402), `OCR_FAILED` (422), and provider failures (502).
- **Usage snapshot** (from `/me`, `/v1/share/analyze`, `/v1/keyboard/*`):
  ```json
  {
    "replies_used": 0,
    "replies_limit": null,
    "screenshots_used": 1,
    "screenshots_limit": null,
    "wallet": { "currency": "VND", "balance_vnd": 99900 }
  }
  ```
  Counts are historical. `*_limit` remains `null` for wire compatibility; it
  does not mean a quota. Use `wallet.balance_vnd` for the wallet UX.

---

## DAI-131 (P3-WS-A) — Shared session bridge

The share extension reuses the **session the main app already holds** (WS-3 auth,
DAI-127). No new backend; the extension reads/refreshes the app-issued tokens.

- `POST /auth/login` → `{ access_token, refresh_token, user }`
  - `access_token`: short-lived JWT (default 15m) → store in the App Group
    (iOS) / shared prefs+Keystore (Android); send it as `Bearer`.
  - `refresh_token`: opaque, long-lived (default 30d).
- `POST /auth/refresh { refresh_token }` → new `{ access_token, refresh_token }`
  (refresh token **rotates** — persist the new one; the old one is revoked).
- `GET /me` → `{ user, usage }` — validate the session and show the wallet.
- **No valid session:** a protected call returns `401 UNAUTHORIZED` → show
  "Sign in via the app"; the extension still works as a plain share target.

## DAI-132 / DAI-133 — Android and iOS share targets

Native receivers (Android `Intent`/`image/*`, iOS
`NSExtensionActivationRule`). On-device OCR produces
`{ ocr_text, extracted_messages[] }`. No backend call until the user explicitly
triggers analysis. Empty/garbled OCR should be caught client-side, and the
backend also rejects it (`422 OCR_FAILED`) before charging.

## DAI-134 (P3-WS-D) — Analyze flow + result UI

Single round-trip: **`POST /v1/share/analyze`** (`docs/share-api.md`).

Request:
```json
{
  "ocr_text": "them: hey…\nme: …",
  "extracted_messages": [{ "sender": "them", "content": "…" }, { "sender": "me", "content": "…" }],
  "platform": "instagram",
  "contact_label": "Alex"
}
```

Response `200`:
```json
{
  "screenshot_id": "…", "conversation_id": "…",
  "summary": "…", "interest_score": 62,
  "suggested_replies": [{ "tone": "Friendly", "text": "…" }],
  "red_flags": [],
  "usage": { "wallet": { "currency": "VND", "balance_vnd": 99900 } }
}
```

- Render `summary`, `interest_score` (0–100), `red_flags`, and suggestions.
- Suggestions are in the **same response**; do not make another reply call.
- The backend records `source: "share"`; clients do not send `source`.
- One successful analyze charges the `chat.analyze` SKU (150₫, counted as
  `screenshot` in usage history). A provider failure refunds the charge.
- Append to an existing thread by passing a prior `conversation_id`. A
  conversation keeps its newest 2,000 messages. A keyboard-captured
  conversation is rejected with `400 CONVERSATION_NOT_APPENDABLE` before any
  charge.

## DAI-135 (P3-WS-E) — Wallet / error UX

| Situation | Backend signal | UX |
|---|---|---|
| Balance too low | `402 INSUFFICIENT_BALANCE` with `required_vnd`, `balance_vnd`, `metric` | Explain the balance and open `https://chippi.dainn.online/billing` |
| Successful action | `usage.wallet.balance_vnd` | Refresh the displayed balance |
| Blank/garbled OCR | `422 OCR_FAILED` | "Couldn't read this image"; no charge |
| Signed out | `401 UNAUTHORIZED` | "Sign in via the app" |
| Provider down | `502` | Non-blocking retry; the charge was refunded |

In-app screenshot upload (`POST /screenshots`) is free; analysing it costs the
same `chat.analyze` price as a share. There are no
daily limits or tier gates. Clients may retain handling for old servers'
`QUOTA_EXCEEDED`, but current servers use the wallet error above.

---

## Summary — Phase-3 backend coverage

| Issue | Backend it calls | Status |
|---|---|---|
| DAI-131 session bridge | `/auth/login`, `/auth/refresh`, `/me` | Implemented |
| DAI-132 / 133 share targets | none until explicit analyze | Client-side |
| DAI-134 analyze flow | `POST /v1/share/analyze` | Implemented |
| DAI-135 wallet/error UX | `INSUFFICIENT_BALANCE` + `usage.wallet` | Implemented |

All endpoints are exercisable keyless in local/test (stub providers and wallet
charging off). Related contracts: `docs/share-api.md`, `docs/billing-api.md`.
