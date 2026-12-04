# Browser extension API (`/v1/ext/*`, `/v1/live/*`)

Contract between the Chippi Assistant browser extension and the backend.

The extension holds no provider URL, model name or API key. It sends the text,
and the server does the rest:

1. builds the prompt (`src/extension/ext-prompts.ts`);
2. picks the model for the user's plan (`LLM_MODEL_<TIER>`);
3. meters the `assist` quota;
4. returns only the answer.

Errors carry stable codes and never name the provider or model.

All endpoints need `Authorization: Bearer <access token>` and return `200`.
The extension gets its session from the portal's `/connect-extension` page
(`account-api.md`, "Connecting the extension").
Unknown body fields are rejected with `400` (global `ValidationPipe`).

## Plans

| | Free | Plus | Pro | Max |
|---|---|---|---|---|
| Assist calls / day (`assist`) | 30 | 500 | unlimited* | unlimited* |
| Auto-translate (`auto: true`) | – | ✓ | ✓ | ✓ |
| Copilot calls / day (`copilot`) | – | 1000 | unlimited* | unlimited* |
| Vision reads / day (`vision`) | – | 20 | 200 | 500 |
| Speech-to-text / month (`stt_seconds`) | 30 min | 10 h | 40 h | 100 h |
| Voice translate | – | – | ✓ | ✓ |
| Own API key (`byo_key`) | – | – | – | ✓ |
| Daily spend cap | $1 | $5 | $20 | $50 |

\* Bounded by the daily spend cap. Spend is the token cost of each call, priced
with `LLM_PRICES`.

Every limit can be overridden with `USAGE_<TIER>_<LIMIT>` (see `.env.example`).
Features per plan are defined in `src/common/plans.ts`. Server
text-to-speech (`tts_chars`) comes in a later phase; its metric and limits
already exist.

## Chat tools (`/v1/ext/*`)

Every call spends 1 `assist` unit. The unit is refunded if the call fails,
including when the model returns no usable answer.

### `POST /v1/ext/translate`

```json
{ "text": "Hi, thanks for deploying today.", "lang": "vi", "auto": false }
```

- `text`: 1–8000 chars, no NUL.
- `lang`: one of `vi en ja ko zh fr de es pt ru th id`.
- `auto`: `true` when sent by auto-translate rather than a click. It needs a
  plan with `auto_translate`. Without one the call fails with
  `403 UPGRADE_REQUIRED` before any quota is spent.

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
`GET /me`). Its `metrics` map has `{ used, limit, period }` for every metric:

- `limit: null` means unlimited.
- `period` is `day` or `month`. Monthly metrics reset on the 1st (UTC).

## Live sessions (`/v1/live/*`)

These endpoints serve subtitles, the copilot, summaries, reviews and screen
reading during a captured tab or meeting. Language fields take BCP 47 codes
(`vi`, `en-US`, `zh-Hant`). `from` and `spoken` also accept `auto`.

| Endpoint | Plan | Metered as |
|---|---|---|
| `translate` | all | not counted; bounded by the spend cap |
| `summary` | all | 1 `assist` |
| `suggest`, `hints`, `review` | `copilot` (Plus+) | 1 `copilot` |
| `vision` | `vision` (Plus+) | 1 `vision` |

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
`LLM_VISION_MODEL` if that is set, otherwise to the plan's model.

## Speech relay (`/v1/stt/stream`, WebSocket)

Streams microphone or tab audio and returns transcripts and translations.
The provider, its key and its model stay on the server. Seconds are metered
in `stt_seconds` (monthly) from the audio actually received.

### Connect and start

Open `wss://<api host>/v1/stt/stream`. Within 5 s, send one text frame:

```json
{ "type": "start", "token": "<access token>", "from": "auto", "to": "vi",
  "two_way": false, "terms": ["Kafka"], "translation_terms": [{ "source": "deploy", "target": "triển khai" }],
  "endpoint_delay_ms": 2000 }
```

- `token`: the access token. Browsers cannot set headers on a WebSocket.
- `from`, `to`, `two_way`: as in `POST /v1/live/translate`.
- `terms`: up to 100 words to recognize, each up to 100 chars.
- `translation_terms`: a glossary of up to 50 pairs.
- `endpoint_delay_ms`: the silence that ends an utterance, 500–5000 ms.

The server answers
`{"type":"ready","remaining_seconds":1785,"translation_mode":"running"}`:

- `remaining_seconds`: the seconds left this month, or `null` when the plan is
  unlimited.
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
| `{"type":"translation","ref","text":"","error"}` | The translation of `ref` failed. `error` is `TRANSLATION_FAILED` or `SPEND_CAP_EXCEEDED`. |
| `{"type":"endpoint"}` | The speaker paused: the utterance is complete. |
| `{"type":"done","used_seconds"}` | Sent after `stop`, once everything was delivered. The socket then closes with 1000. |
| `{"type":"error","code","message"}` | Sent before the socket closes with an error code (below). It is also sent once, without closing, for `SPEND_CAP_EXCEEDED`. |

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
| 4429 | `QUOTA_EXCEEDED` | No speech seconds left this month. Offer an upgrade. |
| 4502 | `STT_UNAVAILABLE` | Provider failure. Reconnect with backoff. |

When the month runs out mid-stream, the server sends `QUOTA_EXCEEDED`, then
`done`, then closes with 1000. Seconds that were reserved but not streamed are
refunded when the socket closes, however it closes.

## Errors

All errors use the envelope `{ "error": { "code", "message", "details?" } }`.

| Status | Code | When | `details` |
|---|---|---|---|
| 400 | `BAD_REQUEST` | Invalid or unknown field, or `lang` missing for a draft translate | `{ fields }` |
| 401 | `UNAUTHORIZED` | Missing or expired token | |
| 402 | `SPEND_CAP_EXCEEDED` | Daily spend cap reached | |
| 403 | `UPGRADE_REQUIRED` | The plan lacks the feature | `{ feature, required_tier }` |
| 429 | `QUOTA_EXCEEDED` | Daily or monthly limit reached | `{ metric, limit, scope: daily\|monthly }` |
| 502 | `AI_BAD_OUTPUT` | The model returned reasoning, a cut-off or an empty answer. The unit was refunded, so retry. | |
| 502 | `UPSTREAM_ERROR` | Provider failure (no provider details) | |

The extension should show an upgrade prompt on `UPGRADE_REQUIRED`,
`QUOTA_EXCEEDED` and `SPEND_CAP_EXCEEDED`.

## Privacy

- Chat text, transcripts, excerpts and screen frames are used only to build
  the prompt. They are not stored.
- Audio is relayed to the speech provider as it arrives. It is not stored or
  logged.
- The request log keeps type, source (`extension`), model, token counts,
  latency and status. It never keeps the text.
