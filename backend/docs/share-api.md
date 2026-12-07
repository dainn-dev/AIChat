# Share-Menu Backend Contract (P3 / DAI-122)

> The backend gate for Phase 3 (Share Menu Extension), mirroring the Phase-4
> keyboard contract (P4-1). One round-trip: a screenshot shared from another app
> is OCR'd on-device (Decision #2), submitted here, persisted, and analyzed.

## Conventions

- **Base:** `/v1/share` (versioned so the share extension can pin a contract).
- **Auth:** requires `Authorization: Bearer <access_token>`. Missing/invalid → `401`.
- **Source tagging:** the analysis is recorded `source: "share"` for analytics
  and cost attribution (clients need not send it; the server sets it).
- **Wallet:** charges the `chat.analyze` SKU (150₫, counted as `screenshot` in
  usage history) — the same price as `POST /screenshots/:id/analyze`. Storing
  the shared conversation is free; the share is one charge. A provider failure
  refunds the charge.
  Insufficient funds → `402 INSUFFICIENT_BALANCE` before provider work.
- **No raw image stored** (retention policy): the client sends OCR text +
  extracted messages; `s3_key` stays NULL.
- **Errors:** common envelope `{ "error": { "code", "message", "details"? } }`
  (400 validation, 400 `CONVERSATION_NOT_APPENDABLE` when `conversation_id`
  is a keyboard-captured conversation, 401 unauthorized, 404
  `CONVERSATION_NOT_FOUND`, 422 `OCR_FAILED` on blank/garbled input,
  402 insufficient wallet balance, 502 provider unavailable). Rejected requests
  create no wallet charge.

## POST /v1/share/analyze

Persist a shared conversation and return its analysis in one call.

Request (identical to `POST /screenshots`):
```json
{
  "ocr_text": "them: hey, fun weekend?\nme: pretty good! you?",
  "extracted_messages": [
    { "sender": "them", "content": "hey, fun weekend?" },
    { "sender": "me", "content": "pretty good! you?" }
  ],
  "platform": "instagram",
  "contact_label": "Alex",
  "conversation_id": "<optional — append to an existing conversation>"
}
```

Response `200`:
```json
{
  "screenshot_id": "…",
  "conversation_id": "…",
  "summary": "…",
  "interest_score": 62,
  "suggested_replies": [ { "tone": "Friendly", "text": "…" } ],
  "red_flags": [],
  "usage": { "replies_used": 0, "replies_limit": null, "screenshots_used": 1, "screenshots_limit": null, "wallet": { "currency": "VND", "balance_vnd": 99900 } }
}
```

- Blank/garbled OCR (no usable text/messages) → `422 OCR_FAILED`; usage is not
  advanced and no wallet charge is made.

## Notes for client devs

- Keyless dev/test runs use the deterministic stub LLM provider, so the contract
  is fully exercisable without an `LLM_API_KEY`; with a key the same endpoint
  calls the real provider — no client change.
- This composes the existing WS-5 ingest + analyze; persistence, wallet
  metering, and the retention policy are shared with `POST /screenshots`, including the
  per-conversation cap: a conversation keeps only its newest 2 000 messages,
  and appending past that drops the oldest (`docs/memory-privacy.md` §3).
