#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (--scope app) and captures
 * 8-width screenshots (light & dark themes) for WebhooksSettings.
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/tmp/hallmark-tools \
 *   NODE_PATH=/tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-webhooks-settings.mjs \
 *     --hallmark-dir /tmp/hallmark \
 *     --out-dir /tmp/hallmark-artifacts
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const HALLMARK_WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const THEMES = ['light', 'dark'];
const PORT = Number(process.env.HALLMARK_PORT || '4181');
const CHROME_PATH =
  process.env.CHROME_PATH ||
  process.env.CHROMIUM_PATH ||
  process.env.PUPPETEER_EXECUTABLE_PATH ||
  '/usr/bin/chromium';

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const REPO_ROOT = resolve(process.cwd());
const FRONTEND_DIR = join(REPO_ROOT, 'worklenz-frontend');
const HALLMARK_DIR = resolve(getArg('--hallmark-dir', '/tmp/hallmark'));
const SLOPLINT_PATH = join(HALLMARK_DIR, 'skills', 'hallmark', 'scripts', 'sloplint.mjs');
const OUT_DIR = resolve(getArg('--out-dir', '/tmp/hallmark-artifacts'));
const SCREENSHOTS_DIR = join(OUT_DIR, 'screenshots');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-webhooks-settings.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_webhooks_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Webhooks Settings Hallmark Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_webhooks_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import './index.css';
import { getThemeConfig } from './config/theme.config';
import enWebhooks from '../public/locales/en/settings/webhooks.json';
import { setSession } from './utils/session-helper';
import { webhooksApiService } from './api/webhooks/webhooks.api.service';
import { projectsApiService } from './api/projects/projects.api.service';
import WebhooksSettings from './pages/settings/webhooks/WebhooksSettings';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';

// Mock local session so useAuthService().isOwnerOrAdmin() returns true in standalone preview
setSession({
  id: 'u1',
  owner: true,
  is_admin: true,
  team_id: 't1',
  role_name: 'Owner',
} as never);

webhooksApiService.listEvents = async () => ({
  done: true,
  body: [
    { event: 'task.created', category: 'task', description: 'Task created' },
    { event: 'task.updated', category: 'task', description: 'Task updated' },
    { event: 'task.status_changed', category: 'task', description: 'Task status changed' },
    { event: 'project.created', category: 'project', description: 'Project created' },
    { event: 'webhook.ping', category: 'system', description: 'Webhook test ping' },
  ],
});

webhooksApiService.list = async () => ({
  done: true,
  body: [
    {
      id: 'wh-1',
      team_id: 't1',
      organization_id: 'o1',
      project_id: null,
      project_name: null,
      name: 'Emplair Global Connector',
      url: 'https://emplair.platform.paypoint.pro/webhooks/worklenz',
      events: ['task.created', 'task.updated', 'task.status_changed'],
      is_active: true,
      created_by: 'u1',
      created_at: '2026-12-14T10:00:00.000Z',
      updated_at: '2026-12-14T10:00:00.000Z',
    },
    {
      id: 'wh-2',
      team_id: 't1',
      organization_id: 'o1',
      project_id: 'p1',
      project_name: 'Core Platform',
      name: 'Release Alerts',
      url: 'https://hooks.internal.example/release-events',
      events: ['project.created'],
      is_active: false,
      created_by: 'u1',
      created_at: '2026-12-14T09:00:00.000Z',
      updated_at: '2026-12-14T09:00:00.000Z',
    },
  ],
});

webhooksApiService.listTokens = async () => ({
  done: true,
  body: [
    {
      id: 'tok-1',
      team_id: 't1',
      organization_id: 'o1',
      user_id: 'u1',
      name: 'Emplair Production Token',
      user_name: 'Build Agent',
      issued_by: 'u1',
      issued_by_name: 'Workspace Admin',
      on_behalf: true,
      can_rotate: true,
      token_prefix: 'wlz_st_9a8b7c',
      scopes: ['read', 'write'],
      last_used_at: '2026-12-14T10:15:00.000Z',
      expires_at: null,
      revoked_at: null,
      created_at: '2026-12-14T08:00:00.000Z',
      updated_at: '2026-12-14T08:00:00.000Z',
    },
  ],
});

webhooksApiService.listTokenAccounts = async () => ({
  done: true,
  body: [{ id: 'u2', name: 'Build Agent', email: 'agent@example.com' }],
});

projectsApiService.getProjects = async () => ({
  done: true,
  body: { data: [{ id: 'p1', name: 'Core Platform' }] } as never,
});

const store = configureStore({
  reducer: {
    auth: (state = { isAuthenticated: true, user: { id: 'u1', is_owner: true, is_admin: true } }) => state,
  },
});

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { 'settings/webhooks': enWebhooks } },
  interpolation: { escapeValue: false },
});

const bgLayout = themeMode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemoryRouter>
      <Provider store={store}>
        <I18nextProvider i18n={i18n}>
          <ConfigProvider theme={getThemeConfig(themeMode)}>
            <div style={{ minHeight: '100vh', background: bgLayout, padding: '16px' }}>
              <WebhooksSettings />
            </div>
          </ConfigProvider>
        </I18nextProvider>
      </Provider>
    </MemoryRouter>
  </React.StrictMode>
);
`;

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

function runSloplint(sloplintArgs) {
  const res = spawnSync(process.execPath, [SLOPLINT_PATH, ...sloplintArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      CHROME_PATH,
      PUPPETEER_EXECUTABLE_PATH: CHROME_PATH,
      HALLMARK_PUPPETEER: process.env.HALLMARK_PUPPETEER || '/tmp/hallmark-tools',
    },
    maxBuffer: 20 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function stopProcessGroup(proc) {
  if (!proc || proc.killed) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  proc.stdout?.destroy();
  proc.stderr?.destroy();
}

async function run() {
  writeFileSync(HARNESS_HTML, harnessHtmlContent, 'utf8');
  writeFileSync(HARNESS_TSX, harnessTsxContent, 'utf8');

  const viteProc = spawn(
    VITE_BIN,
    ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: FRONTEND_DIR,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_ENV: 'development' },
    }
  );

  let browser;
  try {
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-webhooks-settings.html`;
    await waitForServer(baseUrl);

    // 1. Static + Render Floor check via Hallmark sloplint
    const targetDir = join(FRONTEND_DIR, 'src', 'pages', 'settings', 'webhooks');
    const staticRes = runSloplint([
      targetDir,
      '--scope',
      'app',
      '--genre',
      'modern-minimal',
    ]);
    console.log(staticRes.stdout);
    if (staticRes.stderr) console.error(staticRes.stderr);

    const renderRes = runSloplint([
      targetDir,
      '--scope',
      'app',
      '--genre',
      'modern-minimal',
      '--render',
      '--url',
      `${baseUrl}?theme=light`,
    ]);
    console.log(renderRes.stdout);
    if (renderRes.stderr) console.error(renderRes.stderr);

    const renderDarkRes = runSloplint([
      targetDir,
      '--scope',
      'app',
      '--genre',
      'modern-minimal',
      '--render',
      '--url',
      `${baseUrl}?theme=dark`,
    ]);
    console.log(renderDarkRes.stdout);
    if (renderDarkRes.stderr) console.error(renderDarkRes.stderr);

    // 2. Capture 8-width screenshots in light & dark themes + verify no horizontal overflow
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const overflowIssues = [];
    for (const themeMode of THEMES) {
      for (const width of HALLMARK_WIDTHS) {
        const page = await browser.newPage();
        page.on('pageerror', err => console.error('[pageerror]', err.message));
        page.on('console', msg => {
          if (msg.type() === 'error') console.error('[console.error]', msg.text());
        });
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await page.goto(`${baseUrl}?theme=${themeMode}`, {
          waitUntil: 'domcontentloaded',
          timeout: 60000,
        });
        await page.waitForSelector(
          '.webhooks-settings-page .ant-table, .webhooks-settings-page .webhooks-mobile-list, .webhooks-settings-page .ant-empty',
          {
            timeout: 45000,
          }
        );
        await new Promise(r => setTimeout(r, 400));

        const overflow = await page.evaluate(() => {
          const docOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          return {
            docOverflow,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          };
        });

        if (overflow.docOverflow) {
          overflowIssues.push({ themeMode, width, ...overflow });
        }

        const outPath = join(SCREENSHOTS_DIR, `webhooks-${themeMode}-${width}.png`);
        await page.screenshot({ path: outPath, fullPage: true });
        await page.close();
      }
    }

    if (overflowIssues.length > 0) {
      console.error('Horizontal overflow detected:', JSON.stringify(overflowIssues, null, 2));
      process.exitCode = 1;
    }

    if (staticRes.status !== 0 || renderRes.status !== 0 || renderDarkRes.status !== 0) {
      process.exitCode = 1;
    }

    writeFileSync(
      join(OUT_DIR, 'summary.json'),
      JSON.stringify(
        {
          widths: HALLMARK_WIDTHS,
          themes: THEMES,
          staticStatus: staticRes.status,
          renderStatus: renderRes.status,
          renderDarkStatus: renderDarkRes.status,
          overflowIssues,
        },
        null,
        2
      ),
      'utf8'
    );
  } finally {
    if (browser) await browser.close();
    stopProcessGroup(viteProc);
    rmSync(HARNESS_HTML, { force: true });
    rmSync(HARNESS_TSX, { force: true });
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
