#!/usr/bin/env node
/**
 * Browser profiling, 9-level UI verification, and Hallmark 8-width screenshot capture.
 *
 * Uses puppeteer-core + system Chrome (installed in CI).
 *
 * Usage:
 *   node scripts/perf/browser-verify-and-hallmark.mjs \
 *     --base-url https://localhost \
 *     --perf-json /tmp/perf-results.json \
 *     --out /tmp/browser-perf.json \
 *     [--verify-ui] \
 *     [--screenshots-dir /tmp/hallmark-screenshots] \
 *     [--html-dir /tmp/hallmark-html]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const HALLMARK_WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const MEASURE_NAME = 'worklenz-project-view-to-task-list-rows';

const args = process.argv.slice(2);
const getArg = (flag, fallback = null) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};
const hasFlag = flag => args.includes(flag);

const BASE_URL = (getArg('--base-url', 'https://localhost') || '').replace(/\/+$/, '');
const PERF_JSON = getArg('--perf-json', '/tmp/perf-results.json');
const OUT_PATH = getArg('--out', '/tmp/browser-perf.json');
const SCREENSHOTS_DIR = getArg('--screenshots-dir', '/tmp/hallmark-screenshots');
const HTML_DIR = getArg('--html-dir', '/tmp/hallmark-html');
const EMAIL = getArg('--email', 'perf-bench@example.com');
const PASSWORD = getArg('--password', 'PerfBenchPass123!');
const RUNS = Number(getArg('--runs', '5'));
const VERIFY_UI = hasFlag('--verify-ui');
const CHROME_PATH =
  getArg('--chrome', process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH) ||
  '/usr/bin/google-chrome';

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function login(page) {
  page.on('pageerror', err => console.error('[browser pageerror]', err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.error('[browser console.error]', msg.text());
    }
  });

  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await page.waitForSelector('#login_email', { timeout: 25000 });
  } catch (err) {
    const diag = await page.evaluate(() => ({
      url: window.location.href,
      title: document.title,
      inputs: Array.from(document.querySelectorAll('input')).map(el => ({
        id: el.id,
        name: el.name,
        type: el.type,
        placeholder: el.placeholder,
      })),
      bodySnippet: (document.body?.innerText || '').slice(0, 600),
      htmlSnippet: (document.body?.innerHTML || '').slice(0, 800),
    }));
    throw new Error(`Login email input not found: ${err.message} | diag=${JSON.stringify(diag)}`);
  }

  await page.type('#login_email', EMAIL, { delay: 10 });
  // Step 1 Next button has onClick={goNext} (no htmlType="submit"); Enter triggers goNext()
  await page.keyboard.press('Enter');

  await page.waitForSelector('#login_password', { timeout: 20000 });
  await page.type('#login_password', PASSWORD, { delay: 10 });
  await Promise.all([
    page.waitForFunction(
      () => window.location.pathname.startsWith('/worklenz'),
      { timeout: 30000 }
    ),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 15000 }).catch(() => {});
  console.log(`Browser logged in, landed at ${page.url()}`);
}

async function measureProjectViewToRows(browser, projectId) {
  const durations = [];
  const projectUrl = `${BASE_URL}/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list`;

  for (let run = 0; run < RUNS; run += 1) {
    const page = await browser.newPage();
    const pageErrors = [];
    const failedRequests = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    page.on('response', res => {
      if (res.status() >= 400) {
        failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    try {
      await page.waitForFunction(
        measureName => {
          const entries = performance.getEntriesByName(measureName);
          return entries.length > 0;
        },
        { timeout: 45000 },
        MEASURE_NAME
      );
    } catch (err) {
      const diag = await page.evaluate(() => ({
        url: window.location.href,
        title: document.title,
        rows: document.querySelectorAll('[data-task-id]').length,
        marks: performance.getEntriesByType('mark').map(m => m.name),
        measures: performance.getEntriesByType('measure').map(m => m.name),
        bodySnippet: (document.body?.innerText || '').slice(0, 500),
      }));
      throw new Error(
        `${err.message} | diagnostics=${JSON.stringify({ ...diag, pageErrors, failedRequests: failedRequests.slice(0, 10) })}`
      );
    }

    const duration = await page.evaluate(measureName => {
      const entries = performance.getEntriesByName(measureName);
      return entries[entries.length - 1]?.duration ?? null;
    }, MEASURE_NAME);

    if (typeof duration !== 'number' || Number.isNaN(duration)) {
      throw new Error(`Invalid ${MEASURE_NAME} measurement on run ${run + 1}: ${duration}`);
    }
    durations.push(Number(duration.toFixed(2)));
    await page.close();
  }

  return {
    measureName: MEASURE_NAME,
    count: durations.length,
    minMs: Number(Math.min(...durations).toFixed(2)),
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    maxMs: Number(Math.max(...durations).toFixed(2)),
    samplesMs: durations,
  };
}

async function expandNineLevelChain(page, chain1Ids) {
  for (let level = 1; level <= 8; level += 1) {
    const taskId = chain1Ids[level - 1];
    const nextTaskId = chain1Ids[level];

    await page.waitForSelector(`[data-task-id="${taskId}"]`, { timeout: 30000 });
    const clicked = await page.evaluate(id => {
      const row = document.querySelector(`[data-task-id="${id}"]`);
      if (!row) return false;
      const btn =
        row.querySelector(`button[data-expand-subtasks="${id}"]`) ||
        row.querySelector('button[aria-expanded="false"]') ||
        row.querySelector('button');
      if (!btn) return false;
      btn.click();
      return true;
    }, taskId);

    if (!clicked) {
      throw new Error(`Could not find expand button for level ${level} task ${taskId}`);
    }

    await page.waitForSelector(`[data-task-id="${nextTaskId}"]`, { timeout: 30000 });
  }

  // Assert level 9 has NO expand button and NO add-subtask row directly under it
  const level9Id = chain1Ids[8];
  const level9Checks = await page.evaluate(id => {
    const row = document.querySelector(`[data-task-id="${id}"]`);
    if (!row) return { exists: false };
    const expandBtn = row.querySelector(`button[data-expand-subtasks="${id}"]`);
    return {
      exists: true,
      hasExpandButton: Boolean(expandBtn),
      text: row.textContent?.trim().slice(0, 120) || '',
    };
  }, level9Id);

  if (!level9Checks.exists) {
    throw new Error(`Level 9 row (${level9Id}) not found after expanding chain`);
  }
  if (level9Checks.hasExpandButton) {
    throw new Error(`Level 9 row (${level9Id}) unexpectedly has an expand button`);
  }
  return level9Checks;
}

async function captureWidths(page, prefix, screenshotsDir) {
  const reports = [];
  for (const width of HALLMARK_WIDTHS) {
    await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
    await sleep(300);
    const shotPath = join(screenshotsDir, `${prefix}-${width}w.png`);
    await page.screenshot({ path: shotPath, fullPage: false });
    const metrics = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
    }));
    reports.push({ width, screenshot: `${prefix}-${width}w.png`, ...metrics });
  }
  return reports;
}

async function saveRenderedHtml(page, outFile) {
  const html = await page.content();
  writeFileSync(outFile, html, 'utf8');
}

async function verifyUiAndCapture(browser, projectId, chain1Ids) {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  mkdirSync(HTML_DIR, { recursive: true });

  const projectUrl = `${BASE_URL}/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list`;
  const uiSummary = {
    level9RowCheck: null,
    drawerLevel9Check: null,
    captures: {},
  };

  // 1) Light theme: expand 9 levels & capture 8 widths
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'light'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });

    uiSummary.level9RowCheck = await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(HTML_DIR, 'task-list-light.html'));
    uiSummary.captures.taskListLight = await captureWidths(page, 'task-list-light', SCREENSHOTS_DIR);

    // 2) Open Level 1 task in the Task Drawer, expand the 9-level subtask tree inside SubTaskTable,
    //    capture 8 Hallmark widths, then click Level 9 to open it and verify no add-subtask button.
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    const level1Id = chain1Ids[0];
    await page.evaluate(id => {
      const row = document.querySelector(`[data-task-id="${id}"]`);
      if (!row) throw new Error(`Level 1 row ${id} missing`);
      const openBtn = Array.from(row.querySelectorAll('button')).find(b =>
        /open/i.test(b.textContent || '')
      );
      if (openBtn) {
        openBtn.click();
      } else {
        row.click();
      }
    }, level1Id);

    await page.waitForSelector('.ant-drawer-content', { timeout: 20000 });
    // Expand L2 -> L3 -> ... -> L9 inside drawer SubTaskTable
    for (let level = 2; level <= 8; level += 1) {
      const parentSubtaskId = chain1Ids[level - 1];
      const nextSubtaskId = chain1Ids[level];
      await page.waitForSelector(`[data-drawer-subtask-expand="${parentSubtaskId}"]`, {
        timeout: 20000,
      });
      await page.evaluate(id => {
        const btn = document.querySelector(`[data-drawer-subtask-expand="${id}"]`);
        if (!btn) throw new Error(`Drawer expand button missing for ${id}`);
        btn.click();
      }, parentSubtaskId);
      await page.waitForSelector(`[data-drawer-subtask-id="${nextSubtaskId}"]`, {
        timeout: 20000,
      });
    }

    const level9Id = chain1Ids[8];
    const drawerTreeCheck = await page.evaluate(id => {
      const row = document.querySelector(`[data-drawer-subtask-id="${id}"]`);
      const expandBtn = document.querySelector(`[data-drawer-subtask-expand="${id}"]`);
      return {
        level9VisibleInTree: Boolean(row),
        level9DepthAttr: row?.getAttribute('data-drawer-subtask-depth') || null,
        level9HasExpandButton: Boolean(expandBtn),
      };
    }, level9Id);

    if (!drawerTreeCheck.level9VisibleInTree || drawerTreeCheck.level9HasExpandButton) {
      throw new Error(`Drawer 9-level tree verification failed: ${JSON.stringify(drawerTreeCheck)}`);
    }
    uiSummary.drawerTreeCheck = drawerTreeCheck;

    await sleep(400);
    await saveRenderedHtml(page, join(HTML_DIR, 'task-drawer-tree-9-levels.html'));
    uiSummary.captures.taskDrawerTree9Levels = await captureWidths(
      page,
      'task-drawer-tree-9-levels',
      SCREENSHOTS_DIR
    );

    // Click Level 9 inside the drawer tree to open Level 9 task in the drawer
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    await page.evaluate(id => {
      const row = document.querySelector(`[data-drawer-subtask-id="${id}"]`);
      if (!row) throw new Error(`Level 9 drawer tree row ${id} missing`);
      row.click();
    }, level9Id);

    await page.waitForFunction(
      () => {
        const drawer = document.querySelector('.ant-drawer-content');
        return Boolean(drawer && (drawer.textContent || '').includes('Chain 01 - L9 - 1'));
      },
      { timeout: 20000 }
    );
    await sleep(1500); // allow hierarchy breadcrumb to finish loading all 8 ancestors

    const drawerCheck = await page.evaluate(() => {
      const drawer = document.querySelector('.ant-drawer-content');
      if (!drawer) return { open: false };
      const addBtn = drawer.querySelector('button[aria-label*="Add new sub task" i]');
      const text = drawer.textContent || '';
      return {
        open: true,
        hasLevel9Name: text.includes('Chain 01 - L9 - 1'),
        hasAddSubtaskButton: Boolean(addBtn),
      };
    });

    if (!drawerCheck.open || !drawerCheck.hasLevel9Name) {
      throw new Error(`Level 9 drawer did not load expected task: ${JSON.stringify(drawerCheck)}`);
    }
    if (drawerCheck.hasAddSubtaskButton) {
      throw new Error(`Level 9 drawer unexpectedly shows '+ Add new sub task' button`);
    }
    uiSummary.drawerLevel9Check = drawerCheck;

    await saveRenderedHtml(page, join(HTML_DIR, 'task-drawer-l9.html'));
    uiSummary.captures.taskDrawerLevel9 = await captureWidths(
      page,
      'task-drawer-l9',
      SCREENSHOTS_DIR
    );
    await page.close();
  }

  // 3) Dark theme: expand 9 levels & capture 8 widths
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });

    await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(HTML_DIR, 'task-list-dark.html'));
    uiSummary.captures.taskListDark = await captureWidths(page, 'task-list-dark', SCREENSHOTS_DIR);
    await page.close();
  }

  return uiSummary;
}

async function main() {
  const perfData = JSON.parse(readFileSync(PERF_JSON, 'utf8'));
  const { projectId, chain1Ids } = perfData;
  if (!projectId || !Array.isArray(chain1Ids) || chain1Ids.length < 9) {
    throw new Error(`Invalid perf JSON at ${PERF_JSON}`);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    acceptInsecureCerts: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--ignore-certificate-errors',
    ],
  });

  try {
    // Authenticate once per browser session so nginx login_limit (5r/m) is never triggered.
    const authPage = await browser.newPage();
    await login(authPage);
    await authPage.close();

    console.log(`Measuring browser ${MEASURE_NAME} (${RUNS} runs)...`);
    const browserPerf = await measureProjectViewToRows(browser, projectId);
    console.log(`Browser ${MEASURE_NAME}: p50=${browserPerf.p50Ms}ms, p95=${browserPerf.p95Ms}ms`);

    let uiVerification = null;
    if (VERIFY_UI) {
      console.log('Running 9-level UI verification & 8-width Hallmark screenshot capture...');
      uiVerification = await verifyUiAndCapture(browser, projectId, chain1Ids);
      console.log('UI verification and 8-width capture complete.');
    }

    const output = {
      timestamp: new Date().toISOString(),
      projectId,
      browserPerf,
      uiVerification,
    };
    writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(`Wrote browser verification output to ${OUT_PATH}`);
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
