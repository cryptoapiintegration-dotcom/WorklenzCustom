# Local Development Guide (Docker from Source)

This guide walks through building and running **WorklenzCustom** locally in Docker directly from the source code of your checked-out branch.

Unlike running `docker-compose.yml` alone (which pulls pre-built upstream images), combining it with `docker-compose.local.yml` builds `frontend`, `backend`, `migrate` (using the same locally built backend image so fork migrations run), and `client-portal` from your working tree.

> **Keeping this guide in sync:** The `Local Development Verification` GitHub Actions workflow extracts and runs the marked command blocks in this file on every pull request that touches startup files. If you change startup behavior, update this guide in the same PR.

## Prerequisites

- **Docker Engine** and **Docker Compose plugin** (verified in CI on Docker Engine `29.4.2` and Docker Compose `v5.1.3`; `docker compose config` also verified on Docker Compose `v2.40.3`)
- **Git** (verified in CI on `2.56.1`)
- **OpenSSL** (verified in CI on `3.5.5`, used to generate secrets and a self-signed TLS certificate)
- **Memory for Docker:** at least **6 GiB RAM** (**8 GiB recommended**) allocated to the Docker daemon (measured in CI during parallel `up -d --build`: `~5.0–5.4 GiB` peak / `+4.0–4.5 GiB` over baseline on a `15 GiB` runner; the `frontend` build caps its heap with `--max-old-space-size=2048` (`4096` with source maps), the `client-portal` build with `--max-old-space-size=4096`)
- **Free host ports:** `80`, `443`, `3000`, `5000`, `5174`, `8333`
- **Internet access** on first build/startup to pull base images, npm packages, and `dos2unix` in the PostgreSQL container

## 1. Clone the Repository

```bash
git clone https://github.com/cryptoapiintegration-dotcom/WorklenzCustom.git
cd WorklenzCustom
```

Switch to your feature branch if you are developing on one:

```bash
git switch <your-branch>
```

## 2. Configure Environment Variables

Generate `.env` from `.env.example` with fresh random secrets (non-interactive, works on both Linux and macOS):

<!-- local-dev:env -->
```bash
DB_PASS=$(openssl rand -hex 16)
SESS_SEC=$(openssl rand -hex 32)
COOK_SEC=$(openssl rand -hex 32)
JWT_SEC=$(openssl rand -hex 32)
ENC_KEY=$(openssl rand -hex 32)
S3_SEC=$(openssl rand -hex 24)
sed \
  -e "s|^DB_PASSWORD=.*|DB_PASSWORD=${DB_PASS}|" \
  -e "s|^SESSION_SECRET=.*|SESSION_SECRET=${SESS_SEC}|" \
  -e "s|^COOKIE_SECRET=.*|COOKIE_SECRET=${COOK_SEC}|" \
  -e "s|^JWT_SECRET=.*|JWT_SECRET=${JWT_SEC}|" \
  -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=${ENC_KEY}|" \
  -e "s|^S3_SECRET_ACCESS_KEY=.*|S3_SECRET_ACCESS_KEY=${S3_SEC}|" \
  .env.example > .env
```
<!-- /local-dev:env -->

Uploaded files go to SeaweedFS by default (`STORAGE_PROVIDER=s3`). To keep task comment attachments on the backend's disk instead, set the following in `.env`:

```bash
STORAGE_PROVIDER=local
STORAGE_LOCAL_URL=https://localhost   # public origin of the app
```

The files are written to `/app/storage` in the backend container, which is mounted on the `worklenz_app_storage` volume so that they survive container re-creation, and nginx proxies `/storage/` to the backend. Task files, project files, exports and the client portal still need S3. Run the stack from source as described below: the published 3.4.4 backend image does not support comment uploads on local storage.

Optional provisioning settings stay as in `.env.example`: the API is disabled while `WORKLENZ_PROVISIONING_API_KEY` is empty, and `WORKLENZ_PROVISIONING_SERVICE_TOKEN_ACCESS` (default `false`) matters only with `WORKLENZ_DEPLOYMENT_MODE=cloud` (see [`provisioning-api.md`](worklenz-backend/docs/provisioning-api.md)).

## 3. Generate a Self-Signed TLS Certificate

Nginx requires `nginx/ssl/cert.pem` and `nginx/ssl/key.pem` before starting. For local development only, create a self-signed certificate for `localhost`:

<!-- local-dev:ssl -->
```bash
mkdir -p nginx/ssl
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout nginx/ssl/key.pem -out nginx/ssl/cert.pem \
  -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'
```
<!-- /local-dev:ssl -->

## 4. Build and Start the Stack

Build all application images from your local source and start the full stack (PostgreSQL, SeaweedFS, migrations, backend, frontend, client portal, nginx, and database backup):

<!-- local-dev:start -->
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```
<!-- /local-dev:start -->

The first build takes several minutes while Docker compiles the backend, frontend, and client portal.

## 5. Open the Application and Sign In

- **Main application:** `https://localhost` (HTTP on port `80` redirects to HTTPS; accept the browser warning for the self-signed certificate)
- **Client Portal:** `http://localhost:5174`
- **SeaweedFS S3 API:** `http://localhost:8333`

There is **no pre-seeded user account**. To log in for the first time:

1. Open `https://localhost/auth/signup`.
2. Create an account with your name, email, and a strong password (reCAPTCHA is disabled by default, and SMTP delivery is not required for registration to succeed).
3. Sign in at `https://localhost/auth/login` (or continue directly from the authenticated session created on signup).

## 6. Rebuild After Code Changes

After editing source files, rebuild and recreate only the affected service:

- **Frontend (`worklenz-frontend/`):**

<!-- local-dev:rebuild-frontend -->
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build frontend
```
<!-- /local-dev:rebuild-frontend -->

  Then perform a hard refresh (`Ctrl+Shift+R` / `Cmd+Shift+R`) on `https://localhost` so the browser does not serve cached static assets.

- **Backend (`worklenz-backend/`):**

<!-- local-dev:rebuild-backend -->
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build backend
```
<!-- /local-dev:rebuild-backend -->

  If you also added or modified database migrations under `worklenz-backend/database/pg-migrations/`, rebuild and re-run `migrate` before starting `backend`. The files in `worklenz-backend/database/sql/` only initialise an empty database, so an existing local database receives function changes (such as `update_task`, or the comment and assignment notification functions of `1799000000000_task_event_notifications.js`) and new columns (such as those of `1798800000000_add_service_token_issuer.js`, which the service token endpoints and bearer authentication read) and new tables (such as `workday_sessions` of `1798950000000_create_workday_sessions.js`, which the header Run/Stop control and the Attendance page read, and `task_comment_reads` with the `team_members.comment_unread_since` column of `1799100000000_create_task_comment_reads.js`, which the task comment list and its read endpoint use) and new indexes (such as that of `1799200000000_user_notifications_activity_index.js`, which serves the Home Inbox Activity feed) through these migrations:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build migrate backend
```

- **Client Portal (`worklenz-client-portal/`):**

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build client-portal
```

## 7. Check Status and Logs

Inspect container health and states:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml ps
```

Follow all service logs (or pass a service name such as `backend`, `frontend`, `migrate`, `db`, or `nginx`):

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml logs -f
docker compose -f docker-compose.yml -f docker-compose.local.yml logs --tail=100 migrate backend
```

## 8. Stop or Reset the Stack

- **Stop and remove containers while preserving all database and storage data:**

<!-- local-dev:stop -->
```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml down
```
<!-- /local-dev:stop -->

- **Full reset (WARNING — permanent data loss):** deletes all Docker volumes (`worklenz_postgres_data`, `worklenz_app_storage`, `worklenz_seaweedfs_data`) and wipes every local account, project, task, and uploaded file:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml down -v
```

> Note: `db-backup` writes daily SQL dumps to `./pg_backups`. Remove any files in `./pg_backups` as well if you want a completely blank database on the next startup.
