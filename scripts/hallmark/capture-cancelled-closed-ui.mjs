#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (--scope app) and captures
 * 8-width screenshots (light & dark themes) for all Cancelled & Closed UI screens:
 * - DefaultStatusesSettings
 * - ManageStatusContent + ImprovedTaskFilters + AllTasksStatusFilter
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/workspace/.tmp/hallmark-tools \
 *   NODE_PATH=/workspace/.tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-cancelled-closed-ui.mjs \
 *     --hallmark-dir /workspace/.tmp/hallmark \
 *     --out-dir /workspace/.tmp/hallmark-artifacts
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const HALLMARK_WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const THEMES = ['light', 'dark'];
const SCREENS = ['default-statuses', 'manage-statuses-and-filters'];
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
const HALLMARK_DIR = resolve(getArg('--hallmark-dir', '/workspace/.tmp/hallmark'));
const SLOPLINT_PATH = join(HALLMARK_DIR, 'skills', 'hallmark', 'scripts', 'sloplint.mjs');
const OUT_DIR = resolve(getArg('--out-dir', '/workspace/.tmp/hallmark-artifacts'));
const SCREENSHOTS_DIR = join(OUT_DIR, 'screenshots');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-cancelled-closed.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_cancelled_closed_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Cancelled & Closed Statuses Hallmark Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_cancelled_closed_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import { Card, ConfigProvider, Divider, Typography } from 'antd';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import './index.css';
import { getThemeConfig } from './config/theme.config';
import enDefaultStatuses from '../public/locales/en/settings/default-statuses.json';
import enTaskListFilters from '../public/locales/en/task-list-filters.json';
import enAllTasks from '../public/locales/en/reporting-all-tasks.json';
import { setSession } from './utils/session-helper';
import { statusApiService } from './api/taskAttributes/status/status.api.service';
import { teamDefaultStatusApiService } from './api/taskAttributes/status/team-default-status.api.service';
import { DefaultStatusesSettings } from './pages/settings/default-statuses/default-statuses-settings';
import ManageStatusContent from './components/task-management/ManageStatusContent';
import AllTasksStatusFilter from './pages/reporting/all-tasks-reports/components/all-tasks-reports-filters/all-tasks-status-filter';
import ImprovedTaskFilters from './components/task-management/improved-task-filters/improved-task-filters-container';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';
const screenMode = params.get('screen') || 'default-statuses';

setSession({
  id: 'u1',
  owner: true,
  is_admin: true,
  team_id: 't1',
  role_name: 'Owner',
} as never);

const mockCategories = [
  { id: 'cat-todo', name: 'To Do', color_code: '#64748b', color_code_dark: '#94a3b8', is_todo: true },
  { id: 'cat-doing', name: 'Doing', color_code: '#0ea5e9', color_code_dark: '#38bdf8', is_doing: true },
  { id: 'cat-done', name: 'Done', color_code: '#10b981', color_code_dark: '#34d399', is_done: true },
  { id: 'cat-cancelled', name: 'Cancelled', color_code: '#6b7280', color_code_dark: '#9ca3af', is_cancelled: true },
];

const mockStatuses = [
  { id: 's1', name: 'Backlog', category_id: 'cat-todo', color_code: '#64748b', is_closed: false },
  { id: 's2', name: 'To Do', category_id: 'cat-todo', color_code: '#3b82f6', is_closed: false },
  { id: 's3', name: 'In Progress', category_id: 'cat-doing', color_code: '#0ea5e9', is_closed: false },
  { id: 's4', name: 'In Review', category_id: 'cat-doing', color_code: '#8b5cf6', is_closed: false },
  { id: 's5', name: 'QA', category_id: 'cat-doing', color_code: '#f59e0b', is_closed: false },
  { id: 's6', name: 'Blocked', category_id: 'cat-doing', color_code: '#ef4444', is_closed: false },
  { id: 's7', name: 'Done', category_id: 'cat-done', color_code: '#10b981', is_closed: false },
  { id: 's8', name: 'Closed', category_id: 'cat-done', color_code: '#059669', is_closed: true },
  { id: 's9', name: 'Cancelled', category_id: 'cat-cancelled', color_code: '#6b7280', is_cancelled: true, is_closed: false },
];

statusApiService.getStatusCategories = async () => ({ done: true, body: mockCategories });
statusApiService.getStatuses = async () => ({ done: true, body: mockStatuses });
teamDefaultStatusApiService.getDefaultStatuses = async () => ({ done: true, body: mockStatuses });

const store = configureStore({
  reducer: {
    themeReducer: (state = { mode: themeMode }) => state,
    projectReducer: (
      state = {
        projectId: 'p1',
        project: { id: 'p1', name: 'Core', status_category_order: ['cat-doing', 'cat-todo', 'cat-done', 'cat-cancelled'] },
        permissionsByProjectId: {
          p1: {
            permissions: { statuses: true, tasks: true },
            role: 'owner',
            is_manager: true,
          },
        },
      }
    ) => state,
    projectDrawerReducer: (
      state = {
        projectId: 'p1',
        project: { id: 'p1', name: 'Core' },
      }
    ) => state,
    socketReducer: (state = { socket: null }) => state,
    taskStatusReducer: (state = { status: mockStatuses, statusCategories: mockCategories }) => state,
    priorityReducer: (state = { priorities: [{ id: 'pr1', name: 'High', color_code: '#ef4444' }] }) => state,
    phaseReducer: (state = { phaseList: [] }) => state,
    taskReducer: (
      state = {
        priorities: [],
        labels: [],
        taskAssignees: [],
        statuses: [],
        phases: [],
        fields: [],
        taskGroups: [],
        isRestoringFilters: false,
        isSavedViewActive: false,
      }
    ) => state,
    boardReducer: (state = { priorities: [], labels: [], taskAssignees: [], taskGroups: [] }) => state,
    taskManagement: (
      state = {
        archived: false,
        includeClosed: false,
        search: '',
        sortField: '',
        sortOrder: 'ASC',
        grouping: 'status',
        groups: [],
        ids: [],
        entities: {},
        customColumns: [],
      }
    ) => state,
    taskManagementFields: (state = { fields: [] }) => state,
    grouping: (state = { currentGrouping: 'status' }) => state,
    softwareQuickFiltersReducer: (state = { active: [] }) => state,
    allTasksReportsReducer: (state = { selectedStatuses: ['todo', 'cancelled'] }) => state,
    enhancedKanbanReducer: (
      state = {
        archived: false,
        includeClosed: false,
        search: '',
        groupBy: 'status',
        priorities: [],
        labels: [],
        taskAssignees: [],
        originalTaskAssignees: [],
        originalLabels: [],
        statuses: [],
        phases: [],
        taskGroups: [],
        isSubtasksInclude: false,
        fields: [],
      }
    ) => state,
  },
});

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      'settings/default-statuses': enDefaultStatuses,
      'task-list-filters': enTaskListFilters,
      'reporting-all-tasks': enAllTasks,
    },
  },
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
              {screenMode === 'default-statuses' ? (
                <DefaultStatusesSettings />
              ) : (
                <div className="hallmark-secondary-screen" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card size="small" title="Board & List Filters (Show Closed & Cancelled)">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <ImprovedTaskFilters position="board" />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <Typography.Text type="secondary">All Tasks Status Filter:</Typography.Text>
                        <AllTasksStatusFilter />
                      </div>
                    </div>
                  </Card>
                  <Divider style={{ margin: 0 }} />
                  <Card size="small" title="Manage Project Statuses & Category Order">
                    <ManageStatusContent projectId="p1" />
                  </Card>
                </div>
              )}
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
      HALLMARK_PUPPETEER: process.env.HALLMARK_PUPPETEER || '/workspace/.tmp/hallmark-tools',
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
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-cancelled-closed.html`;
    await waitForServer(baseUrl);

    const lintTargets = [
      join(FRONTEND_DIR, 'src', 'pages', 'settings', 'default-statuses'),
    ];

    const staticStatuses = {};
    for (const target of lintTargets) {
      const staticRes = runSloplint([target, '--scope', 'app', '--genre', 'modern-minimal']);
      console.log(staticRes.stdout);
      if (staticRes.stderr) console.error(staticRes.stderr);
      staticStatuses[target] = staticRes.status;
      if (staticRes.status !== 0) {
        process.exitCode = 1;
      }
    }

    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const overflowIssues = [];
    for (const screenMode of SCREENS) {
      const readySelector =
        screenMode === 'default-statuses'
          ? '.default-statuses-categories'
          : '.hallmark-secondary-screen';
      for (const themeMode of THEMES) {
        const page = await browser.newPage();
        page.on('pageerror', err => console.error('[pageerror]', err.message));
        page.on('console', msg => {
          if (msg.type() === 'error') console.error('[console.error]', msg.text());
        });
        await page.setViewport({ width: HALLMARK_WIDTHS[0], height: 900, deviceScaleFactor: 1 });
        await page.goto(`${baseUrl}?theme=${themeMode}&screen=${screenMode}`, {
          waitUntil: 'domcontentloaded',
          timeout: 120000,
        });
        await page.waitForSelector(readySelector, { timeout: 90000 });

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
            overflowIssues.push({ screenMode, themeMode, width, ...overflow });
          }

          const outPath = join(SCREENSHOTS_DIR, `${screenMode}-${themeMode}-${width}.png`);
          await page.screenshot({ path: outPath, fullPage: true });
        }
        await page.close();
      }
    }

    if (overflowIssues.length > 0) {
      console.error('Horizontal overflow detected:', JSON.stringify(overflowIssues, null, 2));
      process.exitCode = 1;
    }

    writeFileSync(
      join(OUT_DIR, 'summary.json'),
      JSON.stringify(
        {
          screens: SCREENS,
          widths: HALLMARK_WIDTHS,
          themes: THEMES,
          staticStatuses,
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
