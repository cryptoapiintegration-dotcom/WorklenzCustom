import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import {
  API_URL,
  APP_URL,
  BACKEND_DIR,
  BACKEND_PORT,
  DB,
  E2E_DIR,
  FRONTEND_DIR,
  FRONTEND_PORT,
  S3,
  USE_S3,
} from './support/env';

// Set once in the main process; workers inherit it, so every worker derives the same run id.
process.env.E2E_RUN_ID ??= Date.now().toString(36);

const isCI = Boolean(process.env.CI);
const backendLog = path.join(E2E_DIR, 'logs', 'backend.log');

export default defineConfig({
  testDir: './tests',
  testMatch: USE_S3 ? '**/*.s3.spec.ts' : '**/*.spec.ts',
  testIgnore: USE_S3 ? [] : ['**/*.s3.spec.ts'],
  outputDir: './test-results',
  // Specs run in parallel (one spec file per scenario); tests inside a file stay in order.
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? (isCI ? 2 : 1)),
  retries: 0,
  forbidOnly: isCI,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: APP_URL,
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
    headless: true,
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    {
      // Backend: built with `npm run build:dev` (see README). Readiness is polled over HTTP.
      command: `mkdir -p "${path.dirname(backendLog)}" && node build/bin/www.js > "${backendLog}" 2>&1`,
      cwd: BACKEND_DIR,
      url: `${API_URL}/public/health`,
      reuseExistingServer: !isCI,
      timeout: 120_000,
      env: {
        ...(process.env as Record<string, string>),
        NODE_ENV: 'development',
        PORT: String(BACKEND_PORT),
        SESSION_NAME: 'worklenz.sid',
        SESSION_SECRET: 'e2e-session-secret',
        COOKIE_SECRET: 'e2e-cookie-secret',
        JWT_SECRET: 'e2e-jwt-secret',
        SESSION_COOKIE_SECURE: 'false',
        SERVER_CORS: '*',
        SOCKET_IO_CORS: APP_URL,
        FRONTEND_URL: APP_URL,
        HOSTNAME: `localhost:${FRONTEND_PORT}`,
        DB_HOST: DB.host,
        DB_PORT: String(DB.port),
        DB_USER: DB.user,
        DB_PASSWORD: DB.password,
        DB_NAME: DB.name,
        WORKLENZ_DEPLOYMENT_MODE: 'self_hosted',
        WORKLENZ_TELEMETRY_ENABLED: 'false',
        // Uploads go to the backend's disk, except in the E2E_STORAGE=s3 run.
        ...(USE_S3
          ? {
              STORAGE_PROVIDER: 's3',
              S3_ENDPOINT: S3.endpoint,
              S3_PUBLIC_URL: `${S3.endpoint}/${S3.bucket}`,
              S3_BUCKET: S3.bucket,
              S3_REGION: 'us-east-1',
              S3_ACCESS_KEY_ID: S3.accessKeyId,
              S3_SECRET_ACCESS_KEY: S3.secretAccessKey,
            }
          : { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_URL: API_URL }),
        TZ: 'UTC',
      },
    },
    {
      // Frontend: production bundle from `vite build` (see README), served by `vite preview`.
      command: `node node_modules/vite/bin/vite.js preview --port ${FRONTEND_PORT} --strictPort`,
      cwd: FRONTEND_DIR,
      url: `${APP_URL}/`,
      reuseExistingServer: !isCI,
      timeout: 60_000,
    },
  ],
});
