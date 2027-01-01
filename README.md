<div align="center">
<h1 align="center">
    <a href="https://worklenz.com" target="_blank" rel="noopener noreferrer">
        <img src="https://s3.dualstack.us-west-2.amazonaws.com/worklenz.com/assets/worklenz-light-mode.png" alt="Worklenz Logo" width="400">
    </a>
</h1>
<h3 align="center">All-in-one open-source project management for efficient teams</h3>

<p align="center">
    <a href="LICENSE">
        <img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License">
    </a>
    <a href="https://github.com/Worklenz/worklenz/releases">
        <img src="https://img.shields.io/github/v/release/Worklenz/worklenz" alt="Release">
    </a>
    <a href="https://github.com/Worklenz/worklenz/stargazers">
        <img src="https://img.shields.io/github/stars/Worklenz/worklenz" alt="Stars">
    </a>
    <a href="https://github.com/Worklenz/worklenz/network/members">
        <img src="https://img.shields.io/github/forks/Worklenz/worklenz" alt="Forks">
    </a>
    <a href="https://github.com/Worklenz/worklenz/issues">
        <img src="https://img.shields.io/github/issues/Worklenz/worklenz" alt="Issues">
    </a>
    <a href="https://discord.com/invite/6Qmm839mgr">
        <img src="https://img.shields.io/discord/1202616582757556276?style=flat&logo=discord&logoColor=white&label=Discord&color=5865F2" alt="Discord">
    </a>
</p>

<p align="center">
    <a href="https://worklenz.com"><b>Website</b></a> •
    <a href="https://app.worklenz.com/auth/signup"><b>Sign in</b></a> •
    <a href="https://docs.worklenz.com/en/start/introduction/"><b>Documentation</b></a>
</p>

</div>

---
Meet [Worklenz](https://worklenz.com), a powerful, open-source project management platform built to help teams plan smarter, collaborate better, and ship faster. No bloated tools. No unnecessary complexity. Just everything your team needs, in one place. 🚀
> Worklenz is growing every day. Your bug reports, feature ideas, and feedback shape what we build next. Jump into [Discord](https://discord.com/invite/6Qmm839mgr) or open a GitHub issue - we read everything!


## What's Different in WorklenzCustom

This fork extends upstream Worklenz (release 3.4.5, commit `c5a6371a`) with the following additions.

> **Version note:** `c5a6371a` is the upstream commit "Chore/deps security 3.4.5". Upstream did not bump the manifests in that commit, so the `version` field in all three `package.json` files and the published image tags pinned in `docker-compose.yml` still read `3.4.4`. The `3.4.4` values are not an error in this fork; they simply trail the upstream release name.

- **9-level subtask nesting (L1–L9)** in the task list and task drawer (lazy loading, breadcrumbs, localization, and light/dark themes) with performance benchmarks and Hallmark UI checks — see [scripts/perf/README.md](scripts/perf/README.md).
- **Asana hierarchy import up to 9 levels** and protection against silent depth loss when saving or applying task templates.
- **Local Docker build from source** (`docker-compose.local.yml`) with automated CI verification of the setup steps — see [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).
- **9 default task statuses out of the box** (`Backlog`, `To Do`, `In Progress`, `In Review`, `QA`, `Blocked`, `Done`, `Closed`, `Cancelled`) with contrasting light/dark colors across onboarding, new `general`/`software` projects, and workspace default status settings (`Reset` restores the 9 defaults without affecting existing projects). `Closed` (`is_closed = true` under `Done`) and `Cancelled` (4th system category `Cancelled` with `is_cancelled = true`) are hidden by default in active task lists (`include_closed=true` reveals them), while `Cancelled` tasks do not count as completed or overdue and do not block dependent tasks.
- **Outgoing webhooks & Emplair connector auth** — signed (`X-Worklenz-Signature-256` HMAC-SHA256) workspace/project webhook subscriptions with outbox worker, SSRF protection, delivery history, long-lived Service API tokens, and Hallmark-compliant management UI in `Settings -> Integrations -> Webhooks` — see [WEBHOOKS.md](WEBHOOKS.md).
- **Task checklists with 1-level sub-items & progress badges** — multiple named checklists per task in the Task Drawer (`@dnd-kit` drag-and-drop reordering, inline editing, quick-add on Enter, member assignment, light/dark themes, and 9-locale i18n) with aggregated `resolved/total` progress badges in the Task List and Kanban Board.
- **GFM Markdown in task descriptions & comments** — both `DescriptionEditor` and `RichCommentEditor` run on TipTap 3 with live Markdown shortcuts (`#`–`######`, `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, fenced code blocks, `> ` quotes, `- [ ]` / `- [x]` checklists, `---` dividers, `[text](url)` links), GFM tables, collapsible `<details>/<summary>` blocks, smart Markdown paste, a `Visual / Markdown` (+ `Preview`) mode switch, `@mentions`, legacy Quill HTML compatibility, light/dark Ant Design token theming, and synchronized backend/frontend XSS sanitization.
- **Fork CI pipeline in GitHub Actions** (`.github/workflows/fork-ci.yaml`) running tests and linters for `backend`, `frontend`, and `client-portal`. Other workflows in `.github/workflows/`: `ci.yaml`, `build-images.yaml`, `codeql.yaml`, `local-dev-verify.yaml` (runs the command blocks in `LOCAL_DEVELOPMENT.md` for pull requests that touch Compose, Dockerfile, nginx, SQL, or that guide), and the `*-hallmark.yaml` UI checks.


## 🚀 Getting Started

Pick the setup that works best for you:
<br>
### ☁️ Worklenz Cloud
The fastest way to get started - no setup, no infrastructure. Just sign up at [worklenz.com](https://worklenz.com) and start managing projects in minutes.

### 🖥️ Self-Host Worklenz
Prefer full control over your data? Run Worklenz on your own server.

Self-hosted installations send an installation heartbeat by default. Set `WORKLENZ_TELEMETRY_ENABLED=false` before starting to disable it. See [TELEMETRY.md](TELEMETRY.md) for the payload, destination, and retention.

| Method | Guide |
|--------|-------|
| 💻 Local Development (Docker from source — Recommended for dev) | [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) |
| 🐳 Docker (Published images / Self-hosting) | [DOCKER_SETUP.md](DOCKER_SETUP.md) |
| 🔧 Manual Installation | [Manual Dev Setup](#manual-installation) |

<br>

## 🌟 Features

- **🗺️ Project Management** - Plan, execute, and monitor projects from start to finish with full visibility across every stage.
- **📋 Task Management** - Break projects into tasks, set priorities, due dates, and track progress with multiple views (list, board, Gantt).
- **📐 Resource Planning** - Allocate the right people to the right tasks at the right time - keep your team balanced and productive.
- **👥 Team & Client Collaboration** - Bring your team and clients together in one shared space to align on goals, updates, and deliverables.
- **💰 Financial Insights** - Track budgets, costs, and financial performance across projects to keep spending on track and transparent.
- **⏱️ Time Tracking** - Log time directly on tasks to understand where your team's hours are actually going.
- **📊 Analytics & Reporting** - Get real-time insights into project health, team workload, and performance.
- **🗓️ Resource Management** - Plan team capacity, avoid overallocation, and schedule work with a visual scheduler.
- **🧩 Project Templates** - Start new projects in seconds using pre-built templates for common workflows.
- **🤝 Team Collaboration** - Comment on tasks, share files, and keep all communication in context - right where the work is.
- **📅 Planner** - Schedule and visualize project timelines across a cross-project view, with team-wide member utilization at a glance.
- **🔄 Import & Export** - Import tasks from a CSV file and export entire projects to CSV for easy data portability.
<br><br>

## 📸 Screenshots

<div align="center">

[![Task Management Task List View](https://tinyurl.com/2cd35sk2)](https://worklenz.com/task-management/)
_**Task Management Task List View**_

[![Task Management Kanban View](https://tinyurl.com/253o4fp7)](https://worklenz.com/task-management/)
_**Task Management Kanban View**_

[![Resource Management](https://tinyurl.com/228kgt26)](https://worklenz.com/resource-management/)
_**Resource Management**_

[![Projects & Tasks Templates](https://tinyurl.com/2are8yqt)](https://worklenz.com/project-templates/)
_**Projects & Tasks Templates**_

[![Time Tracking](https://tinyurl.com/28t2gryx)](https://worklenz.com/time-tracking/)
_**Time Tracking**_

[![Project Insights](https://tinyurl.com/23lxzxx9)](https://worklenz.com/analytics/)
_**Project Insights**_

[![Team Utilization](https://tinyurl.com/2xox9a9v)](https://worklenz.com/team-utilization/)
_**Team Utilization**_

[![Scheduler](https://tinyurl.com/239vjndh)](https://worklenz.com/timesheets/)
_**Scheduler**_

[![Project Profitability Monitor](https://tinyurl.com/2y4husx3)](https://worklenz.com/project-finance/)
_**Project Profitability Monitor**_

[![Client Portal](https://tinyurl.com/2yepbyt2)](https://worklenz.com/client-portal/)
_**Client Portal**_
</div>
<br>

## ⚙️ Tech Stack

[![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express.js](https://img.shields.io/badge/Express.js-404D59?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

| Layer | Technology |
|-------|-----------|
| **Frontend** (`worklenz-frontend`) | React 19, TypeScript, Vite, Ant Design, Redux Toolkit, Tailwind CSS, i18next, socket.io-client, TipTap 3 |
| **Client Portal** (`worklenz-client-portal`) | Separate Vite + React 19 + Ant Design app (React Router 7, Redux Toolkit / RTK Query) |
| **Backend** (`worklenz-backend`) | TypeScript + Express.js, Socket.IO |
| **Database** | PostgreSQL |
| **Storage** | SeaweedFS (S3-compatible), AWS S3, or Azure Blob |
| **Proxy** | Nginx |

### Requirements

- Node.js v22.12.0 or newer (matches the `engines` field of the backend, the Dockerfiles, and CI)
- PostgreSQL v15 or newer, including the `psql` client tools for the manual database setup
- Docker and Docker Compose (for containerized setup)
- Docker needs at least 6 GiB of RAM (8 GiB recommended) for a from-source build; see [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#prerequisites). The frontend build allows Node up to 2 GiB of heap (4 GiB with source maps) and the client portal build up to 4 GiB, so a manual production build needs a comparable amount of free memory.

### Repository Layout

| Path | Purpose |
|------|---------|
| `worklenz-backend/` | Express + Socket.IO API, SQL schema (`database/sql/`), versioned migrations (`database/pg-migrations/`) |
| `worklenz-frontend/` | Main web application (Vite) |
| `worklenz-client-portal/` | Separate client-facing web application (Vite) |
| `addons/` | Installation target for optional addons; see [addons/README.md](addons/README.md) |
| `nginx/` | Reverse proxy configuration and the `ssl/` directory for certificates used by Docker Compose |
| `docker/`, `docker-compose.yml`, `docker-compose.local.yml` | Docker Compose stack (published images) and the from-source override |
| `scripts/` | Repository-level helpers (i18n checks, performance and Hallmark tooling, export tooling) |
| `security/` | Security-related material for the repository |
| `docs/` | Git submodule that points to `github.com/Worklenz/worklenz-internal-docs`. It is empty after a normal `git clone`; this is expected, and nothing in the build depends on it. |

### Ports by Mode

| Service | Manual development | Docker Compose |
|---------|--------------------|----------------|
| Backend API | `3000` | `3000` |
| Main frontend | `5173` (Vite dev server) | `5000` (`serve`), or `https://localhost` through nginx (`80`/`443`) |
| Client Portal | `5174` (Vite dev server) | `5174` (`serve`) |
| SeaweedFS S3 API | not provided | `8333` |


## 📝 Documentation

Explore Worklenz's [product documentation](https://docs.worklenz.com/en/start/introduction/) to learn about features, setup, and usage and more.
<br>

<a id="quick-start-docker"></a>
### 🐳 Quick Start (Docker — Recommended)

> **Developing locally from source?** Follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) (`docker-compose.local.yml`) to build and run WorklenzCustom from your checked-out branch. Running `docker-compose.yml` alone pulls published upstream images.
>
> **Upgrading?** Stop application writers and back up your data before running migrations. See [DOCKER_SETUP.md](DOCKER_SETUP.md#database-migrations-and-upgrades).

The fastest way to get Worklenz running locally with all dependencies included. The supplied Compose file runs PostgreSQL, SeaweedFS, the application services, nginx, and a database backup container.

**📋 Prerequisites:**
- Docker Engine and Docker Compose plugin installed on your system (at least 6 GiB RAM allocated to Docker for a from-source build)
- Git and OpenSSL
- Free host ports `80`, `443`, `3000`, `5000`, `5174`, and `8333`

**🪜 Steps:**

```bash
# 📥 Clone the repository
git clone https://github.com/cryptoapiintegration-dotcom/WorklenzCustom.git
cd WorklenzCustom
```

1. **Generate `.env`** from `.env.example` with fresh random secrets, using the command block in [LOCAL_DEVELOPMENT.md, section 2](LOCAL_DEVELOPMENT.md#2-configure-environment-variables). Compose refuses to start without `S3_SECRET_ACCESS_KEY`, and that block sets it.
2. **Create the TLS certificate.** nginx mounts `./nginx/ssl` and does not start without `nginx/ssl/cert.pem` and `nginx/ssl/key.pem`. For localhost, generate a self-signed pair with the command in [LOCAL_DEVELOPMENT.md, section 3](LOCAL_DEVELOPMENT.md#3-generate-a-self-signed-tls-certificate).
3. **Build and start the stack from source:**

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
   ```

   The first build takes several minutes. To run the published images instead, follow [DOCKER_SETUP.md](DOCKER_SETUP.md).

[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) is the canonical, CI-verified copy of these commands.

**🌐 Access the application:**

| Service | URL |
|---------|-----|
| Application (through nginx; HTTP redirects to HTTPS, accept the self-signed certificate warning) | https://localhost |
| Frontend container (direct) | http://localhost:5000 |
| Backend API (direct) | http://localhost:3000 |
| Client Portal | http://localhost:5174 |
| SeaweedFS S3 API | http://localhost:8333 |

There is no pre-seeded account. Register your first account at `https://localhost/auth/signup`.

> **Client Portal note:** `docker-compose.local.yml` builds the portal with `VITE_API_BASE_URL=${VITE_API_URL:-https://localhost}/api/client-portal`, so the portal served from `http://localhost:5174` calls the API over HTTPS on `https://localhost`. This has been read from the configuration but not exercised end to end; if portal requests fail in the browser, check that you have accepted the self-signed certificate for `https://localhost` and review `CLIENT_PORTAL_ALLOWED_ORIGINS`.

**Troubleshooting:**
- nginx exits immediately: `nginx/ssl/cert.pem` or `nginx/ssl/key.pem` is missing (step 2).
- `docker compose` reports `Set S3_SECRET_ACCESS_KEY in .env`: `.env` was not generated or lacks that value (step 1).
- A port is already in use: free the ports listed under Prerequisites, or stop the other service.
- The `migrate` service refuses to run against an existing database: `worklenz-backend/scripts/compose-migrate.js` only runs on a fresh install or on a database that already has `pgmigrations` history. For databases created by older releases see `npm run migrate:bootstrap` in [Backend commands](#backend-commands).

**For detailed documentation**, see [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) (local source builds) and [DOCKER_SETUP.md](DOCKER_SETUP.md) (self-hosting with published images).

**Video Guide**: For a visual walkthrough of the local Docker deployment process, check out our [step-by-step video guide](https://www.youtube.com/watch?v=AfwAKxJbqLg).

<a id="manual-installation"></a>
### 🛠️ Manual Installation (For Development)

Use this path to run the three packages (backend, frontend, client portal) individually on your host, either for development or on a server that does not use Docker.

**📋 Prerequisites:**
- Node.js 22.12.0 or newer and npm (see [Requirements](#requirements))
- PostgreSQL 15 or newer with the `psql` client on your `PATH`
- Object storage for attachments: an S3-compatible service (for example SeaweedFS, which this repository only bundles in `docker-compose.yml`), AWS S3, or Azure Blob Storage. Docker creates the `worklenz-bucket` bucket for you; for a manual setup, create the bucket yourself and point the `STORAGE_PROVIDER` and `S3_*` (or `AZURE_STORAGE_*`) variables in `worklenz-backend/.env` at it.

**🪜 Steps:**

1. 📥 Clone the repository:
```bash
# Open a terminal and navigate to the directory where you want to clone WorklenzCustom.
cd /path/to/your/projects

git clone https://github.com/cryptoapiintegration-dotcom/WorklenzCustom.git
cd WorklenzCustom
git switch main
```

2. ⚙️ Set up environment variables:
```bash
cp worklenz-backend/.env.template worklenz-backend/.env
# Update the environment variables with your configuration
```

   The backend `.env` is required. The frontend and client portal files are optional in development because they fall back to the backend on `localhost:3000`:

   | Mode | File | Used by |
   |------|------|---------|
   | Docker Compose | `.env` in the repository root (generated from `.env.example`) | all Compose services |
   | Manual development | `worklenz-backend/.env` (from `.env.template`) | backend (required) |
   | Manual development | `worklenz-frontend/.env` (from `.env.example`), optional | Vite dev server and build |
   | Manual development | `worklenz-client-portal/.env` (from `.env.example`), optional | Vite dev server and build |

   The frontend `VITE_*` variables are read **at build time**. The Docker image additionally writes `VITE_API_URL`, `VITE_SOCKET_URL`, and `VITE_APP_VERSION` into `env-config.js` when the container starts. The client portal reads `VITE_API_BASE_URL` at build time (default `http://localhost:3000/api/client-portal`).

   **Align the backend URLs with the Vite dev server.** `worklenz-backend/.env.template` assumes port `5000`, which is the frontend port inside Docker. In manual development the frontend runs on `5173` and the client portal on `5174`, so set these variables to `http://localhost:5173` (or the matching host and path) before starting the backend:

   - `SOCKET_IO_CORS` (browser origin allowed to open the Socket.IO connection)
   - `FRONTEND_URL`
   - `HOSTNAME` (`localhost:5173`)
   - `LOGIN_SUCCESS_REDIRECT` and `LOGIN_FAILURE_REDIRECT` (when using Google login)

   When using Google or Apple login, point `GOOGLE_CALLBACK_URL` and `APPLE_CALLBACK_URL` at the **backend** origin, not the Vite server: `http://localhost:3000/secure/google/verify` and `http://localhost:3000/secure/apple/verify`. The Vite dev server proxies only `/api`, `/storage`, `/socket.io` and the `/worklenz/c` and `/worklenz/t` short links, not `/secure`, and the backend serves the OAuth routes under `/secure`. The frontend also starts the login at `VITE_API_URL/secure/google` (backend). Register the same URLs in the Google and Apple developer consoles (`worklenz-backend/.env.template` lists `APPLE_CALLBACK_URL` twice, so keep a single entry in your `.env`).

   `GOOGLE_ONE_TAP_ALLOWED_ORIGINS` already uses `5173`. Without these changes the frontend loads but socket connections and post-login redirects point at port `5000`, where nothing is listening. Also set `JWT_SECRET`, `SESSION_SECRET`, and `COOKIE_SECRET`; the server refuses to start without `JWT_SECRET`.

3. 📦 Install dependencies:
```bash
# Backend dependencies
cd worklenz-backend
npm install

# 🖥️ Frontend dependencies
cd ../worklenz-frontend
npm install

# 👥 Client portal dependencies
cd ../worklenz-client-portal
npm install
```

4. 🗄️ Set up the database:
```bash
# Create a PostgreSQL database named worklenz_db
cd ../worklenz-backend

# Execute the SQL setup files in this exact order.
# The order is intentional and is not numeric; it matches database/00_init.sh and CI.
psql -U your_username -d worklenz_db -f database/sql/0_extensions.sql
psql -U your_username -d worklenz_db -f database/sql/1_tables.sql
psql -U your_username -d worklenz_db -f database/sql/indexes.sql
psql -U your_username -d worklenz_db -f database/sql/4_functions.sql
psql -U your_username -d worklenz_db -f database/sql/triggers.sql
psql -U your_username -d worklenz_db -f database/sql/3_views.sql
psql -U your_username -d worklenz_db -f database/sql/2_dml.sql
psql -U your_username -d worklenz_db -f database/sql/5_database_user.sql

# Apply versioned migrations after the base schema is initialized
npm run migrate:up
```

   `npm run migrate:up` (migrations in `worklenz-backend/database/pg-migrations/`, run by `node-pg-migrate`) is the authoritative migration mechanism. The loose SQL files in `database/sql/migrations/` are not part of this flow. In Docker, the `db` container runs `database/00_init.sh` once on an empty volume and the `migrate` service then runs the same `pg-migrations`.

5. ▶️ Start the development servers (one terminal each):
```bash
# Backend (builds, watches, and auto-restarts) - http://localhost:3000
cd worklenz-backend
npm run dev

# Frontend - http://localhost:5173
cd worklenz-frontend
npm run dev

# Client portal - http://localhost:5174
cd worklenz-client-portal
npm run dev
```

6. 🌐 Access the applications:
   - Main application: http://localhost:5173 (Vite dev server, proxies `/api`, `/socket.io`, and `/storage` to the backend on `3000`)
   - Client Portal: http://localhost:5174
   - Backend API: http://localhost:3000

7. 👤 Create your first account. No account is seeded, so open http://localhost:5173/auth/signup and register. A test client-portal user can be created with `worklenz-backend/database/create-test-client-user.sql`; to invite real clients, configure SMTP and `CLIENT_PORTAL_HOSTNAME` as described in [Self-hosted features and email](#self-hosted-features-and-email-optional), and add any extra browser origins to `CLIENT_PORTAL_ALLOWED_ORIGINS`.

#### Self-hosted features and email (optional)

The OSS distribution is self-hosted by default. Planner, Finance, and Client
Portal are included for every organization; do not change
`WORKLENZ_DEPLOYMENT_MODE=self_hosted`.

Email invitations use the SMTP relay you configure in
`worklenz-backend/.env`:

```env
EMAIL_PROVIDER=smtp
EMAIL_FROM="Worklenz <noreply@your-domain.com>"
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-username
SMTP_PASSWORD=your-smtp-password
CLIENT_PORTAL_HOSTNAME=client.your-domain.com
```

Use `SMTP_SECURE=true` for an implicit-TLS SMTP service (normally port 465).
For submission with STARTTLS, use port 587 and leave it `false`.

#### Backend commands

Run these from `worklenz-backend`:

| Command | Purpose |
|---------|---------|
| `npm run dev` | Compile, watch, and auto-restart the API |
| `npm run build` / `npm start` | Production build into `build/` and start from `build/bin/www.js` |
| `npm run migrate:up` / `migrate:down` | Apply all pending migrations / roll back one |
| `npm run migrate:create` | Create a new migration |
| `npm run migrate:bootstrap` | One-time step for databases created before `node-pg-migrate` was adopted: re-seeds the `pgmigrations` table from the files in `database/pg-migrations/`. Back up first and read the header of `scripts/migrate-bootstrap.js`. |
| `npm run migrate:addons`, `npm run build:addons` | Migrate and build addons installed in `addons/` |
| `npm test` | Backend tests (Jest) |

See `worklenz-backend/package.json` for the complete list.

#### Testing and linting

Run these locally from each package directory. They are not an exact copy of CI: the workflows run a subset or a variation, as noted below.

| Package | Local commands | What CI runs |
|---------|----------------|--------------|
| `worklenz-backend` | `npm test` (Jest; needs the PostgreSQL schema from step 4) | `fork-ci.yaml` (Backend Tests) runs `npx jest --coverage=false --ci` with a `--testPathIgnorePatterns` list that skips known failing specs, against a prepared PostgreSQL service. |
| `worklenz-frontend` | `npm run test:run`, `npm run lint` (oxlint), `npm run type-check`, `npm run format:check`, `npm run locales:validate` | `fork-ci.yaml` (Frontend Tests) runs only `npx vitest run` with about 22 `--exclude` test files. Lint runs in `ci.yaml`; `type-check`, `format:check` and `locales:validate` are not run in `fork-ci.yaml` (the frontend `prebuild` hook validates locales during builds). |
| `worklenz-client-portal` | `npm run lint` (`--max-warnings 0`), `npm run test:run` | `fork-ci.yaml` (Client Portal Lint & Tests) runs `npm run lint` and `npm run test:run`, the same commands. |

Because of the ignore and exclude lists, a full local run can report failures that CI skips. Check `.github/workflows/fork-ci.yaml` and `.github/workflows/ci.yaml` for the exact invocations.

#### Production server (without Docker)

For a production server, build the applications and run the backend through a
process manager such as systemd or PM2. Do not leave `npm start` running only in
an SSH session.

```bash
cd worklenz-backend
npm run build        # requires worklenz-backend/.env to exist: the build copies it into build/
npm run migrate:up

cd ../worklenz-frontend
npm run build

cd ../worklenz-client-portal
npm run build
```

Notes on the builds:

- The backend build copies `.env` into `build/` (`copy:config`), so create and fill `worklenz-backend/.env` first.
- The frontend `prebuild` hook validates the locale files (`locales:validate`, `locales:usage`, `locales:compare --strict`, `locales:untranslated --strict`, `locales:interpolation --strict`, `locales:test`). A build fails if a locale check fails.
- Set `VITE_*` values (for example `VITE_API_URL`) before running the frontend and portal builds; they are baked into the output.
- The frontend build allows up to 2 GiB of Node heap, or 4 GiB when it generates source maps (`VITE_GENERATE_SOURCEMAP=true` or `VITE_SENTRY_AUTH_TOKEN`); `BUILD_HEAP_MB` overrides either. The portal build allows up to 4 GiB.

The frontend production files are written to `worklenz-frontend/build`, and the
client portal files to `worklenz-client-portal/dist`. Configure your web server
to serve both directories (for example the portal on its own hostname, matching
`CLIENT_PORTAL_HOSTNAME`) and proxy `/api` and `/socket.io` to the backend.
Configure the process manager to run `npm start` from the `worklenz-backend`
directory.

To update a manual deployment, back up the database, then pull the latest
`main` branch, rebuild all three applications, apply migrations, and restart the
backend process:

```bash
cd /path/to/your/projects/WorklenzCustom
git pull --ff-only origin main

cd worklenz-backend
npm ci
npm run build
npm run migrate:up

cd ../worklenz-frontend
npm ci
npm run build

cd ../worklenz-client-portal
npm ci
npm run build
```

## 🚢 Deployment

### 🏠 Local Development

For local development from source in Docker, follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

### 🌍 Production Deployment

For a public deployment, configure your domain, HTTPS certificate, firewall,
secrets, and backups before starting the stack. The supplied Compose file
publishes application and storage ports in addition to nginx. See the
[Docker setup guide](DOCKER_SETUP.md) for the prerequisites and setup steps.
The bundled database backup does not include attachments; back up the
SeaweedFS data separately.

## ⚙️ Configuration

### Environment Variables

Which file you edit depends on how you run Worklenz (see the table under [Manual Installation](#manual-installation)):

- **Docker Compose:** the root `.env`, generated from the root `.env.example`. Follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) (from source) or [DOCKER_SETUP.md](DOCKER_SETUP.md) (published images).
- **Manual development:** `worklenz-backend/.env` from `worklenz-backend/.env.template`, plus the optional `worklenz-frontend/.env` and `worklenz-client-portal/.env` from their `.env.example` files.

**📂 Key Configuration Areas:**

- **Infrastructure**: The supplied Compose file starts bundled PostgreSQL and SeaweedFS; external services require changes to Compose.
- **OSS Feature Entitlement**: `WORKLENZ_DEPLOYMENT_MODE=self_hosted` enables
  Planner, Finance, and Client Portal for all organizations
- **Domain & URLs**: Configure for localhost or production domain
- **Database**: PostgreSQL credentials and connection settings
- **Security Secrets**: Session, cookie, and JWT secrets (generated by `quick-setup.sh` or `./manage.sh auto-configure`, or with the `openssl` commands in [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md))
- **Storage**: SeaweedFS (default), AWS S3, or Azure Blob Storage
- **SSL/TLS**: Externally provisioned certificate for production, self-signed for localhost
- **Backups**: The Compose database backup retains SQL files for 30 days; back up attachments separately
- **Optional Features**: Google OAuth, reCAPTCHA, email notifications

**OSS entitlement and email defaults:**

- `WORKLENZ_DEPLOYMENT_MODE`: always `self_hosted` in this public distribution;
  this enables Planner, Finance, and Client Portal for all organizations.
- `WORKLENZ_SIMPLIFIED_UI`: `false` by default. Set to exactly `true` to simplify
  the UI: only the List, Board and Members project tabs, no time-tracking timers,
  and no Time Log tab or Billable / Recurring / Time Estimation controls in the
  Task Drawer. UI-only; backend APIs stay functional. The frontend reads it from
  the unauthenticated `GET /api/v1/public/config` endpoint.
- `EMAIL_PROVIDER`: `smtp`; configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD`, and `EMAIL_FROM` before sending invitations.
- `CLIENT_PORTAL_HOSTNAME`: public client-portal hostname used in invitation and
  password-reset links.

**⚡ Quick Configuration:**

```bash
# Auto-generate all secrets and configure based on DOMAIN in .env (Docker Compose setups)
./manage.sh auto-configure

# Or manually generate secrets
openssl rand -hex 32  # Use for SESSION_SECRET, COOKIE_SECRET, JWT_SECRET
```

**📌 Important Variables:**

- `DOMAIN`: Your domain (localhost for local testing)
- `WORKLENZ_DEPLOYMENT_MODE`: self_hosted (OSS default; do not change)
- `STORAGE_PROVIDER`: s3 (SeaweedFS/AWS), azure, or local (comment attachments on the backend's disk)
- `STORAGE_LOCAL_URL`: public origin of the app, used in file links with `STORAGE_PROVIDER=local`
- `S3_PUBLIC_URL`: externally reachable bucket URL used in attachment links

For a complete list of variables with detailed documentation, see the root `.env.example` (Docker) or `worklenz-backend/.env.template` (manual).

### Helper Scripts

| Script | Purpose |
|--------|---------|
| `quick-setup.sh` | Checks for `.env`, generates secrets, configures URLs from `DOMAIN`, prepares the certificate, and starts the stack (see [DOCKER_SETUP.md](DOCKER_SETUP.md)) |
| `manage.sh` | Interactive management menu; also accepts commands such as `auto-configure` (run `./manage.sh help` for the list) |
| `deploy.sh` | Non-Docker deployment helper: `git pull`, `npm ci`, and build for `--frontend`, `--client-portal`, `--backend`, or `--all` (default); `--skip-git` skips the pull (run `./deploy.sh --help`) |
| `start.sh`, `stop.sh` (and `.bat` variants) | Start and stop the Docker Compose stack |
| `update-docker-env.sh [hostname] [use_ssl]` | Updates the root environment file used by Docker Compose |
| `backup.sh` | Writes a database dump into `./pg_backups` |

`./manage.sh help` and the header comment of each script describe their options. The from-source flow in [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) uses none of them and is the one verified by CI.

## 🪣 SeaweedFS Integration

The Docker setup uses SeaweedFS as its bundled S3-compatible object storage service. The default bucket is created automatically when the service starts.

### 🔧 Working with SeaweedFS

SeaweedFS exposes an S3-compatible API on port `8333`. Worklenz uses a private container endpoint for API calls and a separate public bucket URL for attachment links.

- **🖥️ S3 API**: http://localhost:8333
- **Access key**: configured with `S3_ACCESS_KEY_ID`
- **Secret key**: configured with `S3_SECRET_ACCESS_KEY`

- **🪣 Default Bucket**: worklenz-bucket (created automatically when the containers start)
- **🔓 Read access**: attachment links are unsigned, so the Compose setup lets anyone who can reach port 8333 and knows a file URL download that file. Listing, uploading and deleting still require the access keys. Restrict the port at your firewall if that is not acceptable.

### ⬆️ Upgrading from MinIO

SeaweedFS uses a different on-disk format. An existing `worklenz_minio_data`
Docker volume is intentionally left untouched and is not mounted into
SeaweedFS. Copy existing objects through the S3 API before removing the old
volume; do not copy the raw volume contents into `worklenz_seaweedfs_data`.

### 🛠️ Backend Storage Configuration

The backend is pre-configured to use SeaweedFS with the following settings:

```javascript
export const REGION = process.env.S3_REGION || process.env.AWS_REGION || "us-east-1";
export const BUCKET = process.env.S3_BUCKET || "worklenz-bucket";
export const S3_ENDPOINT = process.env.S3_ENDPOINT;
export const S3_URL = process.env.S3_PUBLIC_URL || process.env.S3_URL;
export const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID || "";
export const S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY || "";
```

## 🔒 Security

Worklenz is built with security in mind:

- 🔐 Non-root Docker containers
- 🌐 Compose networking (the default file also publishes backend, frontend, client-portal, and storage ports; restrict access at your firewall)
- 🔑 SSL/TLS (provide and renew a certificate for production; self-signed for localhost)
- 🛡️ Rate limiting on API and login endpoints
- 🔒 Security headers (HSTS, CSP, X-Frame-Options, etc.)
- 🗝️ Auto-generated secure secrets via `openssl rand -hex 32`

Found a security vulnerability? Please **do not** open a public issue. Email us at [info@worklenz.com](mailto:info@worklenz.com) instead. We take all legitimate reports seriously.
<br>

## 📈 Analytics

Worklenz-operated deployments use Google Analytics, Mixpanel, and Microsoft Clarity to understand application usage. The behavior below describes the source in this repository; published images may contain a different version.

**What we track:**
- 📊 Usage statistics
- 🗺️ Page views and navigation patterns
- 🧩 Feature usage
- 💻 Browser and device information

**Privacy and consent:**
- Google Analytics loads only on Worklenz-operated production and test hosts, without waiting for the cookie choice. Microsoft Clarity is restricted to the production host and uses the cookie consent setting.
- Mixpanel initializes when a valid `VITE_MIXPANEL_TOKEN` is included in the frontend build, including on self-hosted installations. Leave it unset when building to disable Mixpanel. Its initialization does not wait for the cookie banner choice.
- 🔎 Analytics data may include identifiers such as cookies, IP-derived location, and device details. Data is handled according to the providers' policies, including [Google's Privacy Policy](https://policies.google.com/privacy).
<br/>

## 🤝 Contributing
We love contributions from the community! Here's how you can help:

- 🐛 [Report bugs](https://github.com/cryptoapiintegration-dotcom/WorklenzCustom/issues/new)
- ✨ [Request features](https://github.com/cryptoapiintegration-dotcom/WorklenzCustom/issues/new)
- 📖 Improve the documentation
- 💬 Share Worklenz with your team or write about it

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a pull request. Pull requests target the `main` branch.
<br>

## Contributors
Thanks to everyone who has contributed to Worklenz! 💙

[![Contributors](https://contrib.rocks/image?repo=cryptoapiintegration-dotcom/WorklenzCustom)](https://github.com/cryptoapiintegration-dotcom/WorklenzCustom/graphs/contributors)
<br>

## 💙 Community
Join the Worklenz community:

- 💬 [Discord Server](https://discord.gg/6Qmm839mgr) - chat with contributors and users
- 🐙 [GitHub Discussions](https://github.com/Worklenz/worklenz/discussions) - longer form conversations
- 🐦 Follow updates on our [website](https://worklenz.com)

We follow a [Code of Conduct](CODE_OF_CONDUCT.md) across all community spaces.
<br>

## 📄 License

Worklenz is open source, released under the [GNU Affero General Public License v3.0](LICENSE).

By contributing to Worklenz, you agree your contributions will be licensed under AGPL v3.0.
<br>

---
<br>
<div align="center">
  <strong>Built with 💙 by the Worklenz team and amazing contributors around the world.</strong>
  <br/>
  <a href="https://worklenz.com">www.worklenz.com</a>
</div>
