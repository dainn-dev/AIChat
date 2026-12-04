# Billing API (prepaid VND wallet through PayOS)

There are no subscriptions and no plan quotas. Each user has one prepaid
**wallet** in VND. They top it up with any amount inside the server's limits,
paid by bank transfer (VietQR) through [PayOS](https://payos.vn/docs/api/), and
every successful metered action deducts its published price. Nothing renews
by itself and nothing expires. The web portal (`web/`, `/billing`) is the only
client that starts a top-up today.

Errors use the usual envelope `{ "error": { "code", "message", "details?" } }`.

## Pricing

Prices are the versioned price book in `src/wallet/price-book.ts` (version
`2026-12-04`, cost-plus ~3× a paid fallback model). Each operation has a SKU.
A request costs `base + per_block × started blocks of block_chars` characters
of what the user sends (message, draft, conversation, dialogue or context);
speech costs per second. Every request costs at least **10₫**. Prices change
only by releasing a new price-book version.

| SKU | Used by | Price |
| --- | --- | --- |
| `translate.message` | `/v1/ext/translate` (click and auto), `/v1/ext/draft` action `translate`, `/v1/keyboard/translate` | 20₫ + 7₫ / 100 chars |
| `write.edit` | `/v1/ext/draft` improve/shorten/proofread, `/v1/ext/tone`, `/v1/keyboard/rewrite`, `/v1/keyboard/proofread` | 20₫ + 7₫ / 100 chars |
| `write.expand` | `/v1/ext/draft` and `/v1/keyboard/rewrite` mode `expand` | 20₫ + 10₫ / 100 chars |
| `write.compose` | `/v1/keyboard/compose` | 70₫ |
| `reply.suggest` | `/v1/ext/reply`, `/v1/keyboard/reply` (conversation chars) | 50₫ + 10₫ / 1,000 chars |
| `assistant.chat` | `/v1/keyboard/chat` (all turns) | 40₫ + 8₫ / 1,000 chars |
| `text.summarize` | `/v1/keyboard/summarize` | 40₫ + 8₫ / 1,000 chars |
| `chat.analyze` | `/screenshots/:id/analyze`, `/v1/share/analyze` (upload `POST /screenshots` is free) | 150₫ |
| `live.subtitle_line` | `/v1/live/translate`, and each Deepgram subtitle line in the relay | 30₫ |
| `live.summary` | `/v1/live/summary` (dialogue chars) | 60₫ + 15₫ / 1,000 chars |
| `live.suggest` | `/v1/live/suggest` (question + recent + context + draft) | 60₫ + 8₫ / 1,000 chars |
| `live.hints` | `/v1/live/hints` (question + recent + context); refunded when silent | 40₫ + 8₫ / 1,000 chars |
| `live.review` | `/v1/live/review` | 400₫ |
| `live.vision` | `/v1/live/vision` | 150₫ |
| `speech.translate` | `/v1/stt/stream` (Soniox transcribes and translates in one stream) | 3₫ / second |
| `speech.transcribe` | not offered by clients yet | 2₫ / second |

Usage history still counts the coarse metrics (`assist`, `reply`, `copilot`,
`vision`, `screenshot`, `stt_seconds`); a charge advances its metric by 1 (or
by seconds for speech). Tab audio and microphone are separate speech streams,
each charged per second.

Top-up limits come from `WALLET_MIN_TOPUP_VND` (10,000),
`WALLET_MAX_TOPUP_VND` (10,000,000) and `WALLET_TOPUP_STEP_VND` (1,000). The
minimum and maximum must both be exact multiples of the step; the server
validates this at boot.

`WALLET_CHARGING_ENABLED` defaults to **on in production** and **off in
local/test**, so tests and local development are not billed.

The wallet balance lives in the database, not in the access token, so a top-up
or a charge is visible immediately — no token refresh is needed.

What a charge does, per metered call (`UsageService.runWithCharge`):

- **Before the provider call:** one transaction debits the wallet, writes a
  `charge` row in `wallet_ledger` and advances the usage counter. The debit is
  `UPDATE … WHERE balance_vnd >= price`, so the balance can never go negative
  under concurrent load.
- **On provider failure:** the exact same amount is credited back with a
  `refund` ledger row and the usage counter is rolled back.
- **Insufficient funds:** `402 INSUFFICIENT_BALANCE` before any provider work.

```json
{
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "message": "Your wallet balance is too low. Add funds to continue.",
    "details": {
      "metric": "reply",
      "units": 1,
      "required_vnd": 50,
      "balance_vnd": 25
    }
  }
}
```

Provider cost in USD is still recorded separately in `spend_counters` for
internal accounting. It never debits the user a second time.

There is no own-API-key mode: every AI and speech call from the clients goes
through these metered endpoints.

## Endpoints

### `GET /v1/billing/config` (public)

```json
{
  "currency": "VND",
  "enabled": true,
  "min_topup_vnd": 10000,
  "max_topup_vnd": 10000000,
  "topup_step_vnd": 1000,
  "price_book_version": "2026-12-04",
  "min_charge_vnd": 10,
  "prices": [WalletPrice]
}
```

`WalletPrice`:

```json
{
  "sku": "translate.message",
  "unit": "request | second",
  "base_vnd": 20,
  "per_block_vnd": 7,
  "block_chars": 100
}
```

`per_block_vnd` and `block_chars` are 0 for a flat price. For `unit: "second"`,
`base_vnd` is the price of one second. `enabled` is false when the PayOS keys
are not set.

### `GET /v1/billing/plans` (public, deprecated)

Compatibility alias for older portal builds: the same body as `/config` plus
`"plans": []`. No plans are sold.

### `GET /v1/billing` (Bearer)

The wallet config, the current balance, the last 50 top-up orders and the last
50 ledger entries:

```json
{
  "currency": "VND",
  "enabled": true,
  "min_topup_vnd": 10000,
  "max_topup_vnd": 10000000,
  "topup_step_vnd": 1000,
  "price_book_version": "2026-12-04",
  "min_charge_vnd": 10,
  "prices": [WalletPrice],
  "balance_vnd": 125000,
  "orders": [Order],
  "transactions": [LedgerEntry]
}
```

`Order`:

```json
{
  "order_code": 100003,
  "amount_vnd": 100000,
  "status": "pending | paid | cancelled | expired",
  "created_at": "…",
  "paid_at": "… | null",
  "checkout_url": "https://pay.payos.vn/… | null"
}
```

- `checkout_url` is set only while the link can still be paid.
- A `pending` order whose link has lapsed reads `expired`. A late payment is
  still applied.

`LedgerEntry`:

```json
{
  "id": "…",
  "delta_vnd": -50,
  "balance_after_vnd": 124950,
  "reason": "topup | charge | refund | admin | migration",
  "sku": "translate.message | … | null",
  "metric": "reply | … | null",
  "units": 1,
  "order_code": null,
  "note": null,
  "created_at": "…"
}
```

`delta_vnd` is negative for a charge and positive for a top-up or refund.
`sku`/`metric`/`units` are set for charges and refunds (`sku` is null on rows
from before the price book); `order_code` for top-ups. Each charge also stores
the price-book version in the database (`wallet_ledger.price_version`).

### `POST /v1/billing/checkout` (Bearer)

Body: `{ "amount": 100000 }` — the VND amount to add, which the server
re-validates against its own limits and step. Response `201`:
`{ "order_code": 100003, "checkout_url": "https://…" }`. The client sends the
browser to `checkout_url`.

- A pending link **for the same amount** that stays payable for at least 2 more
  minutes is returned again; no new link is created.
- PayOS sends the browser back to `PORTAL_URL/billing/orders/<order_code>`,
  both after paying and after cancelling. Its query parameters are not
  trusted; the status comes from the backend.

| Status | `error.code`             | When                                                     |
| ------ | ------------------------ | -------------------------------------------------------- |
| 400    | `INVALID_TOPUP_AMOUNT`   | Outside min/max or not a multiple of the step (`details` repeats all three) |
| 400    | `BAD_REQUEST`            | Invalid body (including unknown fields such as `tier`)   |
| 429    | `TOO_MANY_CHECKOUTS`     | More than 10 checkouts in an hour                        |
| 502    | `PAYMENT_PROVIDER_ERROR` | PayOS refused or did not answer (the order is cancelled)  |
| 503    | `BILLING_UNAVAILABLE`    | PayOS keys not set                                       |

### `GET /v1/billing/orders/:orderCode` (Bearer)

Returns one of the caller's orders (`404` for anyone else's). For a `pending`
order the backend first asks PayOS (`GET /v2/payment-requests/{orderCode}`)
and applies a payment PayOS reports. A late or lost webhook therefore never
leaves a paying user waiting. The portal polls this every 3 s for up to 90 s.

### `POST /v1/billing/payos/webhook` (PayOS → backend)

- **Authentication:** only the HMAC-SHA256 signature of `data`, using
  `PAYOS_CHECKSUM_KEY`. The `data` keys are sorted, written as `key=value`
  joined by `&`, and null values become empty. A bad signature gets
  `400 INVALID_SIGNATURE`.
- **Which events count:** only `data.code === "00"`. The unsigned top-level
  `code`/`success` are ignored.
- **Response:** `200 { "success": true }` for anything signed, including
  unknown orders such as the test event PayOS sends when the URL is
  registered.
- **Fulfilment:** idempotent. One transaction locks the order row
  (`FOR UPDATE`), credits the wallet, writes exactly one `topup` ledger row and
  marks the order `paid` with its bank `reference`. Then it emails a receipt
  (best effort).
  - It credits **the order amount**, never the amount the provider reports, so
    an overpayment cannot mint extra wallet funds.
  - A payment below the order amount is logged and **not** applied; the order
    stays `pending` for manual reconciliation.
  - A repeated event changes neither the balance nor the ledger (a unique
    index enforces one `topup` row per order).
  - An order whose user was deleted is marked paid without crediting anyone.

Register the URL in the PayOS dashboard, or once with PayOS
`POST /confirm-webhook { "webhookUrl" }`.

## Data

- `wallets`: one row per user, `balance_vnd bigint` with a
  `balance_vnd >= 0` check constraint, cascade-deleted with the user.
- `wallet_ledger`: every balance change, with the resulting balance, the
  reason, the metric/units of a charge or refund and the order of a top-up.
  Cascade-deleted with the user.
- `wallet_topup_orders`: one row per checkout.
  - `order_code` comes from `wallet_topup_order_code_seq`, which the
    `WalletBilling` migration advances past every historical plan and credit
    order code, so a PayOS `orderCode` is never reused.
  - It records the amount, status, PayOS link id and URL, link expiry, bank
    reference and `paid_at`. It holds no name, email or bank details.
  - When an account is deleted its orders stay as accounting records with
    `user_id` set to `NULL` (`ON DELETE SET NULL`).

Historical `payment_orders` (prepaid plans) and `credit_*` tables are left
untouched for accounting. The `WalletBilling` migration is deliberately
**irreversible**: `down()` throws rather than drop monetary records.

`users.tier` and `users.tier_expires_at` still exist for historical records and
wire compatibility, but no longer gate any feature or sale.

## Keys

- `PAYOS_CLIENT_ID`, `PAYOS_API_KEY` and `PAYOS_CHECKSUM_KEY` stay on the
  server.
- The browser only sees the PayOS checkout URL.
- The checksum key also signs the create-link request:
  `amount=…&cancelUrl=…&description=…&orderCode=…&returnUrl=…`.
- The bank transfer description is `CW<order_code>` (wallet top-up), because
  some accounts allow only short descriptions.
