#!/usr/bin/env node
// One-command database reset for the E2E suite.
//
//   node scripts/reset-db.mjs        (or: npm run db:reset)
//
// Drops and recreates the E2E database, applies the Worklenz schema/seed SQL in the same order
// as the `backend-tests` job in .github/workflows/fork-ci.yaml, then runs the backend migrations.
// Uses the `pg` driver so no `psql` binary is required. Connection settings come from the same
// E2E_DB_* variables the Playwright config passes to the backend (defaults match the docker snippet
// in e2e/README.md).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const backendDir = path.join(repoRoot, 'worklenz-backend');

const db = {
  host: process.env.E2E_DB_HOST ?? '127.0.0.1',
  port: Number(process.env.E2E_DB_PORT ?? 5432),
  user: process.env.E2E_DB_USER ?? 'postgres',
  password: process.env.E2E_DB_PASSWORD ?? 'password',
  name: process.env.E2E_DB_NAME ?? 'worklenz_e2e',
};

const SQL_FILES = [
  '0_extensions.sql',
  '1_tables.sql',
  'indexes.sql',
  '4_functions.sql',
  'triggers.sql',
  '3_views.sql',
  '2_dml.sql',
  '5_database_user.sql',
];

const quoteIdent = (value) => `"${value.replace(/"/g, '""')}"`;
const t0 = Date.now();
const log = (message) => console.log(`[reset-db +${((Date.now() - t0) / 1000).toFixed(1)}s] ${message}`);

async function connect(database) {
  const client = new pg.Client({ host: db.host, port: db.port, user: db.user, password: db.password, database });
  await client.connect();
  return client;
}

async function recreateDatabase() {
  const admin = await connect('postgres');
  try {
    await admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [db.name],
    );
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(db.name)}`);
    // 5_database_user.sql creates this cluster-level role; drop it so the script is re-runnable.
    await admin.query('DROP ROLE IF EXISTS worklenz_client');
    await admin.query(`CREATE DATABASE ${quoteIdent(db.name)}`);
  } finally {
    await admin.end();
  }
  log(`database ${db.name} recreated`);
}

async function applySchema() {
  const client = await connect(db.name);
  try {
    for (const file of SQL_FILES) {
      const sql = readFileSync(path.join(backendDir, 'database', 'sql', file), 'utf8');
      try {
        await client.query(sql);
      } catch (error) {
        throw new Error(`Applying ${file} failed: ${error.message}`);
      }
      log(`applied ${file}`);
    }
  } finally {
    await client.end();
  }
}

function runMigrations() {
  const result = spawnSync('npm', ['run', 'migrate:up'], {
    cwd: backendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      DB_HOST: db.host,
      DB_PORT: String(db.port),
      DB_USER: db.user,
      DB_PASSWORD: db.password,
      DB_NAME: db.name,
      WORKLENZ_DEPLOYMENT_MODE: 'self_hosted',
    },
  });
  if (result.status !== 0) {
    throw new Error(`npm run migrate:up exited with ${result.status}`);
  }
  log('migrations applied');
}

await recreateDatabase();
await applySchema();
runMigrations();
log('done');
