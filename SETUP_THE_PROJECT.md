# Setting up development environment

> **Recommended path for local development:** Follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) to build and run WorklenzCustom locally in Docker from source with PostgreSQL, SeaweedFS, migrations, and Nginx pre-configured.

Use the manual steps below only if you prefer running Node.js and PostgreSQL directly on your host machine.

## Requirements

- Node.js version v22.12.0 or newer - [Node.js](https://nodejs.org/en/download/)
- PostgreSQL version v15 or newer - [PostgreSQL](https://www.postgresql.org/download/)
- The `psql` client tools (used in the database step below)
- S3-compatible storage (SeaweedFS is bundled only in `docker-compose.yml`), AWS S3, or Azure Blob Storage for file storage. For a manual setup, create the bucket yourself and configure the `STORAGE_PROVIDER` and `S3_*` (or `AZURE_STORAGE_*`) variables in `worklenz-backend/.env`.

The repository has three packages: `worklenz-backend` (API, port `3000`), `worklenz-frontend` (Vite, port `5173`), and `worklenz-client-portal` (Vite, port `5174`). Set up the backend first. The [README](README.md#manual-installation) has the full walkthrough, an environment-file table, and production build notes.

## Prerequisites

- `$ npm install -g typescript` (optional, but recommended)

## Installation
**Clone the repository:**

   ```bash
   git clone https://github.com/cryptoapiintegration-dotcom/WorklenzCustom.git
   cd WorklenzCustom
   ```

### Frontend installation

1. **Navigate to the frontend project directory:**

   ```bash
   cd worklenz-frontend
   ```
2. **Install dependencies:**

   ```bash
   npm install
   ```
   
3. **Run the frontend:**
   ```bash
   npm start
   ```
   
4. Navigate to [http://localhost:5173](http://localhost:5173) (development server). It proxies `/api`, `/socket.io`, and `/storage` to the backend on `http://localhost:3000` (override with `VITE_API_URL` / `VITE_SOCKET_URL`, see `worklenz-frontend/.env.example`; the `.env` file is optional).

   `npm start` and `npm run dev` both run `vite dev`. The Docker frontend listens on port `5000` instead.

### Backend installation
   
1. **Navigate to the backend project directory:**

   ```bash
   cd worklenz-backend
   ```

2. **Open your IDE:**

   Open the project directory in your preferred code editor or IDE like Visual Studio Code.

3. **Configure Environment Variables:**

   - Create a copy of the `.env.template` file and name it `.env`.
   - Update the required fields in `.env` with your specific configuration. At minimum set the `DB_*` connection values, `SESSION_SECRET`, `COOKIE_SECRET`, and `JWT_SECRET` (the server refuses to start without `JWT_SECRET`).
   - The template assumes the Docker frontend on port `5000`. For manual development with the Vite server on `5173`, change `SOCKET_IO_CORS`, `FRONTEND_URL`, `HOSTNAME`, `LOGIN_SUCCESS_REDIRECT`, and `LOGIN_FAILURE_REDIRECT` to use `localhost:5173`; otherwise socket connections and post-login redirects point at a port where nothing listens.
   - For Google or Apple login, set `GOOGLE_CALLBACK_URL` and `APPLE_CALLBACK_URL` to the backend origin (`http://localhost:3000/secure/google/verify` and `http://localhost:3000/secure/apple/verify`). The Vite dev server does not proxy `/secure`. `.env.template` defines `APPLE_CALLBACK_URL` twice; keep a single entry in your `.env`.

4. **Set up Database**
   - Create a new database named `worklenz_db` on your local PostgreSQL server. 
   - Update the database connection details in your `.env` file.
   - Execute the SQL setup files in the correct order:
   
   ```bash
   # From your PostgreSQL client or command line.
   # The order below is intentional (it is not numeric) and matches database/00_init.sh and CI.
   psql -U your_username -d worklenz_db -f database/sql/0_extensions.sql
   psql -U your_username -d worklenz_db -f database/sql/1_tables.sql
   psql -U your_username -d worklenz_db -f database/sql/indexes.sql
   psql -U your_username -d worklenz_db -f database/sql/4_functions.sql
   psql -U your_username -d worklenz_db -f database/sql/triggers.sql
   psql -U your_username -d worklenz_db -f database/sql/3_views.sql
   psql -U your_username -d worklenz_db -f database/sql/2_dml.sql
   psql -U your_username -d worklenz_db -f database/sql/5_database_user.sql
   ```
   
   > Note: `database/00_init.sh` is intended for PostgreSQL container initialization (`/docker-entrypoint-initdb.d`) and is run automatically by Docker Compose.

5. **Install Dependencies:**

   ```bash
   npm install
   ```

6. **Apply Versioned Migrations:**

   ```bash
   npm run migrate:up
   ```

7. **Run the Development Server:**

   ```bash
   npm run dev
   ```

   This starts the development server allowing you to work on the project.

   After the backend is running, register your first account at http://localhost:5173/auth/signup (no account is seeded).

8. **Run the Production Server:**

   **a. Build the project:**

   ```bash
   npm run build
   ```

   This will compile the TypeScript code into JavaScript for production use. The build copies `.env` into `build/`, so `.env` must exist first.

   **b. Start the production server:**

   ```bash
   npm start
   ```

### Client portal installation

1. **Navigate to the client portal project directory:**

   ```bash
   cd worklenz-client-portal
   ```
2. **Install dependencies:**

   ```bash
   npm install
   ```
3. **Run the client portal:**

   ```bash
   npm run dev
   ```
4. Navigate to [http://localhost:5174](http://localhost:5174). The API base URL defaults to `http://localhost:3000/api/client-portal`; override it with `VITE_API_BASE_URL` in `worklenz-client-portal/.env` (see `.env.example`).
5. For a production build, run `npm run build`; the output is written to `worklenz-client-portal/dist`.

### Frontend production build

`npm run build` in `worklenz-frontend` writes to `worklenz-frontend/build`. Its `prebuild` hook runs the locale checks (`locales:validate`, `locales:usage`, `locales:compare`, `locales:untranslated`, `locales:interpolation`, `locales:test`), so a locale problem fails the build. `VITE_*` values are read at build time.

## Docker Setup (Recommended)

For local development built from source, follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).
For self-hosting with published images, follow [DOCKER_SETUP.md](DOCKER_SETUP.md).
The Compose stack requires a configured `.env` file and an nginx certificate
before startup.
