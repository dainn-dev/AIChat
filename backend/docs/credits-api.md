# Prepaid credits API ("gói lượt", payOS VietQR)

> **Historical contract.** Credit purchases have been retired. Use the [wallet billing API](billing-api.md). Existing credit balances are converted by the wallet migration; retain old orders and ledger rows for reconciliation.

Users buy packs of AI credits by bank transfer (VietQR) through [payOS](https://payos.vn). Credits are spent only
after the free daily quota is used up: **1 credit = 1 metered call** (`reply` or `screenshot` metric). Pro is
unchanged (unlimited counts, daily spend cap).

Only the **GitHub build** of the Android app sells credits. Google Play does not allow payments for digital goods
outside Play Billing, so the Play build (`-Paichat.distribution=play`) hides the purchase screen. Credits bought
earlier still work there (they are server-side).

## Metering (`UsageService.reserve`)

1. A slot of today's free quota (atomic conditional increment, as before).
2. Else one credit: `UPDATE credit_balances SET balance = balance - 1 WHERE balance > 0` plus a `consume` ledger
   row, in one statement. `balance >= 0` is a database constraint.
3. Else `429 QUOTA_EXCEEDED`.

If the AI call then fails, `runWithQuota` refunds what it took: the daily slot, or the credit (`refund` row).
A free limit of `0` means credits only. Every `usage` snapshot (`/me`, keyboard, share) now has `credits`.

## Endpoints (bearer auth)

`GET /v1/credits`

```json
{ "balance": 499, "packs": [{ "id": "p500", "credits": 500, "price_vnd": 29000 }], "payments_available": true }
```

`payments_available` is false when the server has no payOS keys in production.

`POST /v1/credits/orders` `{ "pack_id": "p500" }` → `201`

```json
{
  "id": "6f0c…", "order_code": 100001, "pack_id": "p500", "credits": 500, "amount_vnd": 29000,
  "status": "pending", "checkout_url": "https://pay.payos.vn/web/…", "qr_code": "000201…",
  "expires_at": "2026-11-28T10:15:00.000Z", "paid_at": null
}
```

Errors: `400 UNKNOWN_PACK`, `503 PAYMENTS_UNAVAILABLE`, `502` when payOS fails (the order is cancelled).
The app opens `checkout_url` (https only) in the browser; the payOS page shows the QR code and bank-app links.

`GET /v1/credits/orders/:id` → the order (owner-scoped, `404 ORDER_NOT_FOUND` otherwise). A `pending` order is
re-checked with payOS (`GET /v2/payment-requests/{orderCode}`) on every call, so a missed webhook is recovered
when the app polls. Status: `pending | paid | cancelled | expired`.

## payOS callbacks (public)

- `POST /v1/payments/payos/webhook`: register this URL in the payOS dashboard. The body's `data` is verified
  with HMAC-SHA256 over its keys sorted alphabetically (`key=value&…`) using `PAYOS_CHECKSUM_KEY`. Unsigned,
  failed (`code != "00"`), unknown-order (payOS's URL check sends `orderCode: 123`) and underpaid notifications
  are ignored. Always answers `200 { "success": true }`.
- `GET /v1/payments/return`, `GET /v1/payments/cancel`: small pages payOS redirects the browser to.

Crediting (`PaymentsService.markPaid`) locks the order row, requires `amount >= amount_vnd`, marks it paid and
adds the credits in one transaction. A partial unique index allows one `purchase` ledger row per order, so a
webhook retry plus a poll credits once. Paid after the order expired or was cancelled still credits (the money
arrived).

## Configuration

| Env | Default | |
|---|---|---|
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY` | unset | all three → payOS; unset → `stub` (dev/test) or disabled (production) |
| `PAYOS_BASE_URL` | `https://api-merchant.payos.vn` | |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | builds the default return/cancel URLs |
| `PAYMENTS_RETURN_URL`, `PAYMENTS_CANCEL_URL` | `${PUBLIC_BASE_URL}/v1/payments/return` / `cancel` | |
| `PAYMENTS_ORDER_TTL_MINUTES` | `15` | payOS `expiredAt` |
| `CREDIT_PACKS` | `p500=500:29000,p2000=2000:99000` | `id=credits:priceVnd`, comma-separated; malformed → boot error |

The stub provider verifies webhooks exactly like payOS with the fixed key `stub-checksum-key`
(`test/credits.e2e-spec.ts`).

**Before going live:** create a payOS sandbox/real channel, set the keys, register the webhook URL, and run one
real 2,000-5,000 VND test purchase end to end. The signing follows payOS's published rules but has only been
tested against our own implementation, not against payOS itself.

## Operations

- Grant credits by hand: `npm run credits:grant -- --email a@b.com --credits 100 [--note "beta"]` (`admin` row).
- Tables: `credit_balances`, `credit_ledger` (purchase / consume / refund / admin), `payment_orders`
  (`user_id` is SET NULL on account deletion so payment records are kept).
