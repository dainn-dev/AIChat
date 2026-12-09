# Browser extension API (`/v1/ext/*`, `/v1/live/*`)

Contract between the Chippi Assistant browser extension and the backend.

The extension holds no provider URL, model name or API key. It sends the text,
and the server does the rest:

1. builds the prompt (`src/extension/ext-prompts.ts`);
2. picks the configured backend model;
3. charges the price-book price for the operation and text length;
4. calls the provider and refunds the charge if it fails;
5. returns only the answer.

The extension has no own-API-key mode: every AI and speech call goes through
these endpoints and is charged to the wallet.

Errors carry stable codes and never name the provider or model.

All endpoints need `Authorization: Bearer <access token>` and return `200`.
The extension gets its session from the portal's `/connect-extension` page
(`account-api.md`, "Connecting the extension").
Unknown body fields are rejected with `400` (global `ValidationPipe`).

## Wallet prices and metering

There are no plan-based feature gates, daily quotas or monthly speech limits.
All signed-in users can use the endpoints below; each successful action is
charged from the wallet at the price-book price (`GET /v1/billing/config`;
full table in `billing-api.md`). The charge is made before provider work and
refunded exactly if the provider fails or returns an unusable answer.

| Endpoint | SKU | Price |
|---|---|---|
| `/v1/ext/translate` (click or auto) | `translate.message` | 20₫ + 7₫ / 100 chars of `text` |
| `/v1/ext/draft` `translate` | `translate.message` | 20₫ + 7₫ / 100 chars |
| `/v1/ext/draft` improve / shorten / proofread, `/v1/ext/tone` | `write.edit` | 20₫ + 7₫ / 100 chars |
| `/v1/ext/draft` `expand` | `write.expand` | 20₫ + 10₫ / 100 chars |
| `/v1/ext/reply` | `reply.suggest` | 50₫ + 10₫ / 1,000 chars of conversation |
| `/v1/live/translate` | `live.subtitle_line` | 30₫ |
| `/v1/live/summary` | `live.summary` | 60₫ + 15₫ / 1,000 chars of `dialogue` |
| `/v1/live/suggest` | `live.suggest` | 60₫ + 8₫ / 1,000 chars of question + recent + context + draft |
| `/v1/live/hints` | `live.hints` | 40₫ + 8₫ / 1,000 chars of question + recent + context; silent = 0₫ |
| `/v1/live/review` | `live.review` | 400₫ |
| `/v1/live/vision` | `live.vision` | 150₫ |
| `/v1/stt/stream` | `speech.translate` / `speech.transcribe` | 2₫/s transcription; 3₫/s one-way or two-way translation; Deepgram translation is included in the session charge |

Every request first holds a conservative maximum from input length and the
endpoint output cap, then settles the measured token/image/audio formula from
the active database price version. The final charge never exceeds the hold;
provider errors and silent hints release it without a charge ledger row.
`GET /me` and metered responses expose `wallet.balance_vnd`, optional
`last_charge_vnd`, and a `metrics` map with `{ used, limit: null, period }`;
`used` is historical activity, not a quota.

An insufficient balance returns HTTP `402 INSUFFICIENT_BALANCE`, including
`metric`, `units`, `required_vnd` and `balance_vnd` in `details`.

Backend model configuration may still select a model based on a legacy JWT tier
for compatibility, but the tier does not determine access or prices.

## Chat tools (`/v1/ext/*`)

Every call is charged its SKU price (table above), sized by the characters
sent. The charge is refunded if the call fails, including when the model
returns no usable answer.

### `POST /v1/ext/translate`

```json
{ "text": "Hi, thanks for deploying today.", "lang": "vi", "auto": false }
```

- `text`: 1–8000 chars, no NUL.
- `lang`: one of `vi en ja ko zh fr de es pt ru th id`.
- `auto`: `true` when sent by auto-translate rather than a click. It has the
  same wallet price and access rules as a user-triggered translation.

### `POST /v1/ext/draft`

```json
{ "text": "can u send me file", "action": "improve" }
```

- `action`: one of `improve`, `shorten`, `expand`, `proofread`, `translate`.
- `lang`: required when `action` is `translate` (otherwise `400`); ignored by
  the other actions.

### `POST /v1/ext/tone`

```json
{ "text": "send me the file", "tone": "Professional" }
```

- `tone`: one of `Friendly`, `Casual`, `Professional`, `Formal`, `Funny`,
  `Flirty`, `Mature`.

### `POST /v1/ext/reply`

```json
{ "conversation": [{ "sender": "them", "content": "Free tonight?" }], "tone": "Casual" }
```

- `conversation`: 1–20 messages.
  - `sender`: `me` or `them`.
  - `content`: 1–4000 chars.
- The server does not store the conversation.

### Response

```json
{ "texts": ["Xin chào, cảm ơn bạn đã deploy hôm nay."], "usage": { "...": "UsageSummary" } }
```

`texts` holds one item, except for `reply`, which returns up to 3 suggestions.

`usage` is the live usage snapshot after the call (the same shape as
`GET /me`). It includes `wallet: { currency: "VND", balance_vnd }`. Its
`metrics` map has `{ used, limit: null, period }` for every metric. `used` is historical activity, not a quota; daily and monthly periods
are retained only to group history (monthly metrics use the first UTC day).

## Live sessions (`/v1/live/*`)

These endpoints serve subtitles, the copilot, summaries, reviews and screen
reading during a captured tab or meeting. Language fields take BCP 47 codes
(`vi`, `en-US`, `zh-Hant`). `from` and `spoken` also accept `auto`.

| Endpoint | Access | Wallet charge (usage metric) |
|---|---|---|
| `translate` | all signed-in users | `live.subtitle_line` (`assist`) |
| `summary` | all signed-in users | `live.summary` (`assist`) |
| `suggest`, `hints`, `review` | all signed-in users | `live.suggest` / `live.hints` / `live.review` (`copilot`) |
| `vision` | all signed-in users | `live.vision` (`vision`) |

As with the chat tools, a call that fails, or that returns `AI_BAD_OUTPUT`,
is refunded.

### `POST /v1/live/translate`

Translates one subtitle line.

```json
{ "text": "Deploy is done", "from": "auto", "to": "vi", "two_way": false,
  "terms": [{ "source": "Deploy", "target": "Triển khai" }] }
```

- `text`: 1–2000 chars.
- `two_way: true` means the text is in `from` or `to`. It is translated into
  the other one.
- `terms` is an optional glossary of up to 50 pairs, each side up to 100 chars.

Response: `{ "text": "…" }`, with no usage snapshot (this endpoint is called
often).

### `POST /v1/live/summary`

Summarizes a session into key points.

```json
{ "dialogue": "Others: …\nMe: …\nScreen: …", "language": "vi" }
```

- `dialogue`: labelled lines, up to 120 000 chars. Long dialogue is
  summarized in 16k-char parts, then the parts are merged.

Response: `{ "text", "usage" }`. The text is plain, with a lead sentence and
`- ` points.

### `POST /v1/live/suggest`

Suggests what the user could say next.

```json
{ "preset": "meeting", "suggestion_type": "both", "spoken": "en", "reading": "vi",
  "question": "Can you own the rollout?", "recent": "Others: …", "context": "[BRIEF] …",
  "draft": "optional notes" }
```

| Field | Values |
|---|---|
| `preset` | `meeting` (docs `[BRIEF]`, `[AGENDA]`) or `interview` (`[SUMMARY]`, `[STORY]`, `[CV]`, `[JD]`) |
| `suggestion_type` | `target` (spoken language), `translation` (`reading`) or `both` |
| `question`, `draft` | up to 4000 chars each |
| `recent` | up to 8000 chars |
| `context` | up to 12 000 chars of excerpts. The client picks them from the user's documents; documents stay on the device. |

Response: `{ "suggestions": [{ "target", "translation" }], "usage" }`.

### `POST /v1/live/hints` (server-sent events)

Streams talking points while the other side is still speaking. The body is
the same as `suggest` without `draft`.

On success the response is `200 text/event-stream`, one JSON object per
`data:` line:

```
data: {"delta":"- Yes, "}
data: {"delta":"I can own it"}
data: {"done":true,"silent":false}
```

- `silent: true` means the remark was not aimed at the user (meeting preset).
  No deltas were sent and the call is not counted.
- Errors before the stream opens (401, 403, 429, 402, 400) are ordinary JSON
  envelopes with their status.
- A failure after the stream opens arrives as `data: {"error":{"code","message"}}`,
  and then the stream closes.
- Closing the connection aborts the upstream call.

### `POST /v1/live/review`

Produces meeting minutes or a scored interview review.

```json
{ "preset": "interview", "dialogue": "Interviewer: …\nCandidate: …", "has_mic": true, "language": "vi" }
```

- `dialogue`: up to 120 000 chars. Only the latest 16 000 chars of whole lines
  are reviewed.

Response: `{ "review", "usage" }`. `review` is one of:

- `{ "kind": "minutes", "overall", "decisions": [], "action_items": [{ "task", "owner", "due" }], "open_questions": [] }`
- `{ "kind": "scored", "overall", "questions": [{ "question", "answer_summary", "score": 1-5 | null, "feedback", "stronger_answer" }], "practice": [] }`

`score` is `null` when `has_mic` is false.

### `POST /v1/live/vision`

Reads one screen frame.

```json
{ "image": "data:image/jpeg;base64,…", "language": "vi" }
```

- `image`: a JPEG, PNG or WebP data URL, up to ~2.8 MB. The server accepts
  JSON bodies up to 4 MB.

Response: `{ "text", "usage" }`. `text` is `""` when the frame has nothing to
read (no slide, diagram, chart, code or document). The image goes to
`LLM_VISION_MODEL` if that is set, otherwise to the configured text model.

## Speech relay (`/v1/stt/stream`, WebSocket)

Server setup: `STT_PROVIDER=soniox` requires `SONIOX_API_KEY`;
`STT_PROVIDER=deepgram` requires `DEEPGRAM_API_KEY`. The backend refuses to
start if the selected vendor's key is missing. If the provider is unset, it
selects Soniox first, then Deepgram, based on which vendor-specific key is
present. With neither key, or with `STT_PROVIDER=stub`, it uses the keyless
stub. Before upgrading, move any legacy `STT_API_KEY` to the appropriate
vendor variable and unset it; a non-blank `STT_API_KEY` is rejected.

Streams microphone or tab audio and returns transcripts and translations.
The provider, its key and its model stay on the server. Seconds are metered
in `stt_seconds` (monthly) from the audio actually received.

### Connect and start

Open `wss://<api host>/v1/stt/stream`. Within 5 s, send one text frame:

```json
{ "type": "start", "token": "<access token>", "mode": "translate", "from": "auto", "to": "vi",
  "two_way": false, "terms": ["Kafka"], "translation_terms": [{ "source": "deploy", "target": "triển khai" }],
  "endpoint_delay_ms": 2000 }
```

- `token`: the access token. Browsers cannot set headers on a WebSocket.
- `mode`: `transcribe` disables translation and bills `speech.transcribe`;
  `translate` bills the translated-speech session. Omitted defaults to `translate`
  for older clients.
- `from`, `to`, `two_way`: as in `POST /v1/live/translate`.
- `terms`: up to 100 words to recognize, each up to 100 chars.
- `translation_terms`: a glossary of up to 50 pairs.
- `endpoint_delay_ms`: the silence that ends an utterance, 500–5000 ms.

The server answers
`{"type":"ready","remaining_seconds":1785,"translation_mode":"running"}`:

- `remaining_seconds`: always `null` with wallet billing; there is no monthly
  speech quota. Audio time is charged as it is received.
- `translation_mode` says how translations arrive, which depends on the
  server's provider:
  - `running`: originals come in pieces, and translations as running text
    without `ref`.
  - `by_ref`: each original is a whole utterance, and its translation follows
    under the same `ref`.

### Audio

After `ready`, send binary frames of 16 kHz mono signed 16-bit little-endian
PCM (32 000 bytes a second). 100 ms frames (3200 bytes) work well. A frame may
be up to 64 kB.

Other text frames:

- `{"type":"keepalive"}` during long silences.
- `{"type":"stop"}` to end the stream.

### Events (text frames, JSON)

| Event | Meaning |
|---|---|
| `{"type":"provisional","text"}` | Unfinished text of the current utterance. `""` clears it. |
| `{"type":"original","ref","text","language","speaker"}` | A finished piece of transcript. `language` and `speaker` may be `null`. |
| `{"type":"translation","ref","text"}` | The translation of original `ref`. |
| `{"type":"translation","text"}` | The next piece of a running translation (no `ref`). Append it. |
| `{"type":"translation","ref","text":"","error"}` | The translation of `ref` failed. `error` is `TRANSLATION_FAILED` or `INSUFFICIENT_BALANCE`. |
| `{"type":"endpoint"}` | The speaker paused: the utterance is complete. |
| `{"type":"done","used_seconds"}` | Sent after `stop`, once everything was delivered. The socket then closes with 1000. |
| `{"type":"error","code","message"}` | Sent before the socket closes with an error code (below). It is also sent once, without closing, when a subtitle translation has insufficient wallet balance. |

Handle both translation forms; `translation_mode` in `ready` says which one
this stream uses.

### Close codes

| Code | `error.code` | What to do |
|---|---|---|
| 1000 | – | Normal end, after `done`. |
| 1001 | `SERVER_SHUTDOWN` | Reconnect. |
| 4000 | `BAD_REQUEST` | Fix the start message. Audio sent before `start` also gets this. |
| 4001 | `UNAUTHORIZED` | Refresh the token, then reconnect. |
| 4008 | `START_TIMEOUT` | No `start` within 5 s. |
| 4009 | `TOO_MANY_STREAMS` | At most 2 streams per user (tab + mic). |
| 4402 | `INSUFFICIENT_BALANCE` | The wallet cannot afford one speech second. Offer a wallet top-up. |
| 4429 | `QUOTA_EXCEEDED` | Deprecated compatibility code from pre-wallet servers. |
| 4502 | `STT_UNAVAILABLE` | Provider or metering failure. Reconnect with backoff. |

The meter reserves 15 seconds before forwarding audio. When a full block is no
longer affordable, it reserves one final shorter block equal to the number of
whole seconds the wallet can afford. Once that paid boundary is reached it
sends `INSUFFICIENT_BALANCE`, then `done`, then closes normally with 1000.
Unused reserved seconds are refunded exactly when the socket closes, however it
closes. A database metering failure is `STT_UNAVAILABLE`, never free streaming.

## Errors

All errors use the envelope `{ "error": { "code", "message", "details?" } }`.

| Status | Code | When | `details` |
|---|---|---|---|
| 400 | `BAD_REQUEST` | Invalid or unknown field, or `lang` missing for a draft translate | `{ fields }` |
| 401 | `UNAUTHORIZED` | Missing or expired token | |
| 402 | `INSUFFICIENT_BALANCE` | Wallet cannot cover the request's price | `{ metric, units, required_vnd, balance_vnd }` |
| 429 | `RATE_LIMITED` | Account/auth request-rate protection (not a wallet or usage limit) | `{ retry_after_seconds }` |
| 502 | `AI_BAD_OUTPUT` | The model returned reasoning, a cut-off or an empty answer. The charge was refunded, so retry. | |
| 502 | `UPSTREAM_ERROR` | Provider failure; the charge was refunded (no provider details) | |

The extension should show a wallet top-up action for
`INSUFFICIENT_BALANCE`. It may retain compatibility handling for old servers'
`UPGRADE_REQUIRED`, `QUOTA_EXCEEDED` and `SPEND_CAP_EXCEEDED`, but current
servers do not emit those for these endpoints.

## Privacy

- Chat text, transcripts, excerpts and screen frames are used only to build
  the prompt. They are not stored.
- Audio is relayed to the speech provider as it arrives. It is not stored or
  logged.
- The request log keeps type, source (`extension`), model, token counts,
  latency and status. It never keeps the text.
