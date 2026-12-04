# Billing API (phase 4: prepaid plans through PayOS)

Paid plans (`plus`, `pro`, `max`) are **prepaid** for a fixed period and paid by
bank transfer (VietQR) through [PayOS](https://payos.vn/docs/api/). Nothing
renews by itself. The web portal (`web/`, `/billing`) is the only client today.

Errors use the usual envelope `{ "error": { "code", "message", "details?" } }`.

## Plans and periods

| Period  | Adds     |
| ------- | -------- |
| `month` | 30 days  |
| `year`  | 365 days |

Prices are VND, set by `BILLING_PRICE_<TIER>_<PERIOD>` (`off` = not sold). The
defaults in `configuration.ts` are **placeholders**. The server is the only
source of prices: the client sends a plan and a period, never an amount.

`users.tier_expires_at` holds the end of a paid plan. `NULL` on a paid tier
means no end date (plans granted by hand, and every paid user from before the
`Billing` migration).

What a confirmed payment does (`planAfterPurchase`, `src/billing/plan-term.ts`):

- **Same plan, still running:** the days are added to its end date.
- **Another plan, still running:** the time left is converted at the two plans'
  monthly prices into days of the new plan, then the new days are added. So an
  upgrade gets fewer extra days, and nothing paid is lost.
- **Free, or a lapsed plan:** the days start now.

`POST /checkout` refuses a smaller plan while a bigger one runs
(`409 PLAN_DOWNGRADE`) and any purchase on a plan with no end date
(`409 PLAN_NOT_RENEWABLE`).

A lapsed plan goes back to `free`:

- through an hourly sweep;
- on every token issue or refresh;
- on `GET /me` and `GET /v1/billing`.

An access token issued before that keeps the old tier until it expires
(`JWT_ACCESS_TTL`, 15 min by default). The same delay applies when a payment
changes the tier. The portal refreshes its session right after a payment;
other clients get the new tier at their next refresh.

## Endpoints

### `GET /v1/billing/plans` (public)

```json
{
  "currency": "VND",
  "enabled": true,
  "plans": [{ "tier": "plus", "period": "month", "days": 30, "amount": 99000 }]
}
```

`enabled` is false when the PayOS keys are not set.

### `GET /v1/billing` (Bearer)

The current plan and the last 20 orders:

```json
{
  "tier": "plus",
  "tier_expires_at": "2027-01-03T04:53:21.000Z",
  "orders": [Order]
}
```

`Order`:

```json
{
  "order_code": 100003,
  "tier": "plus",
  "period": "month",
  "days": 30,
  "amount": 99000,
  "status": "pending | paid | cancelled | expired",
  "created_at": "…",
  "paid_at": "… | null",
  "plan_expires_at": "… | null",
  "checkout_url": "https://pay.payos.vn/… | null"
}
```

- `checkout_url` is set only while the link can still be paid.
- A `pending` order whose link has lapsed reads `expired`. A late payment is
  still applied.

### `POST /v1/billing/checkout` (Bearer)

Body: `{ "tier": "plus" | "pro" | "max", "period": "month" | "year" }`.
Response `201`: `{ "order_code": 100003, "checkout_url": "https://…" }`.
The client sends the browser to `checkout_url`.

- A pending link for the same plan and price that stays payable for at least
  2 more minutes is returned again; no new link is created.
- PayOS sends the browser back to `PORTAL_URL/billing/orders/<order_code>`,
  both after paying and after cancelling. Its query parameters are not
  trusted; the status comes from the backend.

| Status | `error.code`             | When                                              |
| ------ | ------------------------ | ------------------------------------------------- |
| 400    | `PLAN_NOT_SOLD`          | That plan or period has no price                  |
| 400    | `BAD_REQUEST`            | Invalid body                                      |
| 409    | `PLAN_DOWNGRADE`         | A bigger plan is still running (`details.tier_expires_at`) |
| 409    | `PLAN_NOT_RENEWABLE`     | The current plan has no end date                  |
| 429    | `TOO_MANY_CHECKOUTS`     | More than 10 checkouts in an hour                 |
| 502    | `PAYMENT_PROVIDER_ERROR` | PayOS refused or did not answer (the order is cancelled) |
| 503    | `BILLING_UNAVAILABLE`    | PayOS keys not set                                |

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
- **Fulfilment:** idempotent. It runs in one transaction with the order and
  user rows locked (`FOR UPDATE`).
  - It marks the order `paid` and stores the bank `reference`.
  - It applies the plan, then emails a receipt (best effort).
  - A repeated event changes nothing.
  - A payment below the order amount is logged and not applied.

Register the URL in the PayOS dashboard, or once with PayOS
`POST /confirm-webhook { "webhookUrl" }`.

## Data

`payment_orders` has one row per checkout:

- `order_code` comes from `payment_order_code_seq`, starting at 100001.
- It records the plan, period, days, amount, status, PayOS link id and URL,
  link expiry, bank reference, `paid_at` and the plan end the payment produced.
- It holds no name, email or bank details of the payer.

When an account is deleted, its orders stay as accounting records with
`user_id` set to `NULL` (`ON DELETE SET NULL`).

## Keys

- `PAYOS_CLIENT_ID`, `PAYOS_API_KEY` and `PAYOS_CHECKSUM_KEY` stay on the
  server.
- The browser only sees the PayOS checkout URL.
- The checksum key also signs the create-link request:
  `amount=…&cancelUrl=…&description=…&orderCode=…&returnUrl=…`.
- The bank transfer description is `CP<order_code>`, because some accounts
  allow only 9 characters.
