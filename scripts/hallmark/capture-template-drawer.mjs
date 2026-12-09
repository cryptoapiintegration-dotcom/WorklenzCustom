#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (baseline vs warning) and
 * captures 8-width screenshots (light & dark themes) for TaskTemplateDrawer.
 *
 * Uses worklenz-frontend's local vite binary directly (detached process group)
 * so cleanup never leaves orphaned processes holding stdio pipes open.
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/tmp/hallmark-tools \
 *   NODE_PATH=/tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-template-drawer.mjs \
 *     --hallmark-dir /tmp/hallmark \
 *     --out-dir /tmp/hallmark-artifacts
 */

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const HALLMARK_WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const THEMES = ['light', 'dark'];
const PORT = Number(process.env.HALLMARK_PORT || '4179');
const CHROME_PATH =
  process.env.CHROME_PATH ||
  process.env.PUPPETEER_EXECUTABLE_PATH ||
  '/usr/bin/google-chrome';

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
const RENDER_SHOTS_DIR = join(OUT_DIR, 'hallmark-render-shots');
const HALLMARK_LOCAL_SHOTS = join(REPO_ROOT, '.hallmark', 'shots');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });
mkdirSync(RENDER_SHOTS_DIR, { recursive: true });

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-template-drawer.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_template_drawer_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Task Template Drawer Hallmark Preview</title>
    <style>
      html, body {
        margin: 0;
        overflow-x: clip;
      }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_template_drawer_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import enTranslations from '../public/locales/en/task-template-drawer.json';
import TaskTemplateDrawer from './components/task-templates/task-template-drawer';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';
const previewMode = params.get('mode') === 'baseline' ? 'baseline' : 'warning';

const i18n = i18next.createInstance();
i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  ns: ['task-template-drawer'],
  defaultNS: 'task-template-drawer',
  resources: {
    en: {
      'task-template-drawer': enTranslations,
    },
  },
  interpolation: { escapeValue: false },
});

const baselineTasks = [
  {
    id: 'l1',
    name: 'Release v2.0 Migration Plan',
    total_minutes: 120,
    sub_tasks: [
      {
        id: 'l2',
        name: 'Database Schema Verification',
        total_minutes: 60,
        sub_tasks: [
          {
            id: 'l3',
            name: 'Validate Foreign Key Constraints',
            total_minutes: 30,
          },
        ],
      },
    ],
  },
  {
    id: 'l1-b',
    name: 'Customer Onboarding Checklist',
    total_minutes: 45,
    sub_tasks: [
      {
        id: 'l2-b',
        name: 'Import Asana Workspace',
        total_minutes: 30,
      },
    ],
  },
];

const deepTasks = [
  {
    id: 'l1',
    name: 'Release v2.0 Migration Plan',
    total_minutes: 120,
    sub_tasks: [
      {
        id: 'l2',
        name: 'Database Schema Verification',
        total_minutes: 60,
        sub_tasks: [
          {
            id: 'l3',
            name: 'Validate Foreign Key Constraints',
            total_minutes: 30,
            sub_tasks: [
              {
                id: 'l4',
                name: 'Audit Legacy Task Templates Table',
                total_minutes: 15,
                sub_tasks: [
                  {
                    id: 'l5',
                    name: 'Verify Rollback Script',
                    total_minutes: 15,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'l1-b',
    name: 'Customer Onboarding Checklist',
    total_minutes: 45,
    sub_tasks: [
      {
        id: 'l2-b',
        name: 'Import Asana Workspace',
        total_minutes: 30,
      },
    ],
  },
];

const store = configureStore({
  reducer: {
    bulkActionReducer: () => ({
      selectedTasks: previewMode === 'baseline' ? baselineTasks : deepTasks,
    }),
  },
});

const bgLayout = themeMode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <I18nextProvider i18n={i18n}>
        <ConfigProvider
          theme={{
            algorithm:
              themeMode === 'dark'
                ? antdTheme.darkAlgorithm
                : antdTheme.defaultAlgorithm,
            token: {
              colorPrimary: '#1890ff',
              borderRadius: 6,
            },
          }}
        >
          <div style={{ minHeight: '100vh', background: bgLayout }}>
            <TaskTemplateDrawer
              showDrawer={true}
              selectedTemplateId={null}
              onClose={() => undefined}
            />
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
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

function runSloplint(sloplintArgs) {
  const res = spawnSync(process.execPath, [SLOPLINT_PATH, ...sloplintArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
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

function countFailGates(findings) {
  const counts = new Map();
  for (const f of findings || []) {
    if (f.grade !== 'FAIL') continue;
    const key = String(f.gate);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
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
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' },
    }
  );

  let viteLogs = '';
  viteProc.stdout.on('data', (d) => {
    viteLogs += d.toString();
  });
  viteProc.stderr.on('data', (d) => {
    viteLogs += d.toString();
  });

  let browser;
  let exitCode = 0;

  try {
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-template-drawer.html`;
    await waitForServer(baseUrl);

    // 1. Static Hallmark Floor check on modified TSX component (must be 0 FAIL)
    const staticRes = runSloplint([
      '--tier',
      'floor',
      '--scope',
      'component',
      'worklenz-frontend/src/components/task-templates/task-template-drawer.tsx',
    ]);
    console.log('=== Hallmark static Floor (--scope component) ===');
    console.log(staticRes.stdout.trim());
    if (staticRes.stderr.trim()) console.error(staticRes.stderr.trim());
    if (staticRes.status !== 0) {
      exitCode = 1;
    }

    // 2. Hallmark render-tier Floor check: baseline (3-level, no warning) vs warning (5-level)
    rmSync(HALLMARK_LOCAL_SHOTS, { recursive: true, force: true });

    const baselineRes = runSloplint([
      '--tier',
      'floor',
      '--scope',
      'component',
      '--render',
      '--json',
      '--url',
      `${baseUrl}?theme=light&mode=baseline`,
      '--url',
      `${baseUrl}?theme=dark&mode=baseline`,
    ]);
    const baselineJson = JSON.parse(baselineRes.stdout);
    if (baselineJson.summary?.render !== 'ran') {
      throw new Error(`Baseline Hallmark render tier did not run: ${JSON.stringify(baselineJson.summary)}`);
    }

    // Clear baseline shots so render-shots artifact contains the PR warning shots
    rmSync(HALLMARK_LOCAL_SHOTS, { recursive: true, force: true });

    const warningRes = runSloplint([
      '--tier',
      'floor',
      '--scope',
      'component',
      '--render',
      '--json',
      '--url',
      `${baseUrl}?theme=light&mode=warning`,
      '--url',
      `${baseUrl}?theme=dark&mode=warning`,
    ]);
    const warningJson = JSON.parse(warningRes.stdout);
    if (warningJson.summary?.render !== 'ran') {
      throw new Error(`Warning Hallmark render tier did not run: ${JSON.stringify(warningJson.summary)}`);
    }

    if (existsSync(HALLMARK_LOCAL_SHOTS)) {
      cpSync(HALLMARK_LOCAL_SHOTS, RENDER_SHOTS_DIR, { recursive: true });
    }

    const baselineFails = countFailGates(baselineJson.findings);
    const warningFails = countFailGates(warningJson.findings);
    const regressions = [];
    for (const [gate, count] of warningFails.entries()) {
      const baseCount = baselineFails.get(gate) || 0;
      if (count > baseCount) {
        regressions.push({
          gate,
          baselineCount: baseCount,
          warningCount: count,
          samples: warningJson.findings
            .filter((f) => f.grade === 'FAIL' && String(f.gate) === gate)
            .slice(0, 3),
        });
      }
    }

    const renderComparison = {
      staticExitCode: staticRes.status,
      baselineSummary: baselineJson.summary,
      warningSummary: warningJson.summary,
      baselineFailGates: Object.fromEntries(baselineFails),
      warningFailGates: Object.fromEntries(warningFails),
      regressions,
    };

    writeFileSync(
      join(OUT_DIR, 'hallmark-render-comparison.json'),
      JSON.stringify(renderComparison, null, 2),
      'utf8'
    );
    writeFileSync(
      join(OUT_DIR, 'hallmark-sloplint.txt'),
      [
        '=== Static Floor (--scope component) ===',
        staticRes.stdout.trim(),
        '',
        '=== Render Floor Comparison (baseline vs warning) ===',
        JSON.stringify(renderComparison, null, 2),
      ].join('\n') + '\n',
      'utf8'
    );

    console.log('=== Hallmark render Floor comparison ===');
    console.log(JSON.stringify(renderComparison, null, 2));

    if (regressions.length > 0) {
      console.error('New Hallmark render Floor FAIL regressions detected:', JSON.stringify(regressions, null, 2));
      exitCode = 1;
    }

    // 3. Capture full 8-width (320..1920) x 2 themes (light/dark) screenshots for visual acceptance
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const results = [];
    for (const themeMode of THEMES) {
      for (const width of HALLMARK_WIDTHS) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await page.goto(`${baseUrl}?theme=${themeMode}&mode=warning`, {
          waitUntil: 'networkidle0',
          timeout: 60000,
        });

        await page.waitForSelector('.ant-alert-warning', { timeout: 15000 });
        await page.evaluate(() => document.fonts?.ready);

        const metrics = await page.evaluate(() => {
          const docOverflow =
            document.documentElement.scrollWidth > window.innerWidth + 1;
          const modal = document.querySelector('.ant-modal-content');
          const modalRect = modal?.getBoundingClientRect();
          const modalOverflow = modal
            ? modal.scrollWidth > modal.clientWidth + 1
            : true;
          const alertEl = document.querySelector('.ant-alert-warning');
          const alertRect = alertEl?.getBoundingClientRect();
          const alertText = alertEl?.textContent?.trim() || '';
          const saveBtn = document.querySelector('button[aria-label="Save"]');
          const cancelBtn = document.querySelector('button[aria-label="Cancel"]');
          const saveRect = saveBtn?.getBoundingClientRect();
          const cancelRect = cancelBtn?.getBoundingClientRect();

          const buttonsOverlap =
            saveRect && cancelRect
              ? !(
                  cancelRect.right <= saveRect.left + 1 ||
                  saveRect.right <= cancelRect.left + 1 ||
                  cancelRect.bottom <= saveRect.top + 1 ||
                  saveRect.bottom <= cancelRect.top + 1
                )
              : false;

          const modalFitsViewport = modalRect
            ? modalRect.left >= -1 && modalRect.right <= window.innerWidth + 1
            : false;

          return {
            innerWidth: window.innerWidth,
            docScrollWidth: document.documentElement.scrollWidth,
            docOverflow,
            modalOverflow,
            modalFitsViewport,
            alertVisible: Boolean(alertRect && alertRect.width > 0 && alertRect.height > 0),
            alertHasWarningText: alertText.includes('2 task(s) deeper than level 3'),
            saveDisabled: Boolean(saveBtn?.hasAttribute('disabled')),
            buttonsOverlap,
          };
        });

        const shotName = `template-drawer-${themeMode}-${width}.png`;
        await page.screenshot({
          path: join(SCREENSHOTS_DIR, shotName),
          fullPage: false,
        });

        const passed =
          pageErrors.length === 0 &&
          !metrics.docOverflow &&
          !metrics.modalOverflow &&
          metrics.modalFitsViewport &&
          metrics.alertVisible &&
          metrics.alertHasWarningText &&
          metrics.saveDisabled &&
          !metrics.buttonsOverlap;

        if (!passed) {
          exitCode = 1;
        }

        results.push({
          theme: themeMode,
          width,
          screenshot: shotName,
          passed,
          pageErrors,
          metrics,
        });

        await page.close();
      }
    }

    writeFileSync(
      join(OUT_DIR, 'hallmark-layout-report.json'),
      JSON.stringify({ widths: HALLMARK_WIDTHS, themes: THEMES, results }, null, 2),
      'utf8'
    );

    if (exitCode === 0) {
      console.log(
        `Hallmark static + render Floor checks and ${results.length} screenshots passed.`
      );
    }
  } catch (err) {
    console.error('Hallmark run error:', err);
    console.error('Vite output:\n', viteLogs);
    exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    stopProcessGroup(viteProc);
    rmSync(HARNESS_HTML, { force: true });
    rmSync(HARNESS_TSX, { force: true });
    rmSync(join(REPO_ROOT, '.hallmark'), { recursive: true, force: true });
    process.exit(exitCode);
  }
}

run();
