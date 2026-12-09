#!/usr/bin/env node
/**
 * Captures Hallmark 8-width screenshots (light & dark themes) and verifies
 * layout integrity (no horizontal overflow, no clipped/overlapping controls)
 * for TaskTemplateDrawer with the >3 levels warning.
 *
 * Designed to run in GitHub Actions (where Chrome + worklenz-frontend deps exist).
 *
 * Usage:
 *   NODE_PATH=/tmp/hallmark-tools/node_modules node scripts/hallmark/capture-template-drawer.mjs \
 *     --out-dir /tmp/hallmark-artifacts
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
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
const OUT_DIR = resolve(getArg('--out-dir', '/tmp/hallmark-artifacts'));
const SCREENSHOTS_DIR = join(OUT_DIR, 'screenshots');
const HTML_DIR = join(OUT_DIR, 'html');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });
mkdirSync(HTML_DIR, { recursive: true });

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-template-drawer.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_template_drawer_entry.tsx');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Task Template Drawer Hallmark Preview</title>
  </head>
  <body style="margin: 0;">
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
const mode = params.get('theme') === 'dark' ? 'dark' : 'light';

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

const sampleTasks = [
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
      selectedTasks: sampleTasks,
    }),
  },
});

const bgLayout = mode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <I18nextProvider i18n={i18n}>
        <ConfigProvider
          theme={{
            algorithm:
              mode === 'dark'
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

async function run() {
  writeFileSync(HARNESS_HTML, harnessHtmlContent, 'utf8');
  writeFileSync(HARNESS_TSX, harnessTsxContent, 'utf8');

  const viteProc = spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: FRONTEND_DIR,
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
  try {
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-template-drawer.html`;
    await waitForServer(baseUrl);

    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const results = [];
    let hasFailure = false;

    for (const themeMode of THEMES) {
      for (const width of HALLMARK_WIDTHS) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await page.goto(`${baseUrl}?theme=${themeMode}`, {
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
          const saveBtn = document.querySelector(
            'button[aria-label="Save"]'
          );
          const cancelBtn = document.querySelector(
            'button[aria-label="Cancel"]'
          );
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

        if (width === 1440) {
          const html = await page.content();
          writeFileSync(
            join(HTML_DIR, `template-drawer-${themeMode}-1440.html`),
            html,
            'utf8'
          );
        }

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
          hasFailure = true;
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

    if (hasFailure) {
      const failed = results.filter((r) => !r.passed);
      console.error('Hallmark layout check failed:', JSON.stringify(failed, null, 2));
      process.exitCode = 1;
    } else {
      console.log(
        `Hallmark layout check passed on all ${results.length} theme/width combinations.`
      );
    }
  } catch (err) {
    console.error('Hallmark capture error:', err);
    console.error('Vite output:\n', viteLogs);
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    viteProc.kill('SIGTERM');
    rmSync(HARNESS_HTML, { force: true });
    rmSync(HARNESS_TSX, { force: true });
  }
}

run();
