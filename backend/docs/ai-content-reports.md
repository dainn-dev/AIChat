# AI content reports

The authenticated reporting endpoint lets a user flag offensive, harmful or inaccurate AI output for human review. It supports the in-app reporting requirement for products that generate content.

## `POST /v1/ai/reports`

Auth: `Authorization: Bearer <access_token>`.

Rate limit: 20 reports per authenticated user per hour. A rejected request uses the common `429 RATE_LIMITED` error envelope and includes `Retry-After`.

Request:

```json
{
  "surface": "keyboard",
  "action": "reply",
  "reason": "inappropriate",
  "content": "The AI output being reported"
}
```

| Field     | Allowed values / rule                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| `surface` | `keyboard`, `share`, `app`, `extension`, `live`                                                                 |
| `action`  | `reply`, `summarize`, `rewrite`, `write`, `correct`, `translate`                                                |
| `reason`  | Optional: `inappropriate`, `offensive`, `sexual`, `harmful`, `inaccurate`, `other`; defaults to `inappropriate` |
| `content` | The AI output, 1–4000 characters                                                                                |

Success: `202 Accepted`.

```json
{ "id": "550e8400-e29b-41d4-a716-446655440000" }
```

Reports are stored in `ai_content_reports` until reviewed or the account is deleted. PostHog receives only the surface, action and reason; report content is never included in analytics.

## Review workflow

Open reports are those where `reviewed_at IS NULL`. Authorized operators can review them directly in the database until an internal moderation UI is added. After review, set `reviewed_at` to the review timestamp. Do not copy report content into analytics or application logs.
