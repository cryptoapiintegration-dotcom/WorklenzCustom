# Outgoing Webhooks & Emplair Connector Integration

WorklenzCustom provides a signed outgoing webhook subsystem with transactional outbox delivery, SSRF protection, and long-lived Service API tokens for external automation such as the Emplair tracker connector.

## Architecture Overview

- **Storage & Outbox (`webhooks`, `webhook_deliveries`):** Subscriptions are scoped to a workspace (`team_id`) and optionally to a specific project (`project_id`, or `null` for all projects). Every emitted event enqueues delivery rows into `webhook_deliveries`.
- **Delivery Worker (`WebhookDeliveryWorker`):** Polls pending deliveries using `FOR UPDATE SKIP LOCKED`, signs the raw JSON body with HMAC-SHA256, sends `POST` requests with a 10-second timeout (`maxRedirects: 0`), and retries failed deliveries with exponential backoff up to 5 attempts.
- **Domain Event Emitter (`DomainEventEmitter`):** Emits standardized events across REST controllers, Socket.IO task commands, and MCP actions.

## HTTP Headers

Every outgoing webhook request includes the following headers:

| Header | Description |
| --- | --- |
| `Content-Type` | `application/json` |
| `User-Agent` | `Worklenz-Webhooks/1.0` |
| `X-Worklenz-Signature-256` | HMAC-SHA256 hex digest of the raw request body in `sha256=<hex>` format |
| `X-Worklenz-Event` | Event type name (e.g. `task.created`, `webhook.ping`) |
| `X-Worklenz-Delivery-Id` | Unique UUID of the delivery attempt record in `webhook_deliveries` |
| `X-Worklenz-Timestamp` | Event timestamp in RFC 3339 UTC format (`ISO-8601`) |

## HMAC-SHA256 Signature Verification

Secrets are stored encrypted at rest using `ENCRYPTION_KEY` (AES-256-GCM) and are shown only once upon creation or rotation.

To verify a webhook request on the receiver side, compute the HMAC-SHA256 digest of the **raw** request body bytes using your signing secret and compare it in constant time against `X-Worklenz-Signature-256`:

```ts
import crypto from "crypto";

export function verifyWorklenzSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  const prefix = "sha256=";
  if (!signatureHeader || !signatureHeader.startsWith(prefix)) {
    return false;
  }
  const providedHex = signatureHeader.slice(prefix.length);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) {
    return false;
  }
  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return crypto.timingSafeEqual(
    Buffer.from(providedHex.toLowerCase(), "utf8"),
    Buffer.from(expectedHex.toLowerCase(), "utf8"),
  );
}
```

## Payload Schema

All webhook events share a standardized JSON envelope (`IWebhookPayload`):

```json
{
  "event_id": "550e8400-e29b-41d4-a716-446655440000",
  "event_type": "task.status_changed",
  "timestamp": "2026-12-14T10:00:00.000Z",
  "team_id": "11111111-1111-1111-1111-111111111111",
  "project_id": "22222222-2222-2222-2222-222222222222",
  "actor": {
    "user_id": "33333333-3333-3333-3333-333333333333",
    "team_member_id": "44444444-4444-4444-4444-444444444444",
    "name": "Alice"
  },
  "data": {
    "task_id": "55555555-5555-5555-5555-555555555555",
    "name": "Implement webhooks"
  },
  "changes": {
    "status_id": {
      "old": "aaaaaaa0-0000-0000-0000-000000000001",
      "new": "aaaaaaa0-0000-0000-0000-000000000002"
    }
  }
}
```

- `event_id`: UUID for receiver idempotency / deduplication.
- `actor`: Identifies the user/member who triggered the change (`null` for system actions). External connectors such as Emplair use `actor.user_id` to ignore echo events caused by their own service account.
- `changes`: Optional map of `{ field: { old, new } }` for update/status/assignment mutations.
- For `task.status_changed`, `data` preserves backward-compatible status fields (`task_id`, `project_id`, `status_id`) and additively includes `status_name`, `is_todo`, `is_doing`, `is_done`, `is_cancelled`, `is_closed`, and `status_category` (`{ is_todo, is_doing, is_done, is_cancelled, is_closed }`).

## Delivery Guarantees and Event Contracts

### One event per logical mutation

Each logical mutation of a task, subtask, status, assignee, comment or dependency enqueues exactly one delivery per matching subscription, whether it came from REST (session or service token) or from Socket.IO. `event_id` is a fresh UUID per enqueue and there is no global dedupe store, so every emitter fires once per mutation:

- `PUT /tasks/:id` may emit `task.status_changed`, `task.assigned` and `task.updated` in one call, but never the same type twice. `task.updated` is only sent for the remaining changed fields (`name`, `description`, `priority_id`, `phase_id`, dates) and never for a status-only or assignee-only change.
- Bulk endpoints and the status routes (`PUT /tasks/status/:status_id/:task_id`, `bulk/status`) emit one event per affected task.
- Socket.IO has no inbound command for comments or dependencies; those are REST-only. A REST controller never calls a Socket.IO inbound handler, so one user action cannot emit from both transports.
- `actor.user_id` is always the acting user: the session user for REST and Socket.IO, and the token owner for service tokens.

### Subtasks

A subtask is a task. Creation, update, status change, assignment and deletion use the regular `task.*` events, and `data.parent_task_id` holds the parent task id (`null` for top-level tasks). There is no separate subtask event type.

`task.created` and `task.updated` always carry `data.priority_id`: the current priority of the task, or `null` for "No priority".

### Cross-project moves

Moving tasks to another project emits `task.updated` for **every moved task**: the selected ones and the subtasks that follow their parent. `data` is `{ task_id, source_project_id, destination_project_id, parent_task_id, priority_id }` and `changes.project_id` is `{ old: <source>, new: <destination> }`. Each moved task produces two events with the same `actor`, `data` and `changes`, but different `event_id`s:

| Envelope `project_id` | Delivered to |
| --- | --- |
| destination project | subscriptions scoped to the destination project, and workspace-wide subscriptions |
| source project | subscriptions scoped to the source project only |

So a subscription scoped to either project, or to the whole workspace, receives exactly one delivery per moved task. A rejected or rolled-back move emits nothing.

### Archive and unarchive

`task.updated` is emitted for every task whose archived state actually changes:

- archiving or unarchiving through `PUT /api/v1/tasks/bulk/archive?type=archive|unarchive`, which also covers all descendants of the selected tasks;
- auto-archiving on sprint completion, whether requested by a user or performed by the sprint scheduler (`actor` is `null` for the scheduler).

The envelope `project_id` is the task's own project, so the event reaches subscriptions scoped to that project and workspace-wide subscriptions.

```json
"data": { "task_id": "uuid", "project_id": "uuid", "archived": true, "parent_task_id": null, "priority_id": null },
"changes": { "archived": { "old": false, "new": true } }
```

A task that is already in the requested state emits nothing and keeps its `updated_at`.

### Receiver rules for moves and archiving

- An event alone never means "remove the task". The source project of a move receives an ordinary `task.updated`: read `changes.project_id.new` to learn where the task went.
- Delivery order is not guaranteed.
- When in doubt, re-read the task with `GET /api/v1/tasks/info?task_id=<uuid>`. It returns the current `project_id`, but not the archived flag, and is subject to the token owner's access.

### Dependency events

`task.dependency_created` and `task.dependency_deleted` are emitted after the database write succeeds. Nothing is emitted when the request is a no-op (duplicate dependency, or a delete that matched no row).

```json
"data": {
  "dependency_id": "uuid",
  "task_id": "uuid",
  "related_task_id": "uuid",
  "dependency_type": "blocked_by",
  "parent_task_id": null
}
```

`task_id` is the task that owns the dependency; for `blocked_by`, `related_task_id` is the blocker. `project_id` and `team_id` are set on the envelope.

## Event Catalog

| Event | Category | Description |
| --- | --- | --- |
| `task.created` | `task` | Task or subtask created |
| `task.updated` | `task` | Task fields updated (title, description, dates, priority, etc.) |
| `task.deleted` | `task` | Task deleted |
| `task.status_changed` | `task` | Task status changed |
| `task.assigned` | `task` | Task assignee added or removed |
| `task.dependency_created` | `task` | Task dependency created |
| `task.dependency_deleted` | `task` | Task dependency deleted |
| `task.comment_created` | `task` | Task comment created |
| `task.comment_updated` | `task` | Task comment updated |
| `task.comment_deleted` | `task` | Task comment deleted |
| `task.comment_assigned` | `task` | Task comment assigned to a user or unassigned |
| `task.comment_resolved` | `task` | Task comment thread resolved |
| `task.comment_reopened` | `task` | Task comment thread reopened |
| `task.attachment_created` | `task` | Task attachment added |
| `task.attachment_deleted` | `task` | Task attachment deleted |
| `task.checklist_created` | `task` | Task checklist created |
| `task.checklist_updated` | `task` | Task checklist updated |
| `task.checklist_deleted` | `task` | Task checklist deleted |
| `task.checklist_item_created` | `task` | Task checklist item created |
| `task.checklist_item_updated` | `task` | Task checklist item updated |
| `task.checklist_item_deleted` | `task` | Task checklist item deleted |
| `project.created` | `project` | Project created |
| `project.updated` | `project` | Project updated |
| `project.deleted` | `project` | Project deleted |
| `project.member_added` | `project` | Member added to project |
| `project.member_removed` | `project` | Member removed from project |
| `team.member_added` | `team` | Member added to workspace |
| `team.member_removed` | `team` | Member removed from workspace |
| `webhook.ping` | `system` | Manual test ping triggered from API or UI |

### Task comment threads

Task comments support single-level replies, a comment assignee, and resolve/reopen of root comment threads.

- A reply emits the existing `task.comment_created`; its `data` additively carries `parent_comment_id` (`null` for root comments).
- Assigning or unassigning a comment emits `task.comment_assigned`, resolving a root comment emits `task.comment_resolved`, and reopening it emits `task.comment_reopened`.
- For these three events `data` is `{ id, task_id, parent_comment_id, assignee_id, resolved_at, resolved_by }` with the current values (`resolved_by` is a user id), and `changes` carries `{ old, new }` for the fields that changed (`assignee_id` for assign/unassign; `resolved_at` and `resolved_by` for resolve/reopen).
- Creating a comment with an `assignee_id` emits `task.comment_created` followed by `task.comment_assigned`.
- Resolving an already resolved comment, reopening an open one, or assigning the current assignee are no-ops and emit no event.

## Reconciling with the `updated_after` Cursor

Webhooks are best-effort. A connector that needs to catch up after downtime, or verify that it did not miss an event, can poll the task endpoints with an `updated_after` cursor:

```http
GET /api/v1/tasks/list/v2/:projectId?updated_after=2026-05-01T12:30:45.123456Z
GET /api/v1/tasks/list/v3/:projectId?updated_after=2026-05-01T12:30:45.123456Z
GET /api/v1/tasks/search?projectId=:projectId&taskId=:excludedTaskId&searchQuery=&updated_after=...
GET /api/v1/tasks/quick-search?search=&updated_after=...&size=100&index=1
```

- **Which endpoint to reconcile with.** Use `list/v2`/`list/v3` (the whole project in one response) or `quick-search` (pages with `size`/`index`). `search` accepts the cursor only as a convenience for the task-picker lookup: it returns at most 15 rows, has no offset and requires a `projectId`/`taskId` pair, so if more than 15 tasks share the boundary timestamp (for example after a bulk update) a `>=` cursor on `search` can never advance. Do not use it to catch up.
- **Value.** A single strict ISO-8601 date-time with `Z` or an explicit offset (`+02:00`). It is normalized to UTC. Anything else (empty, date-only, epoch numbers, repeated or array/object values, impossible dates) returns **HTTP 400** before any query runs.
- **Filter and order.** Only tasks with `updated_at >= updated_after` are returned, ordered by `updated_at ASC, id ASC`. The order replaces any `field`/`order` sort. On `list/v2` and `list/v3` the response keeps its grouped shape (`group=status|priority|phase|...`) and tasks inside each group follow this order. `search` and `quick-search` also return `updated_at` when the cursor is used. `search` returns at most 15 rows per call and `quick-search` pages with `size`/`index`. Without `updated_after` every endpoint behaves exactly as before.
- **Precision and de-duplication.** Timestamps are compared with microsecond precision (`timestamptz`); fractional digits beyond microseconds are truncated. The comparison is `>=`, so the boundary task is returned again. Send the last `updated_at` you saw and de-duplicate by task `id`. JSON responses carry millisecond-truncated timestamps, which is safe because truncation only moves the cursor backwards.
- **Overlap window.** `updated_at` is the transaction start time (`CURRENT_TIMESTAMP`). A long transaction can commit after a later one, so a cursor read can pass a row that commits a moment later. Re-read a small window (for example the last 1-2 minutes) behind the last seen value and de-duplicate by `id`.
- **Default visibility filters still apply.** The list hides subtasks, archived tasks and Closed/Cancelled tasks unless asked. A reconciling client should add `isSubtasksInclude=true&include_archived=true&include_closed=true`.
- **Deleted tasks.** Hard-deleted tasks no longer exist, so they never appear in the cursor. They are reported only by the `task.deleted` webhook.
- **Moved tasks.** A project-scoped poll (`list/v2`, `list/v3`) does not report tasks that moved out of the project. A workspace-wide `quick-search?updated_after=...` shows their new `project_id`, but omits archived tasks and projects the token owner cannot access.
- **Child-only changes.** The cursor only sees changes that bump `tasks.updated_at`:

  | Change | Bumps `tasks.updated_at` |
  | --- | --- |
  | Any update of the task row (name, status, priority, dates, ...) | yes (`set_task_updated_at` trigger) |
  | Assignee added or removed | yes (`touch_task_on_assignee_change` trigger) |
  | Label added or removed | yes (`touch_task_on_label_change` trigger) |
  | Comment created, edited, deleted | yes (comment controllers, and the `touch_task_on_comment_*` triggers) |
  | Dependency added or removed | yes, on both the blocked task and the blocker |
  | Attachment added or removed, checklist changes | yes (controllers) |
  | Custom field values, time logs, subscribers, changes of a subtask on its parent | no (not covered) |

## Task Dependencies API

`GET /api/v1/task-dependencies/:id` returns both directions for task `:id`:

```json
{
  "done": true,
  "body": {
    "blocked_by": [
      { "id": "<dependency row id>", "related_task_id": "<blocker task id>", "task_name": "Design API", "task_key": "WL-12", "dependency_type": "blocked_by" }
    ],
    "blocks": [
      { "id": "<dependency row id>", "related_task_id": "<blocked task id>", "task_name": "Build UI", "task_key": "WL-15", "dependency_type": "blocked_by" }
    ]
  }
}
```

- `blocked_by`: tasks that block `:id` (`task_dependencies.task_id = :id`).
- `blocks`: tasks that are blocked by `:id` (`task_dependencies.related_task_id = :id`).
- In both arrays `related_task_id`, `task_name` and `task_key` describe the **other** task; `id` is the dependency row id (used by `DELETE /task-dependencies/:id`). Both arrays are always present and `[]` when empty.
- Only tasks of the same team as `:id` are returned. `task_name` and `task_key` are `null` for a task in a project the caller cannot access.
- This replaces the earlier flat array (breaking change for API consumers).

## SSRF Protection

Target URLs are validated both when creating/updating a subscription and immediately before every HTTP delivery (`validateWebhookUrl`):

- Only `http://` and `https://` URLs without embedded credentials (`username`/`password`) are allowed.
- Redirects are disabled (`maxRedirects: 0`).
- By default, private/loopback/link-local IP ranges and internal hostnames are blocked via `assertSafeExternalHost` and pinned public HTTP(S) agents (`publicHttpAgent`, `publicHttpsAgent`).
- For local development or internal self-hosted networks, set `WEBHOOK_ALLOW_LOCAL_URLS=true` in the backend environment.

## REST API (`/api/v1/webhooks`)

All endpoints require an authenticated workspace **Owner** or **Admin** (`teamOwnerOrAdminValidator`).

### Webhook Subscriptions

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/webhooks/events` | List supported webhook event descriptors |
| `GET` | `/api/v1/webhooks` | List subscriptions (optional `?project_id=<uuid>`) |
| `POST` | `/api/v1/webhooks` | Create a subscription (returns one-time `secret`) |
| `GET` | `/api/v1/webhooks/:id` | Get subscription details |
| `PUT` / `PATCH` | `/api/v1/webhooks/:id` | Update subscription (`name`, `url`, `events`, `project_id`, `is_active`) |
| `DELETE` | `/api/v1/webhooks/:id` | Delete subscription and its delivery history (`ON DELETE CASCADE`) |
| `POST` | `/api/v1/webhooks/:id/rotate-secret` | Rotate signing secret (returns new one-time `secret`) |
| `POST` | `/api/v1/webhooks/:id/ping` | Send a synchronous `webhook.ping` test delivery |
| `GET` | `/api/v1/webhooks/:id/deliveries` | Paginated delivery log (`?index=1&size=20`, 1-indexed) |

### Service API Tokens (Emplair Connector Auth)

> **Session-only endpoints:** `/api/v1/webhooks/tokens*` require an authenticated workspace Owner/Admin browser session with a valid CSRF token (`X-CSRF-Token`). They cannot be called using a Bearer Service API token.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/webhooks/tokens` | List workspace service tokens, masked by `token_prefix` (optional `?user_id=<uuid>`). Each entry has `user_name`, `issued_by`, `issued_by_name`, `on_behalf` and `can_rotate` |
| `GET` | `/api/v1/webhooks/tokens/accounts` | Accounts the caller may issue a token for, apart from their own |
| `POST` | `/api/v1/webhooks/tokens` | Create a service token (`name`, `scopes`, optional `expires_at`, optional `user_id`; returns one-time `token`) |
| `POST` | `/api/v1/webhooks/tokens/:id/rotate` | Rotate a service token (returns new one-time `token`) |
| `DELETE` | `/api/v1/webhooks/tokens/:id` | Revoke a service token |

#### Tokens for Member accounts

`POST` with another user's `user_id` issues a token that acts as that user, for example for an AI employee. The account must be an active, non-guest, not deleted user of the workspace with the `Member` role:

- an Owner, Admin or Team Lead account is refused with `403`;
- an unknown user, a user of another workspace, a deactivated, guest or deleted account is refused with `400` and one common message.

Such a token is issued **on behalf** of the user, and whoever issued it holds the secret. It therefore works only while the user has the `Member` role (`403 role_not_allowed` after a promotion; it works again after a demotion) and cannot use the personal to-do list (`/api/v1/todo-list*`, `403 route_not_allowed`).

**Rotation** is allowed only for the caller's own token or for a token whose user is currently an eligible Member; otherwise `403`. Rotating another user's token marks it as issued on behalf by the caller. Listing and revoking are available for every workspace token.

Tokens survive when their issuer leaves the workspace or is demoted. Deactivating or removing the token's user revokes their tokens permanently, and no bearer token of a deleted account authenticates. Issuing, rotating and revoking another user's token is recorded in the audit log.

> **Provisioning:** creating a workspace together with a webhook through the master-key API (`POST /api/v1/admin/provisioning/workspaces`) is documented in [`worklenz-backend/docs/provisioning-api.md`](worklenz-backend/docs/provisioning-api.md).

## Emplair Connector Authorization

In self-hosted and cloud deployments, the Emplair connector authenticates against `/api/v1/*` routes using a long-lived Service API token (`wlz_st_...`) generated in **Settings -> Integrations -> Webhooks -> Service API Tokens**:

```http
Authorization: Bearer wlz_st_<token>
```

Requests carrying a Service API token are authenticated by `mcpBearerAuth` and authorized against `route-allowlist.ts` according to the token's `scopes` (`read`, `write`).

With `WORKLENZ_DEPLOYMENT_MODE=cloud` this also requires the Business plan (`mcp_hosted`), otherwise `403 plan_required`. An operator can let Service API tokens of workspaces created by the provisioning API work without it by setting `WORKLENZ_PROVISIONING_SERVICE_TOKEN_ACCESS=true` (see [`provisioning-api.md`](worklenz-backend/docs/provisioning-api.md#deployment-mode)).

Custom fields (for example a task summary text field) use these routes. A token cannot create, edit or delete the field definitions; those stay session-only.

Writing a value follows the task's edit rules: in a project that restricts tasks to assignees, a Member who is not assigned to the task gets `403`. Both setting and clearing a value through this endpoint send `task.updated` with `data` of `{ task_id, project_id, column_key, value }`; `value` is `null` after clearing.

| Method | Path | Scope | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/custom-columns?project_id=<uuid>` | `read` | List a project's custom fields |
| `GET` | `/api/v1/custom-columns/project/:project_id/columns` | `read` | The same fields in the task list column format |
| `GET` | `/api/v1/custom-columns/:id` | `read` | Get one custom field |
| `PUT` | `/api/v1/tasks/:taskId/custom-column` | `write` | Set a task's value: `{ "column_key": "...", "value": "..." }`; an empty string or `null` clears it |
