# Worklenz E2E suite (Playwright)

Browser tests for the core Worklenz flows. They run against a **production-like stack**: the compiled
backend (`build:dev`), the production frontend build served by `vite preview`, and a fresh PostgreSQL 15
database. The suite only adds tests and CI; it does not touch product code. `retries` is `0` on purpose:
a failure is a signal, not something to re-roll.

| Spec | Scenario |
| --- | --- |
| `home-inbox-activity.spec.ts` | Home > Inbox Activity: task events appear live and after reload, a comment item opens the task at its comment, read/unread/resolve/reopen stay in step in a second tab |
| `auth-isolation.spec.ts` | UI login, session survives a reload, another team's user is denied (API 403/404 + UI redirect), logout invalidates the session |
| `project-task-lifecycle.spec.ts` | Create a project and a task, edit name/description/status/priority/assignee/label, verify after reload (list + board) and via API; Board column order, the "Show Blocked" toggle and a card drag between columns; column geometry in both themes and at 375px |
| `service-token-actions.spec.ts` | Settings > Webhooks > Service API Tokens at 1440px: Rotate and Revoke stay on screen while the token table overflows |
| `subtasks-dependencies.spec.ts` | Subtask with its own assignee, `blocked_by` dependency, Done rejected while the blocker is open (UI message, reload, API), allowed once the blocker is Done; parent with a blocked subtask cannot be Done |
| `task-comment-composer.spec.ts` | Composer takes focus from a click anywhere on its surface, Attach and the Visual/Markdown switch; an assigned comment is resolved and reopened from its header and stays visible after reload |
| `task-comment-threads.spec.ts` | Replies stay collapsed under the thread pill with an unread badge, also when one arrives live; opening the thread marks them read (verified after reload) without queuing a webhook or touching `tasks.updated_at`; Back and Esc restore the feed scroll and focus; resolved and deleted threads are read-only and fit 420, 375 and 320 px; replies never on screen stay unread; a root seen only above its thread is read; Esc closes the assignee picker first; the pinned root stays readable while replying on a touch phone |
| `task-comment-quote-emoji.spec.ts` | Reactions from the emoji picker and a reply with an emoji survive a reload; the unsent reply survives closing and reopening the task, and posting it leaves no draft; Escape still closes the task after a mouse choice and after a refused deletion; selected comment and description text is quoted into the composer, without the hidden text of a closed block, and the quotes are sent together with an attached file; emoji is inserted into the composer, whose bar stays on one row from 320 to 720 px; the picker recovers from a failed emoji download on Retry; its search field takes a click and a tap, and a mouse choice leaves no comment bar held open; the author of a quote can open the quoted reply; a quoted name mentions nobody when posted or edited in Markdown; on a touch screen the comment actions fit without covering the author and time, selected text stays in place when Quote appears, quick reactions are offered through the picker, and the reply composer bar fits |
| `task-drawer-comments.spec.ts` | Details accordion, comment with an @mention (post/edit/delete), Activity Log shows the status change with the actor's name; one compact comment layout in both themes, the comment hover bar and the assigned header on a phone; verified after reload and via API |
| `task-drawer-ux.spec.ts` | Drawer closes in one step (X, backdrop, Esc) from a nested subtask, Back goes up one level, Priority chip shows on first render in collapsed Details |
| `task-attachment-content-type.s3.spec.ts` | Only with `E2E_STORAGE=s3`: files attached in the task drawer go straight to SeaweedFS and are served with the type of their checked name and bytes; an attached HTML page is downloaded, not run |
| `theme-smoke.spec.ts` | Light/dark x desktop/mobile: login, projects list, project list, task drawer. Zero `pageerror`, zero `console.error`, no horizontal overflow |

Every test creates its own users/team/project through the API (unique per run id), so tests are independent
and the database does not need to be reset between runs. The UI is used for the behaviour under test.

## Requirements

* Node 22.12+ (same as the apps)
* PostgreSQL 15 reachable with a superuser (defaults below)
* A color emoji font, checked by the emoji specs: `fonts-noto-color-emoji` on Debian/Ubuntu (part of `npx playwright install --with-deps chromium`)

## Quick start

```bash
# 1. PostgreSQL 15 (any instance works; this is the simplest)
docker run -d --name worklenz-e2e-pg -p 5432:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=password postgres:15

cd e2e
npm ci
npx playwright install --with-deps chromium

# 2. Build backend + frontend once (npm ci + compile, both in parallel)
npm run build

# 3. Create the schema on a fresh database (drops and recreates worklenz_e2e)
npm run db:reset

# 4. Run the suite; Playwright starts the backend (:3000) and the frontend (:4173) itself
npx playwright test
```

`npm run db:reset` applies `worklenz-backend/database/sql/*` in the same order as the `backend-tests` job in
`fork-ci.yaml` (`0_extensions, 1_tables, indexes, 4_functions, triggers, 3_views, 2_dml, 5_database_user`)
and then runs `npm run migrate:up`. It uses `pg`, so no `psql` is needed.

The suite can be run repeatedly without resetting the database (each test creates unique data). Reset it when
you want a clean slate. After a run:

```bash
npx playwright show-report        # HTML report
npx playwright show-trace test-results/<failed-test>/trace.zip
```

## Direct uploads (S3)

The task drawer uploads straight to object storage, so that flow is tested against a real SeaweedFS in a
second run:

```bash
docker run -d --name worklenz-e2e-s3 -p 8333:8333 \
  -e AWS_ACCESS_KEY_ID=worklenz -e AWS_SECRET_ACCESS_KEY=e2e-s3-secret \
  chrislusf/seaweedfs:4.41 mini -dir=/data
node scripts/setup-s3.mjs
E2E_STORAGE=s3 npx playwright test
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `E2E_DB_HOST` / `E2E_DB_PORT` | `127.0.0.1` / `5432` | PostgreSQL location |
| `E2E_DB_USER` / `E2E_DB_PASSWORD` | `postgres` / `password` | PostgreSQL credentials |
| `E2E_DB_NAME` | `worklenz_e2e` | Database used by the tests |
| `E2E_BACKEND_PORT` / `E2E_FRONTEND_PORT` | `3000` / `4173` | Ports of the started servers |
| `E2E_WORKERS` | `1` locally, `2` when `CI` is set | Parallel workers (parallelism is per spec file) |
| `E2E_STORAGE` | unset | `s3` runs the `*.s3.spec.ts` files with uploads in S3-compatible storage |
| `E2E_S3_ENDPOINT` / `E2E_S3_BUCKET` | `http://127.0.0.1:8333` / `worklenz-e2e` | Storage used by that run |
| `E2E_S3_ACCESS_KEY_ID` / `E2E_S3_SECRET_ACCESS_KEY` | `worklenz` / `e2e-s3-secret` | Its credentials |
| `E2E_SKIP_INSTALL=1` | unset | `npm run build` skips `npm ci` in the apps |

Servers that already listen on the ports are reused outside CI (`reuseExistingServer`), which is handy for
iterating. Backend output goes to `e2e/logs/backend.log`.
Artifacts: `trace.zip` (`retain-on-failure`) and screenshots (`only-on-failure`) land in `e2e/test-results/`; video is off.

## Rate limiter and parallel workers

The backend has a global rate limiter (1000 requests/minute per client IP, with `trust proxy` = 1) and the
whole suite talks to it from 127.0.0.1. With 2 parallel workers on a fast runner that bucket is exhausted and
requests are answered with 429. Every test therefore presents its own client address through
`X-Forwarded-For` (API clients set the header directly; browser contexts get it through a Playwright route,
because the backend's CORS preflight does not allow the header). See `support/fixtures.ts`.

## Local notes

* On a machine without a C++ toolchain `npm ci` for the backend fails on the optional `segfault-handler`
  native module; use `npm_config_ignore_scripts=true npm run build` (the backend works without it).
* The frontend is built with `VITE_API_URL=http://localhost:3000` and ReCAPTCHA/Google login disabled.
  The service worker is left enabled on purpose: the app registers it in production builds.
* Login is two-step (email, Next, password, Log in). The SPA keeps its own session copy in `localStorage`, so
  fixtures complete the `/auth/authenticating` handshake before opening pages.

## CI

`.github/workflows/e2e.yaml` runs on every pull request to `main` and every push to `main`.
Its `Playwright core flows` job runs this suite: Postgres 15 service, Node 22.12 with npm
cache for the three lockfiles, Playwright browser cache keyed by the `@playwright/test` version (Chromium only),
builds in parallel with the browser install, DB init, tests with 2 workers. On failure the HTML report,
`test-results` (traces, screenshots) and the backend log are uploaded for 7 days. Step timings are printed to the
job summary.

The `Visual harness checks` job of the same workflow needs no backend: it starts one Vite dev server on port 5199
and runs the layout, contrast and alignment scripts in `worklenz-frontend/e2e/` (`npm run test:e2e-activity-log`,
`test:e2e-layout`, `test:e2e-icons`).

## Self-hosted UI evidence

`tests/self-hosted-no-saas-ui.spec.ts` asserts that a self-hosted organization with a legacy `TRIAL` (9999 days),
`FREE` or `SELF_HOSTED` license key sees no trial badge, upgrade button, crown icon or Billing entry. The license is
set directly in the database by `support/db.ts`. `tests/self-hosted-ui-screenshots.spec.ts` is skipped unless
`E2E_SCREENSHOT_DIR` is set; with it, it saves Light/Dark screenshots (header, task drawer, Admin Center) named
`<E2E_SCREENSHOT_LABEL>-<license>-<theme>-<surface>.png`.
