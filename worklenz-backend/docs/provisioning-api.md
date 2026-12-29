# Provisioning API

Service-to-service API for creating tenants without a browser session and without sending any email. It is protected by a single master key and is separate from user sessions, CSRF tokens, Service API tokens (`wlz_st_...`) and MCP tokens (`wlz_at_...`).

Base path: `/api/v1/admin/provisioning`

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `WORKLENZ_PROVISIONING_API_KEY` | _(empty)_ | Master key. **Unset or empty disables the API: every route under the prefix answers `503`.** Generate one with `openssl rand -hex 32`. It must not start with `wlz_st_` or `wlz_at_` (those prefixes are reserved for token auth). |
| `WORKLENZ_PROVISIONING_RATE_LIMIT_PER_MINUTE` | `30` | Per-IP request limit for the prefix. Failed authentication attempts count. Exceeding it answers `429`. |
| `WORKLENZ_PROVISIONING_SERVICE_TOKEN_ACCESS` | `false` | Cloud deployment mode only: `true` lets Service API tokens of provisioned workspaces work without the hosted MCP plan (see [Deployment mode](#deployment-mode)). Any other value leaves it off. |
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

Creates, in one database transaction: the owner account, the organization, the team with its four default roles, the owner team membership, the initial project and, optionally, a team-level webhook. The owner has no password hash, so the account cannot sign in with a password, and `setup_completed` is set so no setup wizard is offered.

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

## `POST /api/v1/admin/provisioning/users`

Adds a user to an existing workspace. Unlike the invitation flow it sends **no e-mail**, writes **no `email_invitations` row**, and creates the account directly: no password hash (it cannot sign in with a password), `setup_completed = TRUE`, `active_team` = the workspace team, timezone `UTC`, and an active `team_members` row with the mapped role. The e-mail is lower-cased like `register_user` does.

### Request

```json
{
  "workspace": { "team_id": "…" },
  "idempotency_key": "user-ada-0001",
  "email": "ada@acme.example",
  "name": "Ada Admin",
  "role": "admin",
  "avatar_url": "https://cdn.example.com/ada.png",
  "is_bot": false,
  "project_ids": ["<project id returned by /workspaces>"]
}
```

| Field | Rules |
| --- | --- |
| `workspace` | Required object with **exactly one** of `team_id` (UUID) or `idempotency_key` (the key of the `/workspaces` call that created the workspace). The `workspace` object returned by `/workspaces` can be passed as it is. Unknown workspace: `404`. |
| `idempotency_key` | Required string, 8–128 characters. Unique per workspace (`(team_id, idempotency_key)`), so two workspaces may reuse a key. |
| `email` | Required, valid e-mail, up to 255 characters, case-insensitive. |
| `name` | Required, up to 55 characters. |
| `role` | Optional, `owner`, `admin` or `member` (case-insensitive), default `member`. They map to the roles `register_user` creates per team: `Owner`, `Admin`, `Member`. Anything else (including `guest` and `team lead`): `400`. |
| `allow_additional_owner` | Optional boolean, default `false`. `role: "owner"` answers `409` while the workspace already has an active owner (every provisioned workspace has one) unless this is `true`. `teams.user_id` (the owner of record) never changes. |
| `avatar_url` | Optional absolute `http(s)` URL, stored in `users.avatar_url`. |
| `is_bot` | Optional boolean, default `false`. A label that is stored with the idempotency record and echoed back; Worklenz has no bot account type, so it changes no permission. Bots are ordinary members that authenticate with a token. |
| `project_ids` | Optional list (≤100) of project UUIDs. Every id must belong to the workspace's team, otherwise `400` and nothing is created. The member is added with project access level `MEMBER` (`create_project_member`), without a notification. |

### Response

`201` when the team membership was created, `200` on replay or when the e-mail already was an active member:

```json
{
  "done": true,
  "body": {
    "workspace": { "organization_id": "…", "team_id": "…" },
    "user": { "id": "…", "email": "ada@acme.example", "name": "Ada Admin", "avatar_url": "https://cdn.example.com/ada.png", "is_bot": false },
    "team_member": { "id": "…", "role": "admin", "active": true, "is_guest": false },
    "project_ids": ["…"],
    "created": true
  },
  "message": null
}
```

### Idempotency and tenant isolation

- Same `(team_id, idempotency_key)` and same request: `200`, same ids, `created: false`, nothing is written. The request hash ignores key order, e-mail case and the order of `project_ids`, and treats `workspace.team_id` and `workspace.idempotency_key` for the same workspace as the same request.
- Same key, different request: `409`.
- Same e-mail under a **new** key, already an active member of the team: `200`, the existing user and team member are returned as they are (`created: false`); role, name and projects are not modified. A deactivated member answers `409`. An e-mail that belongs to a soft-deleted account (`users.is_deleted`) answers `409` in every case: such an account is restored only through a support-led review, never by provisioning.
- Parallel requests (same key, or same e-mail with different keys) create exactly one user and one team member; requests for one e-mail are serialized with a transaction-level advisory lock.
- The e-mail must not belong to a user of another organization: such an e-mail (any letter case), or one that belongs to a user with no organization membership at all, answers `409` and nothing is attached. A user who already belongs to the same organization (owner of it, or member of another of its teams) is added to this team as a new `team_members` row (`201`) without touching their account, active team or password.
- Every lookup is filtered by `team_id`; project ids from other workspaces answer `400`.
- Any failure rolls everything back, including the idempotency row, so the key can be retried. A replay whose user or team member was deleted answers `410`.

## `POST /api/v1/admin/provisioning/tokens`

Mints a personal access token (a Service API token, `wlz_st_…`) for a member, so a connector can call the regular API as that user with `Authorization: Bearer <token>` — no session cookie, no e-mail confirmation. It reuses `ServiceTokenService.createToken`; only the SHA-256 hash is stored in `mcp_service_tokens`.

### Request

```json
{
  "team_id": "…",
  "user_id": "…",
  "name": "Connector PAT",
  "idempotency_key": "token-ada-0001"
}
```

| Field | Rules |
| --- | --- |
| `team_id` | Required UUID of the workspace team. Unknown team: `404`. |
| `user_id` | Required UUID. Must be an **active, non-guest** member of `team_id` whose account is not soft-deleted, otherwise `400` (this includes users of other workspaces). |
| `name` | Required, up to 255 characters. |
| `idempotency_key` | Required string, 8–128 characters, unique per workspace. |

Scopes are fixed to `["read","write"]` and the token does not expire; `scopes` and `expires_at` in the request are ignored. Several tokens per user are possible under different keys. An Owner or Admin of the workspace can revoke them with the regular token endpoints, and can rotate their own tokens and tokens of accounts with the `Member` role (see [`WEBHOOKS.md`](../../WEBHOOKS.md#tokens-for-member-accounts)); rotating another user's token marks it as issued on behalf of that user, with the restrictions that come with it.

### Response

`201` on creation, `200` on replay:

```json
{
  "done": true,
  "body": {
    "token": {
      "id": "…", "team_id": "…", "organization_id": "…", "user_id": "…", "name": "Connector PAT",
      "token_prefix": "wlz_st_AbCdEfG", "scopes": ["read", "write"],
      "last_used_at": null, "expires_at": null, "revoked_at": null, "created_at": "…", "updated_at": "…"
    },
    "plaintext_token": "wlz_st_…",
    "created": true
  },
  "message": null
}
```

`plaintext_token` is returned **once**, in the response that creates the token. A replay (same `(team_id, idempotency_key)`, same request) answers `200` with the same metadata, `created: false` and **no** `plaintext_token`; a lost token cannot be recovered, mint a new one with a new key (and revoke the old one). Same key with a different `team_id`/`user_id`/`name` answers `409`; a replay whose token was deleted answers `410`. The token insert and the idempotency row are written in one transaction.

A PAT is not accepted by the provisioning API itself (`403`, the prefix is off the MCP route allowlist), and it can only reach the routes on `src/mcp/route-allowlist.ts`, within its own workspace (a request against another workspace's project or task answers `403`, as does a `POST /task-time-log` entry that names such a task; a write whose body names a member, task, status, phase, category or folder that does not belong there answers `400`, for browser sessions too).

### Errors (both endpoints)

| Status | Cause |
| --- | --- |
| `400` | Invalid payload, project of another workspace, user that is not an eligible member |
| `401` / `503` / `429` | Missing or wrong key / API disabled / rate limit (see Authentication) |
| `404` | Unknown workspace |
| `409` | Key reused with a different payload; e-mail of another organization, of a deactivated member or of a deleted account; second owner without `allow_additional_owner` |
| `410` | Replay of an entity that no longer exists |

## End-to-end example

```sh
BASE=https://worklenz.example.com/api/v1/admin/provisioning
KEY=…   # WORKLENZ_PROVISIONING_API_KEY
post() { curl -sS -X POST "$BASE/$1" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d "$2"; }

WS=$(post workspaces '{"idempotency_key":"tenant-acme-0001","name":"Acme","owner":{"email":"owner@acme.example","name":"Olga"},"project":{"name":"Onboarding"}}')
TEAM=$(echo "$WS" | jq -r .body.workspace.team_id); PROJECT=$(echo "$WS" | jq -r .body.project.id)

ADMIN=$(post users "{\"workspace\":{\"team_id\":\"$TEAM\"},\"idempotency_key\":\"user-admin-0001\",\"email\":\"admin@acme.example\",\"name\":\"Ada\",\"role\":\"admin\",\"project_ids\":[\"$PROJECT\"]}" | jq -r .body.user.id)
BOT=$(post users "{\"workspace\":{\"team_id\":\"$TEAM\"},\"idempotency_key\":\"user-bot-0001\",\"email\":\"bot@acme.example\",\"name\":\"Sync bot\",\"is_bot\":true,\"project_ids\":[\"$PROJECT\"]}" | jq -r .body.user.id)
PAT=$(post tokens "{\"team_id\":\"$TEAM\",\"user_id\":\"$BOT\",\"name\":\"bot PAT\",\"idempotency_key\":\"token-bot-0001\"}" | jq -r .body.plaintext_token)

curl -sS -X POST https://worklenz.example.com/api/v1/tasks/quick-task -H "Authorization: Bearer $PAT" -H 'Content-Type: application/json' \
  -d "{\"name\":\"First task\",\"project_id\":\"$PROJECT\"}"
curl -sS "https://worklenz.example.com/api/v1/tasks/list/v3/$PROJECT" -H "Authorization: Bearer $PAT"
```

The same calls can be repeated verbatim: every response is then `200` with `created: false` and no secret.

## Deployment mode

`mcpBearerAuth` requires the member to be active and not a guest, and the `mcp_hosted` (Business) entitlement. In the default **self-hosted** deployment mode (`WORKLENZ_DEPLOYMENT_MODE=self_hosted`) every organization is granted Business entitlements, so a freshly provisioned PAT works immediately; this is covered by `src/__tests__/provisioning-pat.e2e.test.ts`.

With `WORKLENZ_DEPLOYMENT_MODE=cloud` the entitlement is derived from the organization's plan data. Provisioning does not grant a paid plan, so PATs of a provisioned workspace are refused with `403 plan_required` unless the organization has a Business plan source (Paddle subscription, override or trial) or the operator sets `WORKLENZ_PROVISIONING_SERVICE_TOKEN_ACCESS=true`.

The setting is off by default. It skips only the `mcp_hosted` check, and only for Service API tokens (`wlz_st_`) of workspaces created by this API. Every other check stays; OAuth connections, other plan features, other workspaces, the organization license and billing data are not affected.

## Tests

`provisioning-user-request.test.ts` (validation and hashing), `provisioning-master-key.test.ts` (503/401/403 per endpoint, mocked database), `provisioning-users-tokens.integration.test.ts`, `provisioning-pat.e2e.test.ts` and `member-service-tokens.e2e.test.ts` (real PostgreSQL via `TEST_PROVISIONING_DATABASE_URL`, skipped when it is unset; the Fork CI job sets it).
