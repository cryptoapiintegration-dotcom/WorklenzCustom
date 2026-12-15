#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (--scope component) and captures
 * 8-width screenshots (light & dark themes) for TaskChecklistsSection and ChecklistProgressBadge.
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/tmp/hallmark-tools \
 *   NODE_PATH=/tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-task-checklists.mjs \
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
const PORT = Number(process.env.HALLMARK_PORT || '4182');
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

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-task-checklists.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_checklists_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Task Checklists Hallmark Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_checklists_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, Flex, Typography } from 'antd';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import './index.css';
import { getThemeConfig } from './config/theme.config';
import enTaskDrawer from '../public/locales/en/task-drawer/task-drawer.json';
import { taskChecklistsApi } from './api/tasks/task-checklists.api.service';
import { TaskChecklistsSection } from './components/task-drawer/shared/info-tab/checklists/TaskChecklistsSection';
import { ChecklistProgressBadge } from './components/task-drawer/shared/info-tab/checklists/ChecklistProgressBadge';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';

localStorage.setItem('csrfToken', 'hallmark-csrf-token');

const mockChecklists = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    task_id: '00000000-0000-4000-8000-000000000001',
    name: 'Release Verification',
    sort_order: 0,
    created_by: 'u1',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
    items_count: 3,
    resolved_count: 2,
    items: [
      {
        id: '22222222-2222-4222-8222-222222222221',
        checklist_id: '11111111-1111-4111-8111-111111111111',
        task_id: '00000000-0000-4000-8000-000000000001',
        parent_item_id: null,
        title: 'Run frontend unit tests',
        resolved: true,
        assignee_id: 'u1',
        assignee_name: 'Alice Chen',
        sort_order: 0,
        created_by: 'u1',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        sub_items: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            checklist_id: '11111111-1111-4111-8111-111111111111',
            task_id: '00000000-0000-4000-8000-000000000001',
            parent_item_id: '22222222-2222-4222-8222-222222222221',
            title: 'Verify light and dark theme tokens',
            resolved: true,
            assignee_id: 'u2',
            assignee_name: 'Bob Rivera',
            sort_order: 0,
            created_by: 'u1',
            created_at: '2026-12-14T10:00:00.000Z',
            updated_at: '2026-12-14T10:00:00.000Z',
          },
        ],
      },
      {
        id: '22222222-2222-4222-8222-222222222223',
        checklist_id: '11111111-1111-4111-8111-111111111111',
        task_id: '00000000-0000-4000-8000-000000000001',
        parent_item_id: null,
        title: 'Check responsive layout at 320px',
        resolved: false,
        assignee_id: 'u2',
        assignee_name: 'Bob Rivera',
        sort_order: 1,
        created_by: 'u1',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        sub_items: [],
      },
    ],
  },
  {
    id: '11111111-1111-4111-8111-111111111112',
    task_id: '00000000-0000-4000-8000-000000000001',
    name: 'Documentation',
    sort_order: 1,
    created_by: 'u1',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
    items_count: 1,
    resolved_count: 1,
    items: [
      {
        id: '22222222-2222-4222-8222-222222222224',
        checklist_id: '11111111-1111-4111-8111-111111111112',
        task_id: '00000000-0000-4000-8000-000000000001',
        parent_item_id: null,
        title: 'Update README feature list',
        resolved: true,
        assignee_id: null,
        sort_order: 0,
        created_by: 'u1',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        sub_items: [],
      },
    ],
  },
];

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
  if (url.includes('/task-checklists/')) {
    return new Response(JSON.stringify({ done: true, body: mockChecklists }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return originalFetch(input, init);
};

const store = configureStore({
  reducer: {
    [taskChecklistsApi.reducerPath]: taskChecklistsApi.reducer,
    projectMemberReducer: (
      state = {
        membersList: [
          { id: 'pm-1', team_member_id: 'tm-1', user_id: 'u1', name: 'Alice Chen' },
          { id: 'pm-2', team_member_id: 'tm-2', user_id: 'u2', name: 'Bob Rivera' },
          { id: 'pm-3', team_member_id: 'tm-3', user_id: null, name: 'Pending Invite' },
        ],
      }
    ) => state,
    taskDrawerReducer: (state = { taskFormViewModel: { team_members: [] } }) => state,
  },
  middleware: getDefaultMiddleware => getDefaultMiddleware().concat(taskChecklistsApi.middleware),
});

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { 'task-drawer/task-drawer': enTaskDrawer } },
  interpolation: { escapeValue: false },
});

const bgLayout = themeMode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;
document.documentElement.setAttribute('data-theme', themeMode);
document.documentElement.classList.toggle('dark', themeMode === 'dark');

const tFn = ((key: string, opts?: Record<string, unknown>) =>
  i18n.t(\`task-drawer/task-drawer:\${key}\`, opts)) as never;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <I18nextProvider i18n={i18n}>
        <ConfigProvider theme={getThemeConfig(themeMode)}>
          <div style={{ minHeight: '100vh', background: bgLayout, padding: 16 }}>
            <div style={{ maxWidth: 680, margin: '0 auto' }}>
              <Flex align="center" justify="space-between" gap={8} style={{ marginBottom: 12 }} wrap="wrap">
                <Typography.Title level={5} style={{ margin: 0 }}>
                  Checklists
                </Typography.Title>
                <Flex align="center" gap={8}>
                  <ChecklistProgressBadge
                    resolvedCount={3}
                    totalCount={4}
                    tooltip="Checklist: 3/4"
                  />
                  <ChecklistProgressBadge
                    resolvedCount={4}
                    totalCount={4}
                    tooltip="Checklist: 4/4"
                  />
                </Flex>
              </Flex>
              <TaskChecklistsSection
                taskId="00000000-0000-4000-8000-000000000001"
                isReadOnly={false}
                t={tFn}
              />
            </div>
          </div>
        </ConfigProvider>
      </I18nextProvider>
    </Provider>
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
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-task-checklists.html`;
    await waitForServer(baseUrl);

    const targetDir = join(
      FRONTEND_DIR,
      'src',
      'components',
      'task-drawer',
      'shared',
      'info-tab',
      'checklists'
    );

    const staticRes = runSloplint([
      targetDir,
      '--scope',
      'component',
      '--genre',
      'modern-minimal',
    ]);
    console.log(staticRes.stdout);
    if (staticRes.stderr) console.error(staticRes.stderr);

    const renderRes = runSloplint([
      targetDir,
      '--scope',
      'component',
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
      'component',
      '--genre',
      'modern-minimal',
      '--render',
      '--url',
      `${baseUrl}?theme=dark`,
    ]);
    console.log(renderDarkRes.stdout);
    if (renderDarkRes.stderr) console.error(renderDarkRes.stderr);

    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const overflowIssues = [];
    for (const themeMode of THEMES) {
      const page = await browser.newPage();
      page.on('pageerror', err => console.error('[pageerror]', err.message));
      page.on('console', msg => {
        if (msg.type() === 'error') console.error('[console.error]', msg.text());
      });
      await page.setViewport({ width: HALLMARK_WIDTHS[0], height: 900, deviceScaleFactor: 1 });
      await page.goto(`${baseUrl}?theme=${themeMode}`, {
        waitUntil: 'domcontentloaded',
        timeout: 120000,
      });
      await page.waitForSelector('[data-testid="checklist-progress-badge"]', {
        timeout: 90000,
      });
      await page.waitForSelector('[data-testid="checklist-counter-11111111-1111-4111-8111-111111111111"]', {
        timeout: 90000,
      });

      for (const width of HALLMARK_WIDTHS) {
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await new Promise(r => setTimeout(r, 250));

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

        const outPath = join(SCREENSHOTS_DIR, `checklists-${themeMode}-${width}.png`);
        await page.screenshot({ path: outPath, fullPage: true });
      }
      await page.close();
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
