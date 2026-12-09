#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (origin/main vs PR head,
 * compared per theme, gate, and element) and captures 8-width screenshots
 * (light & dark themes) for TaskTemplateDrawer with full app CSS (index.css).
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/tmp/hallmark-tools \
 *   NODE_PATH=/tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-template-drawer.mjs \
 *     --hallmark-dir /tmp/hallmark \
 *     --out-dir /tmp/hallmark-artifacts \
 *     --base-ref origin/main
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
  process.env.CHROMIUM_PATH ||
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
const BASE_REF_ARG = getArg('--base-ref', '');
const SCREENSHOTS_DIR = join(OUT_DIR, 'screenshots');
const RENDER_SHOTS_DIR = join(OUT_DIR, 'hallmark-render-shots');
const HALLMARK_LOCAL_SHOTS = join(REPO_ROOT, '.hallmark', 'shots');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });
mkdirSync(RENDER_SHOTS_DIR, { recursive: true });

const DRAWER_REL_PATH =
  'worklenz-frontend/src/components/task-templates/task-template-drawer.tsx';
const BASE_DRAWER_TMP = join(
  FRONTEND_DIR,
  'src',
  'components',
  'task-templates',
  '__hallmark_template_drawer_base.tsx'
);
const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-template-drawer.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_template_drawer_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

function resolveBaseRef() {
  const candidates = BASE_REF_ARG ? [BASE_REF_ARG] : ['origin/main', 'main'];
  for (const ref of candidates) {
    const check = spawnSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (check.status === 0) {
      return { ref, sha: check.stdout.trim() };
    }
  }
  throw new Error(
    `Cannot resolve base ref (${candidates.join(', ')}). Ensure origin/main is fetched (e.g. fetch-depth: 0).`
  );
}

function readGitFile(ref, relPath) {
  const res = spawnSync('git', ['show', `${ref}:${relPath}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`git show ${ref}:${relPath} failed: ${res.stderr}`);
  }
  return res.stdout;
}

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Task Template Drawer Hallmark Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_template_drawer_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import './index.css';
import { getThemeConfig } from './config/theme.config';
import enTranslations from '../public/locales/en/task-template-drawer.json';
import deTranslations from '../public/locales/de/task-template-drawer.json';
import TaskTemplateDrawerHead from './components/task-templates/task-template-drawer';
import TaskTemplateDrawerBase from './components/task-templates/__hallmark_template_drawer_base';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';
const version = params.get('version') === 'base' ? 'base' : 'head';
const lng = params.get('lng') === 'de' ? 'de' : 'en';

document.documentElement.lang = lng;
document.documentElement.className = themeMode;
document.documentElement.setAttribute('data-theme', themeMode);

const i18n = i18next.createInstance();
i18n.use(initReactI18next).init({
  lng,
  fallbackLng: 'en',
  ns: ['task-template-drawer'],
  defaultNS: 'task-template-drawer',
  resources: {
    en: { 'task-template-drawer': enTranslations },
    de: { 'task-template-drawer': deTranslations },
  },
  interpolation: { escapeValue: false },
});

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
      selectedTasks: deepTasks,
    }),
    themeReducer: () => ({
      mode: themeMode,
    }),
  },
});

const bgLayout = themeMode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;

const DrawerComponent =
  version === 'base' ? TaskTemplateDrawerBase : TaskTemplateDrawerHead;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <I18nextProvider i18n={i18n}>
        <ConfigProvider theme={getThemeConfig(themeMode)}>
          <div style={{ minHeight: '100vh', background: bgLayout }}>
            <DrawerComponent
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

/**
 * Normalize a render-tier finding into a stable (theme, gate, element) key
 * so PR head findings are compared against origin/main per rule and element.
 */
function findingKey(f) {
  const rawFile = String(f.file || '');
  const themeMatch = rawFile.match(/theme=(light|dark)/);
  const theme = themeMatch ? themeMatch[1] : 'unknown';
  const gate = String(f.gate || '');
  // Extract element descriptor from evidence while stripping volatile numeric ratios/coords
  const element = String(f.evidence || '')
    .replace(/\b\d+(?:\.\d+)?:\d+(?:\.\d+)?\b/g, '<ratio>')
    .replace(/\b\d+(?:\.\d+)?px\b/g, '<px>')
    .trim();
  return `${theme} | gate ${gate} | ${element}`;
}

function buildFailMultiset(findings) {
  const map = new Map();
  for (const f of findings || []) {
    if (f.grade !== 'FAIL') continue;
    const key = findingKey(f);
    const entry = map.get(key) || { count: 0, samples: [] };
    entry.count += 1;
    if (entry.samples.length < 2) {
      entry.samples.push({ gate: f.gate, file: f.file, evidence: f.evidence });
    }
    map.set(key, entry);
  }
  return map;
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
  const base = resolveBaseRef();
  const baseSource = readGitFile(base.ref, DRAWER_REL_PATH);

  writeFileSync(BASE_DRAWER_TMP, baseSource, 'utf8');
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
      DRAWER_REL_PATH,
    ]);
    console.log('=== Hallmark static Floor (--scope component) ===');
    console.log(staticRes.stdout.trim());
    if (staticRes.stderr.trim()) console.error(staticRes.stderr.trim());
    if (staticRes.status !== 0) {
      exitCode = 1;
    }

    // 2. Hallmark render-tier Floor check: origin/main (base) vs PR branch (head)
    rmSync(HALLMARK_LOCAL_SHOTS, { recursive: true, force: true });

    const baseRes = runSloplint([
      '--tier',
      'floor',
      '--scope',
      'component',
      '--render',
      '--json',
      '--url',
      `${baseUrl}?theme=light&version=base`,
      '--url',
      `${baseUrl}?theme=dark&version=base`,
    ]);
    const baseJson = JSON.parse(baseRes.stdout);
    if (baseJson.summary?.render !== 'ran') {
      throw new Error(
        `Base (${base.ref}) Hallmark render tier did not run: ${JSON.stringify(baseJson.summary)}`
      );
    }

    // Clear base shots so render-shots artifact contains the PR head shots
    rmSync(HALLMARK_LOCAL_SHOTS, { recursive: true, force: true });

    const headRes = runSloplint([
      '--tier',
      'floor',
      '--scope',
      'component',
      '--render',
      '--json',
      '--url',
      `${baseUrl}?theme=light&version=head`,
      '--url',
      `${baseUrl}?theme=dark&version=head`,
    ]);
    const headJson = JSON.parse(headRes.stdout);
    if (headJson.summary?.render !== 'ran') {
      throw new Error(
        `PR head Hallmark render tier did not run: ${JSON.stringify(headJson.summary)}`
      );
    }

    if (existsSync(HALLMARK_LOCAL_SHOTS)) {
      cpSync(HALLMARK_LOCAL_SHOTS, RENDER_SHOTS_DIR, { recursive: true });
    }

    // Compare FAIL findings against origin/main per (theme, gate, element)
    const baseFailMap = buildFailMultiset(baseJson.findings);
    const headFailMap = buildFailMultiset(headJson.findings);
    const regressions = [];

    for (const [key, headEntry] of headFailMap.entries()) {
      const baseCount = baseFailMap.get(key)?.count || 0;
      if (headEntry.count > baseCount) {
        regressions.push({
          key,
          baseCount,
          headCount: headEntry.count,
          samples: headEntry.samples,
        });
      }
    }

    const renderComparison = {
      baseRef: base.ref,
      baseSha: base.sha,
      staticExitCode: staticRes.status,
      baseSummary: baseJson.summary,
      headSummary: headJson.summary,
      baseFailCount: (baseJson.findings || []).filter((f) => f.grade === 'FAIL').length,
      headFailCount: (headJson.findings || []).filter((f) => f.grade === 'FAIL').length,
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
        `=== Render Floor Comparison (${base.ref} ${base.sha.slice(0, 8)} vs PR head, per theme/gate/element) ===`,
        JSON.stringify(renderComparison, null, 2),
      ].join('\n') + '\n',
      'utf8'
    );

    console.log('=== Hallmark render Floor comparison (main vs head) ===');
    console.log(JSON.stringify(renderComparison, null, 2));

    if (regressions.length > 0) {
      console.error(
        'New Hallmark render Floor FAIL regressions vs main detected:',
        JSON.stringify(regressions, null, 2)
      );
      exitCode = 1;
    }

    // 3. Capture full 8-width (320..1920) x 2 themes (light/dark) screenshots
    //    and verify contrast, single focus ring, and German 320px layout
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

        await page.goto(`${baseUrl}?theme=${themeMode}&version=head`, {
          waitUntil: 'networkidle0',
          timeout: 60000,
        });

        await page.waitForSelector('.ant-alert-warning', { timeout: 15000 });
        await page.evaluate(() => document.fonts?.ready);

        // Focus confirmation checkbox via keyboard Tab on 1280px to verify :focus-visible ring
        // contrast, single ring, and dark-mode disabled Save button styling
        let focusMetrics = null;
        if (width === 1280) {
          let reachedViaTab = false;
          for (let step = 0; step < 15; step += 1) {
            await page.keyboard.press('Tab');
            const isTargetFocused = await page.evaluate(() => {
              const target = document.querySelector(
                '.task-template-drawer-depth-confirm .ant-checkbox-input'
              );
              return Boolean(target && document.activeElement === target);
            });
            if (isTargetFocused) {
              reachedViaTab = true;
              break;
            }
          }

          focusMetrics = await page.evaluate((tabOk) => {
            const parseRgba = (str) => {
              const m = String(str).match(
                /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/
              );
              if (!m) return null;
              return {
                r: Number(m[1]),
                g: Number(m[2]),
                b: Number(m[3]),
                a: m[4] === undefined ? 1 : Number(m[4]),
              };
            };
            const blendOver = (fg, bg) => ({
              r: fg.r * fg.a + bg.r * (1 - fg.a),
              g: fg.g * fg.a + bg.g * (1 - fg.a),
              b: fg.b * fg.a + bg.b * (1 - fg.a),
              a: 1,
            });
            const relLum = ({ r, g, b }) => {
              const lin = [r, g, b].map((v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
              });
              return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
            };
            const contrast = (c1, c2) => {
              const l1 = relLum(c1);
              const l2 = relLum(c2);
              return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            };

            const alertEl = document.querySelector('.ant-alert-warning');
            const descEl = document.querySelector('.task-template-drawer-depth-description');
            const wrapEl = document.querySelector('.task-template-drawer-depth-confirm-wrap');
            const innerEl = document.querySelector(
              '.task-template-drawer-depth-confirm .ant-checkbox-inner'
            );
            const saveBtn = document.querySelector('button[aria-label="Save"]');
            const cancelBtn = document.querySelector('button[aria-label="Cancel"]');

            const alertBg = parseRgba(getComputedStyle(alertEl).backgroundColor);
            const descFgRaw = parseRgba(getComputedStyle(descEl).color);
            const descFg = descFgRaw && alertBg ? blendOver(descFgRaw, alertBg) : null;
            const descContrast =
              descFg && alertBg ? Number(contrast(descFg, alertBg).toFixed(2)) : 0;

            const wrapShadow = getComputedStyle(wrapEl).boxShadow;
            const visibleShadowColors = [...wrapShadow.matchAll(/rgba?\([^)]+\)/g)]
              .map((m) => parseRgba(m[0]))
              .filter((c) => c && c.a > 0);
            // Tailwind ring-offset-2 + ring-2 emits two visible shadows: [offsetColor, ringColor]
            const offsetColor = visibleShadowColors[0] || null;
            const ringColorRaw = visibleShadowColors[1] || null;
            const ringColor =
              ringColorRaw && alertBg ? blendOver(ringColorRaw, alertBg) : null;
            const ringContrast =
              ringColor && alertBg ? Number(contrast(ringColor, alertBg).toFixed(2)) : 0;
            const offsetMatchesBg =
              Boolean(offsetColor && alertBg) &&
              Math.abs(offsetColor.r - alertBg.r) <= 2 &&
              Math.abs(offsetColor.g - alertBg.g) <= 2 &&
              Math.abs(offsetColor.b - alertBg.b) <= 2;

            const innerStyle = getComputedStyle(innerEl);
            const innerHasNoOutline =
              innerStyle.outlineStyle === 'none' || innerStyle.outlineWidth === '0px';

            const saveDisabledBg = saveBtn ? getComputedStyle(saveBtn).backgroundColor : '';
            const saveDisabledColor = saveBtn ? getComputedStyle(saveBtn).color : '';
            const cancelColor = cancelBtn ? getComputedStyle(cancelBtn).color : '';
            const saveDisabledNotPrimary =
              saveDisabledBg !== 'rgb(24, 144, 255)' &&
              saveDisabledBg !== 'rgb(23, 125, 220)';
            const saveDisabledTextMuted =
              Boolean(saveDisabledColor && cancelColor) &&
              saveDisabledColor !== cancelColor;

            return {
              reachedViaTab: tabOk,
              descContrast,
              ringContrast,
              offsetMatchesBg,
              innerHasNoOutline,
              saveDisabledBg,
              saveDisabledColor,
              cancelColor,
              saveDisabledNotPrimary,
              saveDisabledTextMuted,
              wrapShadow,
            };
          }, reachedViaTab);

          if (
            !focusMetrics.reachedViaTab ||
            focusMetrics.descContrast < 4.5 ||
            focusMetrics.ringContrast < 3.0 ||
            !focusMetrics.offsetMatchesBg ||
            !focusMetrics.innerHasNoOutline ||
            !focusMetrics.saveDisabledNotPrimary ||
            !focusMetrics.saveDisabledTextMuted
          ) {
            console.error(
              `Contrast/focus/disabled check failed in ${themeMode} theme:`,
              JSON.stringify(focusMetrics)
            );
            exitCode = 1;
          }
        }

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

          const checkboxBox = document
            .querySelector('.task-template-drawer-depth-confirm .ant-checkbox')
            ?.getBoundingClientRect();
          const checkboxWrapper = document
            .querySelector('.task-template-drawer-depth-confirm')
            ?.getBoundingClientRect();
          const checkboxAlignedTop =
            checkboxBox && checkboxWrapper
              ? checkboxBox.top - checkboxWrapper.top <= 8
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
            checkboxAlignedTop,
          };
        });

        const shotName = `template-drawer-${themeMode}-${width}.png`;
        await page.screenshot({
          path: join(SCREENSHOTS_DIR, shotName),
          fullPage: false,
        });

        // Verify mouse click on checkbox does NOT show :focus-visible ring
        if (width === 1280 && focusMetrics) {
          await page.click('.task-template-drawer-depth-confirm');
          const clickShadow = await page.evaluate(() => {
            const wrapEl = document.querySelector('.task-template-drawer-depth-confirm-wrap');
            return wrapEl ? getComputedStyle(wrapEl).boxShadow : '';
          });
          const clickHasRing = clickShadow !== 'none' && /rgba?\([^)]+\)/.test(clickShadow) &&
            [...clickShadow.matchAll(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*([\d.]+))?\s*\)/g)]
              .some((m) => m[1] === undefined || Number(m[1]) > 0);
          focusMetrics.clickHasNoRing = !clickHasRing;
          if (clickHasRing) {
            console.error(
              `Mouse click should not show focus-visible ring in ${themeMode} theme:`,
              clickShadow
            );
            exitCode = 1;
          }
        }

        const passed =
          pageErrors.length === 0 &&
          !metrics.docOverflow &&
          !metrics.modalOverflow &&
          metrics.modalFitsViewport &&
          metrics.alertVisible &&
          metrics.alertHasWarningText &&
          metrics.saveDisabled &&
          !metrics.buttonsOverlap &&
          metrics.checkboxAlignedTop;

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
          ...(focusMetrics ? { focusMetrics } : {}),
        });

        await page.close();
      }
    }

    // 4. Verify German locale at 320px (no horizontal overflow, checkbox top-aligned)
    const dePage = await browser.newPage();
    await dePage.setViewport({ width: 320, height: 900, deviceScaleFactor: 1 });
    await dePage.goto(`${baseUrl}?theme=light&version=head&lng=de`, {
      waitUntil: 'networkidle0',
      timeout: 60000,
    });
    await dePage.waitForSelector('.ant-alert-warning', { timeout: 15000 });
    await dePage.evaluate(() => document.fonts?.ready);
    const deMetrics = await dePage.evaluate(() => {
      const desc = document.querySelector('.task-template-drawer-depth-description');
      const descStyle = desc ? getComputedStyle(desc) : null;
      const checkboxBox = document
        .querySelector('.task-template-drawer-depth-confirm .ant-checkbox')
        ?.getBoundingClientRect();
      const checkboxWrapper = document
        .querySelector('.task-template-drawer-depth-confirm')
        ?.getBoundingClientRect();
      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        wordBreak: descStyle?.wordBreak || '',
        checkboxTopOffset:
          checkboxBox && checkboxWrapper
            ? Number((checkboxBox.top - checkboxWrapper.top).toFixed(1))
            : -1,
      };
    });
    await dePage.screenshot({
      path: join(SCREENSHOTS_DIR, 'template-drawer-de-light-320.png'),
      fullPage: false,
    });
    await dePage.close();

    if (
      deMetrics.docOverflow ||
      deMetrics.wordBreak !== 'normal' ||
      deMetrics.checkboxTopOffset < 0 ||
      deMetrics.checkboxTopOffset > 8
    ) {
      console.error('German 320px layout check failed:', JSON.stringify(deMetrics));
      exitCode = 1;
    }

    writeFileSync(
      join(OUT_DIR, 'hallmark-layout-report.json'),
      JSON.stringify({ widths: HALLMARK_WIDTHS, themes: THEMES, results, deMetrics }, null, 2),
      'utf8'
    );

    if (exitCode === 0) {
      console.log(
        `Hallmark static + render Floor checks (vs ${base.ref} ${base.sha.slice(0, 8)}) and ${results.length} screenshots (+ de 320px) passed.`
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
    rmSync(BASE_DRAWER_TMP, { force: true });
    rmSync(HARNESS_HTML, { force: true });
    rmSync(HARNESS_TSX, { force: true });
    rmSync(join(REPO_ROOT, '.hallmark'), { recursive: true, force: true });
    process.exit(exitCode);
  }
}

run();
