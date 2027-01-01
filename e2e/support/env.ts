import path from 'node:path';

/** Shared settings for the Playwright config, fixtures and DB helpers. */

export const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT ?? 3000);
export const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT ?? 4173);

// `localhost` (not 127.0.0.1) on purpose: the backend session cookie is host-scoped, and
// localhost:3000 and localhost:4173 are same-site, so API calls and the UI share one session.
export const API_URL = `http://localhost:${BACKEND_PORT}`;
export const APP_URL = `http://localhost:${FRONTEND_PORT}`;

export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const BACKEND_DIR = path.join(REPO_ROOT, 'worklenz-backend');
export const FRONTEND_DIR = path.join(REPO_ROOT, 'worklenz-frontend');
export const E2E_DIR = path.resolve(__dirname, '..');

export const DB = {
  host: process.env.E2E_DB_HOST ?? '127.0.0.1',
  port: Number(process.env.E2E_DB_PORT ?? 5432),
  user: process.env.E2E_DB_USER ?? 'postgres',
  password: process.env.E2E_DB_PASSWORD ?? 'password',
  name: process.env.E2E_DB_NAME ?? 'worklenz_e2e',
};

/**
 * `E2E_STORAGE=s3` runs the `*.s3.spec.ts` files with uploads in an S3-compatible storage
 * (scripts/setup-s3.mjs); without it every other spec runs with uploads on the backend's disk.
 */
export const USE_S3 = process.env.E2E_STORAGE === 's3';

export const S3 = {
  endpoint: process.env.E2E_S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  bucket: process.env.E2E_S3_BUCKET ?? 'worklenz-e2e',
  accessKeyId: process.env.E2E_S3_ACCESS_KEY_ID ?? 'worklenz',
  secretAccessKey: process.env.E2E_S3_SECRET_ACCESS_KEY ?? 'e2e-s3-secret',
};

/** Unique per `playwright test` invocation; used to derive unique e-mails and names. */
export function runId(): string {
  return process.env.E2E_RUN_ID ?? 'local';
}

export const PASSWORD = 'Password123!';
