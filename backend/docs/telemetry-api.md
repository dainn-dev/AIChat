# Telemetry API (Android app)

Anonymous app telemetry from the Android keyboard: whether the chat reader could read each chat app, failed AI
calls, and crashes. It exists to find broken chat-app parsers and crash causes. The backend forwards events to
PostHog (and crashes to Sentry); nothing is stored in our database.

## Consent and privacy

- The app sends telemetry only while **both** "Trợ lý AI" (`aichat_ai__enabled`, off by default) and
  "Gửi báo cáo ẩn danh" (`aichat_telemetry__enabled`, on by default) are on. Turning the reports switch or the AI
  off drops the queued events, the saved crash reports and the install id.
- Events carry a random `install_id` (UUID made on the device, reset when reports are turned off), never the
  account id. The request is authenticated only to keep anonymous internet traffic out; the controller does not
  read the user, and PostHog events are sent with `$process_person_profile: false`.
- **No free text.** Every field is an enum, a bounded number, or a code identifier pattern. In particular:
  - the chat app is one of the known messengers or `other`, never another app's package name;
  - crash reports carry exception **class names** and stack **frames** only. Exception messages are never read
    on the device, because they can quote user text.
- Release builds are R8-minified, so crash frames are obfuscated (`a.b.c(SourceFile:3)`). Keep each release's
  `app/build/outputs/mapping/release/mapping.txt` to read them (or upload it to Sentry).

## `POST /v1/telemetry/events`

Auth: `Authorization: Bearer <access_token>`. Signed out, the app does not send.

```json
{
  "install_id": "3f1c2b9e-8d7a-4c6b-9e5f-1a2b3c4d5e6f",
  "app_version": "0.8.5",
  "sdk_int": 34,
  "events": [
    { "name": "capture", "at": 1764345600000, "app": "zalo", "result": "found", "messages": 12 },
    { "name": "ai_error", "at": 1764345600000, "action": "reply", "error": "upstream", "status": 502 },
    {
      "name": "crash",
      "at": 1764345600000,
      "exceptions": ["java.lang.IllegalStateException", "java.io.IOException"],
      "frames": ["com.aichat.keyboard.ai.AiAssistController.apply(AiAssistController.kt:539)"],
      "thread": "main"
    }
  ]
}
```

| Field | Rule |
|---|---|
| `install_id` | UUID |
| `app_version` | `[0-9A-Za-z.+_-]{1,40}` |
| `sdk_int` | integer 1-1000 |
| `events` | 1-50 items |
| `name` | `capture` \| `ai_error` \| `crash` |
| `at` | optional, client epoch ms |
| `app` (capture) | `messenger` \| `zalo` \| `whatsapp` \| `gmail` \| `google_chat` \| `other` \| `unknown` (nothing read) |
| `result` (capture) | `found` \| `nothing_found` \| `unsupported_app` \| `not_enabled` \| `not_connected` \| `failed` |
| `messages` (capture) | optional, 0-1000, only with `found` |
| `action` (ai_error) | `reply` \| `summarize` \| `rewrite` \| `write` \| `correct` \| `translate` \| `chat` |
| `error` (ai_error) | `network` \| `timeout` \| `unauthorized` \| `quota` \| `spend_cap` \| `validation` \| `upstream` \| `empty` \| `unknown` |
| `status` (ai_error) | optional HTTP status 100-599 |
| `exceptions` (crash) | 1-5 JVM class names, outermost first |
| `frames` (crash) | 0-40 frames `pkg.Cls.method(File.kt:12)`, `(Native Method)`, `(Unknown Source[:n])`, top first |
| `thread` (crash) | `main` \| `other` |

Unknown fields or values → `400` (the global `ValidationPipe` rejects them). An event missing the fields its
`name` needs (`capture`: `app` + `result`; `ai_error`: `action` + `error`; `crash`: `exceptions`) is dropped.

Response `202`: `{ "accepted": 3, "dropped": 0 }`.

PostHog event names are `app_capture`, `app_ai_error` and `app_crash`, with `app_version`, `sdk_int`,
`platform: "android"` and `client_at` added.

## App behaviour (`com.aichat.keyboard.telemetry`)

- `capture`: one per chat-reader read (`AccessibilityConversationProvider`). The clipboard fallback is not
  reported.
- `ai_error`: one per failed backend call in the AI panel, or `empty` when a reply call returned no usable reply.
- `crash`: saved on disk by the uncaught-exception handler (at most 3), sent about 10 s after the next start.
- Events are batched in memory (at most 200, oldest dropped) and sent about a minute after the first one, or at
  once when 50 are waiting. Network and 5xx failures are retried with the next batch; other failures drop the
  batch.
