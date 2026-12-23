# Provisioning API

Service-to-service API for creating tenants without a browser session and without sending any email. It is protected by a single master key and is separate from user sessions, CSRF tokens, Service API tokens (`wlz_st_...`) and MCP tokens (`wlz_at_...`).

Base path: `/api/v1/admin/provisioning`

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `WORKLENZ_PROVISIONING_API_KEY` | _(empty)_ | Master key. **Unset or empty disables the API: every route under the prefix answers `503`.** Generate one with `openssl rand -hex 32`. It must not start with `wlz_st_` or `wlz_at_` (those prefixes are reserved for token auth). |
| `WORKLENZ_PROVISIONING_RATE_LIMIT_PER_MINUTE` | `30` | Per-IP request limit for the prefix. Failed authentication attempts count. Exceeding it answers `429`. |
| `WEBHOOK_ALLOW_LOCAL_URLS` | `false` | Same switch as for regular webhooks: localhost/private webhook targets are rejected unless it is `true`. |
| `ENCRYPTION_KEY` | – | Required to store the webhook secret (already required for webhooks). |

The key is never logged and never echoed back. Rotate it by changing the variable and restarting the backend.

## Authentication

Primary: `Authorization: Bearer <key>`.

Alternative for clients that cannot send a Bearer header: `X-Provisioning-Key: <key>` (the Bearer header wins when both are present).

The key is compared through `crypto.timingSafeEqual` over SHA-256 digests.

| Situation | Status |
| --- | --- |
| `WORKLENZ_PROVISIONING_API_KEY` unset or empty | `503` |
| Per-IP rate limit exceeded | `429` |
| Missing or wrong key | `401` |
| `wlz_st_` / `wlz_at_` token in `Authorization` | `403` (the prefix is not on the MCP route allowlist) |
| Session cookie only | `401` (cookies are ignored; no session is created) |

The router is mounted in `src/app.ts` right after `mcpBearerAuth` and before the session, CSRF and `isLoggedIn` middleware. Non-browser clients therefore need no CSRF token. A malformed JSON body is rejected by the global body parser (`400`) before the key is checked.

## `POST /api/v1/admin/provisioning/workspaces`

Creates, in one database transaction: the owner account, the organization (license `SELF_HOSTED`), the team with its four default roles, the owner team membership, the initial project and, optionally, a team-level webhook. The owner has no password hash, so the account cannot sign in with a password, and `setup_completed` is set so no setup wizard is offered.

### Request

```json
{
  "idempotency_key": "tenant-8f1c2a7e-0001",
  "name": "Acme Inc",
  "owner": { "email": "owner@acme.example", "name": "Olga Owner", "avatar_url": "https://cdn.example.com/olga.png" },
  "project": {
    "name": "Onboarding",
    "key": "ONB",
    "statuses": [
      { "name": "Inbox", "category": "todo", "color_code": "#3b82f6" },
      { "name": "Working", "category": "doing" },
      { "name": "Shipped", "category": "done", "is_closed": true },
      { "name": "Dropped", "category": "cancelled" }
    ]
  },
  "webhook": { "url": "https://connector.example.com/hooks/worklenz", "name": "Connector", "events": ["task.created", "task.updated"] }
}
```

| Field | Rules |
| --- | --- |
| `idempotency_key` | Required string, 8–128 characters. Identifies the tenant; the same key never creates a second workspace. |
| `name` | Required, up to 55 characters. Used for both the organization and the team. |
| `owner.email` | Required, valid e-mail (case-insensitive). If a user with this e-mail already exists the call fails with `409`; an existing user is never attached as owner. |
| `owner.name` | Required, up to 55 characters. |
| `owner.avatar_url` | Optional absolute `http(s)` URL. |
| `project.name` | Required, up to 100 characters. |
| `project.key` | Optional, 1–5 letters/digits (stored upper-case). Generated from the name when omitted. |
| `project.statuses` | Optional. When omitted the project keeps the nine default statuses created by `create_project()`: **Backlog** (todo), **To Do** (todo), **In Progress** (doing), **In Review** (doing), **QA** (doing), **Blocked** (doing), **Done** (done), **Closed** (done, `is_closed`), **Cancelled** (cancelled). When given, it replaces them, in the given order. Each item: `name` (≤50, unique case-insensitively), `category` (`todo`, `doing`, `done`, `cancelled`), optional `color_code` (`#rgb` / `#rrggbb`), optional `is_closed` (only for `done`). At least one `todo` and one `done` status are required. "In Review"-like statuses use `doing`. |
| `webhook.url` | Required when `webhook` is present. Same SSRF validation as `POST /api/v1/webhooks` (`400` for localhost/private targets unless `WEBHOOK_ALLOW_LOCAL_URLS=true`). |
| `webhook.name` | Optional, defaults to `Provisioned workspace webhook`. |
| `webhook.events` | Optional, defaults to all supported events (`GET /api/v1/webhooks/events`). |

### Response

`201` on first creation, `200` on replay:

```json
{
  "done": true,
  "body": {
    "workspace": { "organization_id": "…", "team_id": "…" },
    "owner_user_id": "…",
    "project": {
      "id": "…",
      "name": "Onboarding",
      "statuses": [{ "id": "…", "name": "Inbox", "category": "todo", "color_code": "#3b82f6", "is_closed": false, "sort_order": 0 }]
    },
    "webhook": { "id": "…", "url": "https://connector.example.com/hooks/worklenz", "events": ["task.created", "task.updated"], "secret": "…" },
    "created": true
  },
  "message": null
}
```

`webhook` is present only when requested. `webhook.secret` (the HMAC signing secret) is returned **once**, in the response that created the webhook; replays omit it. If it is lost, rotate it with `POST /api/v1/webhooks/:id/rotate-secret` as the workspace owner.

### Idempotency

State lives in `provisioning_workspaces` (unique `idempotency_key`, SHA-256 `request_hash` of the normalized request, and the created ids).

- Same key, same request: `200`, same ids, `created: false`, no secret. The hash is insensitive to JSON key order, e-mail case and event order, and an omitted `webhook.events` is hashed as "all events".
- Same key, different request: `409`.
- Parallel first requests with the same key: the idempotency row is inserted first inside the transaction; the unique constraint serializes them, so exactly one creates the workspace and the others replay its result.
- Any failure (validation, existing e-mail, rejected webhook URL, database error) rolls everything back, including the idempotency row, so the same key can be retried after fixing the request.
- If the created workspace was deleted later, a replay answers `410`.
- A replay does not re-validate the webhook URL.

### Errors

| Status | Cause |
| --- | --- |
| `400` | Malformed body, invalid field, invalid statuses, rejected webhook URL or events |
| `401` | Missing or invalid key |
| `409` | Existing owner e-mail, or idempotency key reused with a different payload |
| `410` | Replay of a workspace that no longer exists |
| `429` | Rate limit |
| `503` | API disabled (`WORKLENZ_PROVISIONING_API_KEY` not set) |

Error bodies use the common `{ "done": false, "body": null, "message": "…" }` shape.
