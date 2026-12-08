# Setting up development environment

> **Recommended path for local development:** Follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) to build and run WorklenzCustom locally in Docker from source with PostgreSQL, SeaweedFS, migrations, and Nginx pre-configured.

Use the manual steps below only if you prefer running Node.js and PostgreSQL directly on your host machine.

## Requirements

- Node.js version v22.12.0 or newer - [Node.js](https://nodejs.org/en/download/)
- PostgreSQL version v15 or newer - [PostgreSQL](https://www.postgresql.org/download/)
- S3-compatible storage (SeaweedFS is bundled with Docker) for file storage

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
   
4. Navigate to [http://localhost:5173](http://localhost:5173) (development server)

### Backend installation
   
1. **Navigate to the backend project directory:**

   ```bash
   cd worklenz-backend
   ```

2. **Open your IDE:**

   Open the project directory in your preferred code editor or IDE like Visual Studio Code.

3. **Configure Environment Variables:**

   - Create a copy of the `.env.template` file and name it `.env`.
   - Update the required fields in `.env` with your specific configuration.

4. **Set up Database**
   - Create a new database named `worklenz_db` on your local PostgreSQL server. 
   - Update the database connection details in your `.env` file.
   - Execute the SQL setup files in the correct order:
   
   ```bash
   # From your PostgreSQL client or command line
   psql -U your_username -d worklenz_db -f database/sql/0_extensions.sql
   psql -U your_username -d worklenz_db -f database/sql/1_tables.sql
   psql -U your_username -d worklenz_db -f database/sql/indexes.sql
   psql -U your_username -d worklenz_db -f database/sql/4_functions.sql
   psql -U your_username -d worklenz_db -f database/sql/triggers.sql
   psql -U your_username -d worklenz_db -f database/sql/3_views.sql
   psql -U your_username -d worklenz_db -f database/sql/2_dml.sql
   psql -U your_username -d worklenz_db -f database/sql/5_database_user.sql
   ```
   
   Then apply versioned migrations:

   ```bash
   npm run migrate:up
   ```

   > Note: `database/00_init.sh` is intended for PostgreSQL container initialization (`/docker-entrypoint-initdb.d`) and is run automatically by Docker Compose.

5. **Install Dependencies:**

   ```bash
   npm install
   ```

6. **Run the Development Server:**

   ```bash
   npm run dev
   ```

   This starts the development server allowing you to work on the project.

7. **Run the Production Server:**

   **a. Build the project:**

   ```bash
   npm run build
   ```

   This will compile the TypeScript code into JavaScript for production use.

   **b. Start the production server:**

   ```bash
   npm start
   ```

## Docker Setup (Recommended)

For local development built from source, follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).
For self-hosting with published images, follow [DOCKER_SETUP.md](DOCKER_SETUP.md).
The Compose stack requires a configured `.env` file and an nginx certificate
before startup.
