#!/usr/bin/env node
/**
 * Browser profiling (including interleaved main vs branch 20-run mode),
 * full 9-level UI verification (expand, edit name/status on L1-L9, archived 9-level UI),
 * and Hallmark 8-width screenshot capture.
 *
 * Uses puppeteer-core + system Chrome (installed in CI).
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

// Optional interleaved comparison mode (runs main and branch alternately in isolated browser contexts)
const MAIN_BASE_URL = getArg('--main-base-url', null)?.replace(/\/+$/, '') || null;
const MAIN_PERF_JSON = getArg('--main-perf-json', null);
const MAIN_OUT_PATH = getArg('--main-out', null);

const SCREENSHOTS_DIR = getArg('--screenshots-dir', '/tmp/hallmark-screenshots');
const HTML_DIR = getArg('--html-dir', '/tmp/hallmark-html');
const MAIN_HTML_DIR = getArg('--main-html-dir', null);
const EMAIL = getArg('--email', 'perf-bench@example.com');
const PASSWORD = getArg('--password', 'PerfBenchPass123!');
const RUNS = Number(getArg('--runs', '20'));
const VERIFY_UI = hasFlag('--verify-ui');
const CHROME_PATH =
  getArg('--chrome', process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH) ||
  '/usr/bin/google-chrome';

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
};

const summarizeSamples = durations => ({
  measureName: MEASURE_NAME,
  count: durations.length,
  minMs: Number(Math.min(...durations).toFixed(2)),
  p50Ms: percentile(durations, 50),
  p95Ms: percentile(durations, 95),
  maxMs: Number(Math.max(...durations).toFixed(2)),
  samplesMs: durations,
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function login(page, baseUrl) {
  page.on('pageerror', err => console.error(`[browser pageerror ${baseUrl}]`, err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.error(`[browser console.error ${baseUrl}]`, msg.text());
    }
  });

  await page.goto(`${baseUrl}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await page.waitForSelector('#login_email', { timeout: 25000 });
  } catch (err) {
    const diag = await page.evaluate(() => ({
      url: window.location.href,
      title: document.title,
      bodySnippet: (document.body?.innerText || '').slice(0, 600),
    }));
    throw new Error(`Login email input not found at ${baseUrl}: ${err.message} | diag=${JSON.stringify(diag)}`);
  }

  await page.type('#login_email', EMAIL, { delay: 10 });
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
  console.log(`Browser logged in at ${baseUrl}, landed at ${page.url()}`);
}

async function dismissCookieBanner(page) {
  await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const acceptBtn = buttons.find(b => {
      const text = (b.textContent || '').trim();
      return /^Accept$/i.test(text) || /^Reject$/i.test(text);
    });
    if (acceptBtn) {
      acceptBtn.click();
    }
  });
  await sleep(200);
}

async function measureSingleProjectViewToRows(context, baseUrl, projectId, label) {
  const projectUrl = `${baseUrl}/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list`;
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('response', res => {
    if (res.status() >= 400) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    try {
      await page.waitForFunction(
        measureName => performance.getEntriesByName(measureName).length > 0,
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
        `[${label}] ${err.message} | diagnostics=${JSON.stringify({
          ...diag,
          pageErrors,
          failedRequests: failedRequests.slice(0, 10),
        })}`
      );
    }

    const duration = await page.evaluate(measureName => {
      const entries = performance.getEntriesByName(measureName);
      return entries[entries.length - 1]?.duration ?? null;
    }, MEASURE_NAME);

    if (typeof duration !== 'number' || Number.isNaN(duration)) {
      throw new Error(`[${label}] Invalid ${MEASURE_NAME} measurement: ${duration}`);
    }
    return Number(duration.toFixed(2));
  } finally {
    await page.close();
  }
}

async function measureProjectViewToRows(context, baseUrl, projectId, runs) {
  // 1 warmup run (excluded from samples)
  await measureSingleProjectViewToRows(context, baseUrl, projectId, 'warmup');
  const durations = [];
  for (let run = 0; run < runs; run += 1) {
    durations.push(await measureSingleProjectViewToRows(context, baseUrl, projectId, `run-${run + 1}`));
  }
  return summarizeSamples(durations);
}

async function measureInterleaved(mainContext, mainBaseUrl, mainProjectId, branchContext, branchBaseUrl, branchProjectId, runs) {
  // Warm up both stacks once before paired measurements
  await measureSingleProjectViewToRows(mainContext, mainBaseUrl, mainProjectId, 'warmup-main');
  await measureSingleProjectViewToRows(branchContext, branchBaseUrl, branchProjectId, 'warmup-branch');

  const mainSamples = [];
  const branchSamples = [];

  for (let run = 0; run < runs; run += 1) {
    if (run % 2 === 0) {
      mainSamples.push(
        await measureSingleProjectViewToRows(mainContext, mainBaseUrl, mainProjectId, `main-${run + 1}`)
      );
      branchSamples.push(
        await measureSingleProjectViewToRows(branchContext, branchBaseUrl, branchProjectId, `branch-${run + 1}`)
      );
    } else {
      branchSamples.push(
        await measureSingleProjectViewToRows(branchContext, branchBaseUrl, branchProjectId, `branch-${run + 1}`)
      );
      mainSamples.push(
        await measureSingleProjectViewToRows(mainContext, mainBaseUrl, mainProjectId, `main-${run + 1}`)
      );
    }
  }

  return {
    mainPerf: summarizeSamples(mainSamples),
    branchPerf: summarizeSamples(branchSamples),
  };
}

async function expandNineLevelChain(page, chainIds) {
  for (let level = 1; level <= 8; level += 1) {
    const taskId = chainIds[level - 1];
    const nextTaskId = chainIds[level];

    await page.waitForSelector(`[data-task-id="${taskId}"]`, { timeout: 30000 });
    const alreadyVisible = await page.evaluate(
      nextId => Boolean(document.querySelector(`[data-task-id="${nextId}"]`)),
      nextTaskId
    );
    if (!alreadyVisible) {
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
  }

  const level9Id = chainIds[8];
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

async function scrollTaskListForWidth(page, width, l9Id) {
  await page.evaluate(
    ({ w, rowId }) => {
      if (w <= 414) {
        const l9Row = document.querySelector(`[data-task-id="${rowId}"]`);
        if (l9Row) {
          l9Row.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
      } else {
        window.scrollTo(0, 0);
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const style = window.getComputedStyle(el);
          if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollTop > 0) {
            el.scrollTop = 0;
          }
        }
      }
    },
    { w: width, rowId: l9Id }
  );
}

async function captureWidths(page, prefix, screenshotsDir, overflowFailures, beforeShot = null) {
  const reports = [];
  for (const width of HALLMARK_WIDTHS) {
    await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    if (beforeShot) {
      await beforeShot(page, width);
      await sleep(150);
    }
    const shotPath = join(screenshotsDir, `${prefix}-${width}w.png`);
    await page.screenshot({ path: shotPath, fullPage: false });
    const metrics = await page.evaluate(() => {
      const iw = window.innerWidth;
      const docSw = document.documentElement.scrollWidth;
      const bodySw = document.body.scrollWidth;
      const offenders = [];
      if (docSw > iw) {
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.right > iw + 1) {
            const cls = typeof el.className === 'string' ? el.className.slice(0, 80) : '';
            offenders.push({
              tag: el.tagName,
              cls,
              right: Math.round(rect.right),
              width: Math.round(rect.width),
            });
            if (offenders.length >= 8) break;
          }
        }
      }
      return {
        innerWidth: iw,
        docScrollWidth: docSw,
        bodyScrollWidth: bodySw,
        offenders,
      };
    });
    if (metrics.docScrollWidth > metrics.innerWidth) {
      overflowFailures.push({
        screen: prefix,
        width,
        innerWidth: metrics.innerWidth,
        docScrollWidth: metrics.docScrollWidth,
        offenders: metrics.offenders,
      });
    }
    reports.push({
      width,
      screenshot: `${prefix}-${width}w.png`,
      innerWidth: metrics.innerWidth,
      docScrollWidth: metrics.docScrollWidth,
      bodyScrollWidth: metrics.bodyScrollWidth,
    });
  }
  return reports;
}

async function saveRenderedHtml(page, outFile) {
  const html = await page.content();
  writeFileSync(outFile, html, 'utf8');
}

async function expandDrawerNineLevelTree(page, chainIds) {
  for (let level = 2; level <= 8; level += 1) {
    const parentSubtaskId = chainIds[level - 1];
    const nextSubtaskId = chainIds[level];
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
}

async function openLevel9FromDrawerTree(page, level9Id) {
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
  await sleep(1500);
}

async function captureMainHtmlSnapshots(context, baseUrl, projectId, chain1Ids, mainHtmlDir) {
  mkdirSync(mainHtmlDir, { recursive: true });
  const projectUrl = `${baseUrl}/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list`;

  // Light list + drawer snapshots on main (symmetric L1-L9 expansion & drawer state with branch)
  {
    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'light'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);
    await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(mainHtmlDir, 'task-list-light.html'));

    await openTaskDrawerForRow(page, chain1Ids[0]);
    await expandDrawerNineLevelTree(page, chain1Ids);
    await page.evaluate(() => {
      const list = document.querySelector('.subtask-list');
      if (list) list.scrollIntoView({ block: 'start' });
    });
    await sleep(400);
    await saveRenderedHtml(page, join(mainHtmlDir, 'task-drawer-tree-9-levels.html'));

    await openLevel9FromDrawerTree(page, chain1Ids[8]);
    await saveRenderedHtml(page, join(mainHtmlDir, 'task-drawer-l9.html'));
    await page.close();
  }

  // Dark list snapshot on main
  {
    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);
    await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(mainHtmlDir, 'task-list-dark.html'));
    await page.close();
  }
}

// A status change moves the root task, with its expanded subtasks, to another status group.
// The list is virtualized, so those rows are not rendered until the list is scrolled to them.
async function scrollTaskListToRow(page, taskId) {
  await page.waitForSelector('[data-testid="virtuoso-item-list"] [data-task-id]', {
    timeout: 20000,
  });
  await page.evaluate(async id => {
    const selector = `[data-task-id="${id}"]`;
    if (document.querySelector(selector)) return;
    let scroller = document.querySelector('[data-testid="virtuoso-item-list"]');
    while (scroller && !/auto|scroll/.test(window.getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    if (!scroller) throw new Error('Task list scroll container not found');
    const step = Math.max(1, Math.floor(scroller.clientHeight / 2));
    for (let top = 0; top < scroller.scrollHeight; top += step) {
      scroller.scrollTop = top;
      await new Promise(resolve => setTimeout(resolve, 100));
      if (document.querySelector(selector)) return;
    }
  }, taskId);
}

async function openTaskDrawerForRow(page, taskId) {
  await page.waitForSelector(`[data-task-id="${taskId}"]`, { timeout: 20000 });
  await page.evaluate(id => {
    const row = document.querySelector(`[data-task-id="${id}"]`);
    if (!row) throw new Error(`Row ${id} missing`);
    row.scrollIntoView({ block: 'center' });
    const openBtn = Array.from(row.querySelectorAll('button')).find(b =>
      /open/i.test(b.textContent || '')
    );
    if (openBtn) {
      openBtn.click();
    } else {
      row.click();
    }
  }, taskId);
  await page.waitForSelector('.ant-drawer-content', { timeout: 20000 });
}

async function closeTaskDrawer(page) {
  const hasDrawer = await page.evaluate(() => Boolean(document.querySelector('.ant-drawer-open')));
  if (!hasDrawer) return;
  await page.evaluate(() => {
    const closeBtn = document.querySelector('.ant-drawer-close');
    if (closeBtn) closeBtn.click();
  });
  await page
    .waitForFunction(() => !document.querySelector('.ant-drawer-open'), { timeout: 10000 })
    .catch(async () => {
      await page.keyboard.press('Escape');
      await sleep(300);
    });
  await sleep(250);
}

async function activateTaskNameInput(page, inputSelector, maxAttempts = 4) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const alreadyOpen = await page.evaluate(
      sel => Boolean(document.querySelector(sel)),
      inputSelector
    );
    if (alreadyOpen) return;

    await page.waitForSelector('.ant-drawer-content .task-name-display', {
      visible: true,
      timeout: 10000,
    });

    await page.evaluate(
      () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );

    if (attempt % 2 === 1) {
      await page.click('.ant-drawer-content .task-name-display').catch(() => {});
    } else {
      await page.evaluate(() => {
        const el = document.querySelector('.ant-drawer-content .task-name-display');
        if (el) el.click();
      });
    }

    try {
      await page.waitForSelector(inputSelector, { visible: true, timeout: 3000 });
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      await sleep(250);
    }
  }
}

// Records focus changes, title-input removals and task-info fetches so a vanishing
// `.task-name-input` can be explained from the uploaded artifacts instead of guessed.
async function installTitleInputRecorder(page) {
  await page.evaluate(() => {
    if (window.__titleInputLog) return;
    const log = [];
    const t0 = performance.now();
    const describe = el =>
      el && el.tagName
        ? `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}`
        : String(el);
    const push = (kind, detail) =>
      log.push({ at: Math.round(performance.now() - t0), kind, ...detail });
    window.__titleInputLog = log;
    document.addEventListener(
      'focusout',
      e => {
        if (e.target?.closest?.('.task-name-input')) {
          push('title-focusout', {
            relatedTarget: describe(e.relatedTarget),
            active: describe(document.activeElement),
          });
        }
      },
      true
    );
    document.addEventListener(
      'focusin',
      e => push('focusin', { target: describe(e.target) }),
      true
    );
    new MutationObserver(records => {
      for (const r of records) {
        for (const n of r.removedNodes) {
          if (n.nodeType === 1 && (n.matches?.('.task-name-input') || n.querySelector?.('.task-name-input'))) {
            push('title-input-removed', { parent: describe(r.target), skeleton: Boolean(document.querySelector('.ant-drawer-content .ant-skeleton')) });
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (/\/api\/v1\/tasks\/info/.test(entry.name)) {
          push('task-info-request', { start: Math.round(entry.startTime - t0), durationMs: Math.round(entry.duration) });
        }
      }
    }).observe({ type: 'resource', buffered: false });
  });
}

async function dumpTitleInputDiagnostics(page, level, taskId, err) {
  try {
    mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    mkdirSync(HTML_DIR, { recursive: true });
    const diag = await page.evaluate(() => ({
      log: window.__titleInputLog || [],
      activeElement: document.activeElement?.outerHTML?.slice(0, 300) || null,
      hasInput: Boolean(document.querySelector('.ant-drawer-content .task-name-input')),
      hasDisplay: Boolean(document.querySelector('.ant-drawer-content .task-name-display')),
      hasSkeleton: Boolean(document.querySelector('.ant-drawer-content .ant-skeleton')),
      titleHtml: document.querySelector('.ant-drawer-content .task-drawer-title-name')?.outerHTML?.slice(0, 1500) || null,
    }));
    const base = `edit-level-${level}-failure`;
    writeFileSync(
      join(HTML_DIR, `${base}.json`),
      JSON.stringify({ level, taskId, error: String(err?.message || err), ...diag }, null, 2)
    );
    await page.screenshot({ path: join(SCREENSHOTS_DIR, `${base}.png`), fullPage: false });
    console.error(`Title input diagnostics for level ${level}: ${JSON.stringify(diag.log)}`);
  } catch (dumpErr) {
    console.error(`Could not capture title input diagnostics: ${dumpErr?.message || dumpErr}`);
  }
}

async function verifyEditAllNineLevels(context, projectUrl, projectId, chain1Ids) {
  const page = await context.newPage();
  const levelEdits = [];
  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);
    await expandNineLevelChain(page, chain1Ids);
    await installTitleInputRecorder(page);

    for (let level = 1; level <= 9; level += 1) {
      const taskId = chain1Ids[level - 1];
      const expectedBaseSnippet = `Chain 01 - L${level}`;

      await scrollTaskListToRow(page, taskId);
      await openTaskDrawerForRow(page, taskId);
      await page.waitForFunction(
        snippet => {
          const titleEl = document.querySelector('.ant-drawer-content .task-name-display');
          return Boolean(titleEl && (titleEl.textContent || '').includes(snippet));
        },
        { timeout: 20000 },
        expectedBaseSnippet
      );
      await page.waitForSelector('.ant-drawer-content .task-drawer-status-select', { timeout: 20000 });
      await page.waitForFunction(
        () =>
          !document.querySelector('.ant-drawer-content .task-drawer-title-name .ant-skeleton') &&
          !document.querySelector('.ant-drawer-content .ant-tabs-tabpane-active > .ant-skeleton'),
        { timeout: 20000 }
      );

      const beforeState = await page.evaluate(
        async ({ id, pid }) => {
          const res = await fetch(`/api/v1/tasks/info?task_id=${id}&project_id=${pid}`, {
            credentials: 'include',
          });
          const json = await res.json();
          const t = json?.body?.task || {};
          return { name: t.name || '', statusId: t.status_id || null };
        },
        { id: taskId, pid: projectId }
      );

      // Edit task name in drawer
      const editedName = `${beforeState.name} [E${level}]`;
      const inputSelector = '.ant-drawer-content input.task-name-input, .ant-drawer-content .task-name-input input';
      try {
        await activateTaskNameInput(page, inputSelector);
        await page.click(inputSelector, { clickCount: 3 });
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        await page.keyboard.press('Backspace');
        await page.type(inputSelector, editedName, { delay: 5 });
        await page.keyboard.press('Enter');
        await sleep(300);
      } catch (err) {
        await dumpTitleInputDiagnostics(page, level, taskId, err);
        throw err;
      }

      // Edit task status in drawer
      await page.click('.ant-drawer-content .task-drawer-status-select .ant-select-selector');
      await page.waitForSelector(
        '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option',
        { timeout: 10000 }
      );
      const chosenStatusLabel = await page.evaluate(() => {
        const dropdown = Array.from(document.querySelectorAll('.ant-select-dropdown')).find(
          d => !d.classList.contains('ant-select-dropdown-hidden')
        );
        if (!dropdown) return null;
        const options = Array.from(dropdown.querySelectorAll('.ant-select-item-option'));
        const nextOpt = options.find(opt => opt.getAttribute('aria-selected') !== 'true');
        if (!nextOpt) return null;
        nextOpt.click();
        return (nextOpt.textContent || '').trim();
      });
      if (!chosenStatusLabel) {
        throw new Error(`Could not pick alternate status option on level ${level} (${taskId})`);
      }

      // Poll backend via authenticated browser fetch to confirm persistence
      let persisted = { nameSaved: false, statusSaved: false, afterName: '', afterStatusId: null };
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await sleep(250);
        const after = await page.evaluate(
          async ({ id, pid }) => {
            const res = await fetch(`/api/v1/tasks/info?task_id=${id}&project_id=${pid}`, {
              credentials: 'include',
            });
            const json = await res.json();
            const t = json?.body?.task || {};
            return { name: t.name || '', statusId: t.status_id || null };
          },
          { id: taskId, pid: projectId }
        );
        persisted = {
          nameSaved: after.name === editedName,
          statusSaved: Boolean(after.statusId && after.statusId !== beforeState.statusId),
          afterName: after.name,
          afterStatusId: after.statusId,
        };
        if (persisted.nameSaved && persisted.statusSaved) break;
      }

      if (!persisted.nameSaved || !persisted.statusSaved) {
        throw new Error(
          `Level ${level} (${taskId}) edit persistence failed: before=${JSON.stringify(beforeState)} after=${JSON.stringify(persisted)}`
        );
      }

      levelEdits.push({
        level,
        taskId,
        chosenStatusLabel,
        nameSaved: persisted.nameSaved,
        statusSaved: persisted.statusSaved,
      });

      await closeTaskDrawer(page);
    }

    return levelEdits;
  } finally {
    await page.close();
  }
}

async function verifyArchivedUiNineLevels(context, projectUrl, archivedChainIds) {
  if (!Array.isArray(archivedChainIds) || archivedChainIds.length < 9) {
    throw new Error(`Missing archivedChainIds in perf JSON (got ${archivedChainIds?.length || 0})`);
  }

  const page = await context.newPage();
  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);

    // Open Filters panel and toggle "Show Archived"
    const openedFilters = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const filterBtn = btns.find(b => /Filters/i.test(b.textContent || ''));
      if (!filterBtn) return false;
      filterBtn.click();
      return true;
    });
    if (!openedFilters) {
      throw new Error('Filters button not found when verifying archived mode in UI');
    }

    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('label')).some(l =>
          /Show Archived/i.test(l.textContent || '')
        ),
      { timeout: 10000 }
    );

    await page.evaluate(() => {
      const label = Array.from(document.querySelectorAll('label')).find(l =>
        /Show Archived/i.test(l.textContent || '')
      );
      const checkbox = label?.querySelector('input[type="checkbox"]');
      if (!checkbox) throw new Error('Show Archived checkbox not found');
      if (!checkbox.checked) checkbox.click();
    });
    await page.keyboard.press('Escape');
    await sleep(400);

    // Wait for archived chain root and expand all 9 levels in UI
    await page.waitForSelector(`[data-task-id="${archivedChainIds[0]}"]`, { timeout: 30000 });
    for (let level = 1; level <= 8; level += 1) {
      const parentId = archivedChainIds[level - 1];
      const childId = archivedChainIds[level];
      const childAlreadyVisible = await page.evaluate(
        id => Boolean(document.querySelector(`[data-task-id="${id}"]`)),
        childId
      );
      if (!childAlreadyVisible) {
        const clicked = await page.evaluate(id => {
          const row = document.querySelector(`[data-task-id="${id}"]`);
          const btn =
            row?.querySelector(`button[data-expand-subtasks="${id}"]`) ||
            row?.querySelector('button[aria-expanded="false"]') ||
            row?.querySelector('button');
          if (!btn) return false;
          btn.click();
          return true;
        }, parentId);
        if (!clicked) {
          throw new Error(`Could not expand archived level ${level} (${parentId}) in UI`);
        }
        await page.waitForSelector(`[data-task-id="${childId}"]`, { timeout: 20000 });
      }
    }

    const visibleIds = await page.evaluate(
      ids => ids.filter(id => Boolean(document.querySelector(`[data-task-id="${id}"]`))),
      archivedChainIds
    );

    if (visibleIds.length !== 9) {
      throw new Error(
        `Archived 9-level UI check failed: only ${visibleIds.length}/9 levels visible`
      );
    }

    return {
      visibleLevels: visibleIds.length,
      rootId: archivedChainIds[0],
      leafId: archivedChainIds[8],
    };
  } finally {
    await page.close();
  }
}

async function verifyCreateSubtaskL8ToL9(context, projectUrl, projectId, chain1Ids) {
  const level8Id = chain1Ids[7];
  const tableTaskName = 'UI Created L9 Table';
  const drawerTaskName = 'UI Created L9 Drawer';

  const pollSubtaskExists = async (page, expectedName) => {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await sleep(250);
      const found = await page.evaluate(
        async ({ parentId, name }) => {
          const res = await fetch(`/api/v1/sub-tasks/${parentId}`, { credentials: 'include' });
          const json = await res.json();
          const list = Array.isArray(json?.body) ? json.body : [];
          return list.some(item => (item.name || '').trim() === name);
        },
        { parentId: level8Id, name: expectedName }
      );
      if (found) return true;
    }
    return false;
  };

  // 1) Create L9 subtask via Task List table AddSubtaskRow under L8
  let viaTable = false;
  {
    const page = await context.newPage();
    try {
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await expandNineLevelChain(page, chain1Ids);

      const addBtnSel = `button[data-add-subtask-parent="${level8Id}"]`;
      await page.waitForSelector(addBtnSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const btn = document.querySelector(sel);
        if (!btn) throw new Error(`AddSubtaskRow button not found for L8 (${sel})`);
        btn.scrollIntoView({ block: 'center' });
        btn.click();
      }, addBtnSel);

      const inputSel = 'input[placeholder*="subtask" i]';
      await page.waitForSelector(inputSel, { timeout: 10000 });
      await page.type(inputSel, tableTaskName, { delay: 5 });
      await page.keyboard.press('Enter');

      viaTable = await pollSubtaskExists(page, tableTaskName);
      if (!viaTable) {
        throw new Error(`Failed to persist L9 subtask created via task list table (${tableTaskName})`);
      }
    } finally {
      await page.close();
    }
  }

  // 2) Create L9 subtask via Task Drawer SubTaskTable on L8
  let viaDrawer = false;
  {
    const page = await context.newPage();
    try {
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await expandNineLevelChain(page, chain1Ids);

      await openTaskDrawerForRow(page, level8Id);
      const addDrawerBtnSel = '.ant-drawer-content button[aria-label*="Add new sub task" i]';
      await page.waitForSelector(addDrawerBtnSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const btn = document.querySelector(sel);
        if (!btn) throw new Error('Drawer add subtask button missing on L8');
        btn.scrollIntoView({ block: 'center' });
        btn.click();
      }, addDrawerBtnSel);

      await page.waitForSelector('.ant-drawer-content .subtask-table-input', { timeout: 10000 });
      await page.type('.ant-drawer-content .subtask-table-input', drawerTaskName, { delay: 5 });
      await page.keyboard.press('Enter');

      viaDrawer = await pollSubtaskExists(page, drawerTaskName);
      if (!viaDrawer) {
        throw new Error(`Failed to persist L9 subtask created via task drawer (${drawerTaskName})`);
      }
    } finally {
      await page.close();
    }
  }

  return { viaTable, viaDrawer, parentLevel8Id: level8Id };
}

async function captureHallmarkStates(context, projectUrl, chain1Ids, emptyLeafTaskId, screenshotsDir) {
  if (!emptyLeafTaskId) {
    throw new Error('emptyLeafTaskId is required for empty-state Hallmark capture');
  }
  const captured = [];

  // A) Empty drawer subtasks state (seeded leaf Chain 01 - L2 - 2 with 0 subtasks) + focus ring in list
  {
    const page = await context.newPage();
    try {
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);

      // Focus ring on list expand button (keyboard focus, dark theme)
      const expandSel = `button[data-expand-subtasks="${chain1Ids[0]}"]`;
      await page.waitForSelector(expandSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const btn = document.querySelector(sel);
        if (btn) btn.focus();
      }, expandSel);
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-focus-list-1440w.png'), fullPage: false });
      captured.push('state-focus-list-1440w.png');

      // Focus ring on list expand button (light theme)
      await page.evaluate(() => localStorage.setItem('theme', 'light'));
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await page.waitForSelector(expandSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const btn = document.querySelector(sel);
        if (btn) btn.focus();
      }, expandSel);
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-focus-list-light-1440w.png'), fullPage: false });
      captured.push('state-focus-list-light-1440w.png');

      // Empty drawer subtasks state in light theme (while page is already in light theme)
      await page.click(expandSel);
      await openTaskDrawerForRow(page, emptyLeafTaskId);
      await page.waitForSelector('.ant-drawer-content button[aria-label*="Add new sub task" i]', {
        timeout: 15000,
      });
      await page.evaluate(() => {
        const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
        if (!sec) throw new Error('Subtasks section missing on empty task drawer (light)');
        sec.scrollIntoView({ block: 'center' });
      });
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-empty-light-1440w.png'), fullPage: false });
      captured.push('state-drawer-empty-light-1440w.png');

      // Restore dark theme before continuing
      await page.evaluate(() => localStorage.setItem('theme', 'dark'));
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await page.waitForSelector(expandSel, { timeout: 20000 });

      // Expand Chain 01 - L1 so Chain 01 - L2 - 2 (0 subtasks, always above the fold) is in DOM
      await page.click(expandSel);
      await openTaskDrawerForRow(page, emptyLeafTaskId);
      await page.waitForSelector('.ant-drawer-content button[aria-label*="Add new sub task" i]', {
        timeout: 15000,
      });
      await page.evaluate(() => {
        const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
        if (!sec) throw new Error('Subtasks section missing on empty task drawer');
        sec.scrollIntoView({ block: 'center' });
      });
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-empty-1440w.png'), fullPage: false });
      captured.push('state-drawer-empty-1440w.png');

      await page.setViewport({ width: 375, height: 900, deviceScaleFactor: 1 });
      await sleep(250);
      await page.evaluate(() => {
        const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
        if (sec) sec.scrollIntoView({ block: 'center' });
      });
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-empty-375w.png'), fullPage: false });
      captured.push('state-drawer-empty-375w.png');
    } finally {
      await page.close();
    }
  }

  // B) Drawer tree states: focus ring, loading spinner, and error state
  {
    const page = await context.newPage();
    try {
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await openTaskDrawerForRow(page, chain1Ids[0]);

      const l2ExpandSel = `[data-drawer-subtask-expand="${chain1Ids[1]}"]`;
      await page.waitForSelector(l2ExpandSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const el = document.querySelector(sel);
        if (el) {
          el.scrollIntoView({ block: 'center' });
          el.focus();
        }
      }, l2ExpandSel);
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-focus-drawer-1440w.png'), fullPage: false });
      captured.push('state-focus-drawer-1440w.png');

      // Intercept nested sub-tasks request to capture loading spinner, then error state
      let mode = 'loading';
      let releaseLoading = null;
      await page.setRequestInterception(true);
      page.on('request', req => {
        if (req.url().includes(`/api/v1/sub-tasks/${chain1Ids[1]}`)) {
          if (mode === 'loading') {
            releaseLoading = () =>
              req.respond({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({ done: false, message: 'Simulated error' }),
              });
            return;
          }
          if (mode === 'error') {
            req.respond({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ done: false, message: 'Simulated error' }),
            });
            return;
          }
        }
        req.continue();
      });

      await page.click(l2ExpandSel);
      await page.waitForSelector(`[data-drawer-subtask-loading="${chain1Ids[1]}"]`, { timeout: 10000 });
      await sleep(150);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-loading-1440w.png'), fullPage: false });
      captured.push('state-drawer-loading-1440w.png');

      // Release with 500 so error state renders immediately (dark theme)
      mode = 'error';
      if (releaseLoading) releaseLoading();
      await page.waitForSelector(`[data-drawer-subtask-error="${chain1Ids[1]}"]`, { timeout: 10000 });
      await sleep(150);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-error-1440w.png'), fullPage: false });
      captured.push('state-drawer-error-1440w.png');

      // Capture drawer loading & error state in light theme as well
      mode = 'loading';
      releaseLoading = null;
      await page.evaluate(() => localStorage.setItem('theme', 'light'));
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await openTaskDrawerForRow(page, chain1Ids[0]);
      await page.waitForSelector(l2ExpandSel, { timeout: 20000 });
      await page.evaluate(sel => {
        const el = document.querySelector(sel);
        if (el) {
          el.scrollIntoView({ block: 'center' });
          el.focus();
        }
      }, l2ExpandSel);
      await sleep(200);
      await page.screenshot({ path: join(screenshotsDir, 'state-focus-drawer-light-1440w.png'), fullPage: false });
      captured.push('state-focus-drawer-light-1440w.png');

      await page.click(l2ExpandSel);
      await page.waitForSelector(`[data-drawer-subtask-loading="${chain1Ids[1]}"]`, { timeout: 10000 });
      await page.evaluate(sel => {
        const el = document.querySelector(sel);
        if (el) el.scrollIntoView({ block: 'center' });
      }, `[data-drawer-subtask-loading="${chain1Ids[1]}"]`);
      await sleep(150);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-loading-light-1440w.png'), fullPage: false });
      captured.push('state-drawer-loading-light-1440w.png');

      mode = 'error';
      if (releaseLoading) releaseLoading();
      await page.waitForSelector(`[data-drawer-subtask-error="${chain1Ids[1]}"]`, { timeout: 10000 });
      await page.evaluate(sel => {
        const el = document.querySelector(sel);
        if (el) el.scrollIntoView({ block: 'center' });
      }, `[data-drawer-subtask-error="${chain1Ids[1]}"]`);
      await sleep(150);
      await page.screenshot({ path: join(screenshotsDir, 'state-drawer-error-light-1440w.png'), fullPage: false });
      captured.push('state-drawer-error-light-1440w.png');

      // Restore dark theme
      await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    } finally {
      await page.close();
    }
  }

  // C) Depth still loading (fail-closed state on Level 8, where add-subtask normally appears once loaded) in dark and light themes
  for (const theme of ['dark', 'light']) {
    const page = await context.newPage();
    try {
      // Use taller viewport so breadcrumb "Loading..." AND the Sub Tasks section are both visible in one frame
      await page.setViewport({ width: 1440, height: 1400, deviceScaleFactor: 1 });
      await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.evaluate(t => localStorage.setItem('theme', t), theme);
      await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
      await dismissCookieBanner(page);
      await expandNineLevelChain(page, chain1Ids);

      const level7Id = chain1Ids[6];
      const level8Id = chain1Ids[7];
      let releaseAncestor = null;
      await page.setRequestInterception(true);
      page.on('request', req => {
        if (req.url().includes(`/api/v1/tasks/info?task_id=${level7Id}`)) {
          releaseAncestor = () => req.continue();
          return;
        }
        req.continue();
      });

      await openTaskDrawerForRow(page, level8Id);
      await page.waitForFunction(
        () => {
          const bc = document.querySelector('.task-hierarchy-breadcrumb');
          const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
          return Boolean(bc && /Loading/i.test(bc.textContent || '') && sec);
        },
        { timeout: 10000 }
      );
      const failClosedVerified = await page.evaluate(() => {
        const body = document.querySelector('.ant-drawer-body');
        if (body) body.scrollTop = 0;
        const addBtn = document.querySelector('.ant-drawer-content button[aria-label*="Add new sub task" i]');
        return !addBtn;
      });
      if (!failClosedVerified) {
        throw new Error(`Expected add-subtask button to be hidden while Level 8 hierarchy depth is still loading (${theme})`);
      }
      await sleep(150);
      const shotName =
        theme === 'dark'
          ? 'state-drawer-depth-loading-1440w.png'
          : 'state-drawer-depth-loading-light-1440w.png';
      await page.screenshot({
        path: join(screenshotsDir, shotName),
        fullPage: false,
      });
      captured.push(shotName);
      if (releaseAncestor) releaseAncestor();
    } finally {
      await page.close();
    }
  }

  return captured;
}

async function verifyUiAndCapture(context, baseUrl, projectId, chain1Ids, archivedChainIds, emptyLeafTaskId) {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  mkdirSync(HTML_DIR, { recursive: true });

  const projectUrl = `${baseUrl}/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list`;
  const overflowFailures = [];
  const uiSummary = {
    level9RowCheck: null,
    drawerTreeCheck: null,
    drawerLevel9Check: null,
    createSubtaskL8ToL9: null,
    levelEdits: [],
    archivedUiChain: null,
    stateScreenshots: [],
    overflowFailures,
    captures: {},
  };

  // 1) Light theme: expand 9 levels & capture 8 widths
  {
    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'light'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);

    uiSummary.level9RowCheck = await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(HTML_DIR, 'task-list-light.html'));
    uiSummary.captures.taskListLight = await captureWidths(
      page,
      'task-list-light',
      SCREENSHOTS_DIR,
      overflowFailures,
      (p, w) => scrollTaskListForWidth(p, w, chain1Ids[8])
    );

    // 2) Open Level 1 task in Drawer, expand 9-level tree inside SubTaskTable, capture 8 widths
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    await openTaskDrawerForRow(page, chain1Ids[0]);

    await expandDrawerNineLevelTree(page, chain1Ids);

    const level9Id = chain1Ids[8];
    const drawerTreeCheck = await page.evaluate(id => {
      const row = document.querySelector(`[data-drawer-subtask-id="${id}"]`);
      const expandBtn = document.querySelector(`[data-drawer-subtask-expand="${id}"]`);
      const list = document.querySelector('.subtask-list');
      if (list) list.scrollIntoView({ block: 'start' });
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
    // Capture start of Sub Tasks section (Sub Tasks heading + top tree rows L2..L9) across all 8 widths
    uiSummary.captures.taskDrawerTree9LevelsTop = await captureWidths(
      page,
      'task-drawer-tree-9-levels-top',
      SCREENSHOTS_DIR,
      overflowFailures,
      async (p, w) => {
        const drawerScrollCheck = await p.evaluate(width => {
          const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
          const panel = sec?.closest('.ant-collapse-item') || sec;
          if (panel) panel.scrollIntoView({ block: 'start' });
          const list = document.querySelector('.subtask-list');
          const wrapper = document.querySelector('.subtask-list-wrapper');
          const assignees = document.querySelector('[data-drawer-subtask-assignees="true"]');
          if (!list) return { width, missingList: true };
          const listRect = list.getBoundingClientRect();
          const assigneesRect = assignees ? assignees.getBoundingClientRect() : null;
          return {
            width,
            scrollWidth: list.scrollWidth,
            clientWidth: list.clientWidth,
            hasRightOverflowClass: Boolean(wrapper && wrapper.classList.contains('has-right-overflow')),
            assigneesVisible: Boolean(
              assigneesRect && assigneesRect.width > 0 && assigneesRect.right <= listRect.right + 1
            ),
          };
        }, w);
        if (w > 480) {
          if (drawerScrollCheck.missingList) {
            throw new Error(`Drawer .subtask-list missing at ${w}w`);
          }
          if (drawerScrollCheck.scrollWidth > drawerScrollCheck.clientWidth + 1) {
            throw new Error(
              `Drawer .subtask-list unexpectedly overflows horizontally at ${w}w: ${JSON.stringify(drawerScrollCheck)}`
            );
          }
          if (drawerScrollCheck.hasRightOverflowClass) {
            throw new Error(`Drawer right-overflow fade unexpectedly active at ${w}w`);
          }
          if (!drawerScrollCheck.assigneesVisible) {
            throw new Error(
              `Drawer assignees column is not fully visible at ${w}w: ${JSON.stringify(drawerScrollCheck)}`
            );
          }
        }
      }
    );
    // Capture end of expanded tree (L9-1/2/3, siblings L8-2..L2-3, and '+ Add new sub task' button) across all 8 widths
    uiSummary.captures.taskDrawerTree9Levels = await captureWidths(
      page,
      'task-drawer-tree-9-levels',
      SCREENSHOTS_DIR,
      overflowFailures,
      async p => {
        await p.evaluate(() => {
          const addBtn = document.querySelector('.ant-drawer-content button[aria-label*="Add new sub task" i]');
          if (addBtn) addBtn.scrollIntoView({ block: 'end' });
        });
      }
    );

    // 3) Click Level 9 inside drawer tree to open Level 9 task and verify no add-subtask button
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    await openLevel9FromDrawerTree(page, level9Id);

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
    // Capture top of Level 9 drawer (breadcrumbs check on 375, 768, 1024, 1280, 1440, 1920)
    for (const w of [375, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewport({ width: w, height: 900, deviceScaleFactor: 1 });
      await sleep(200);
      await page.evaluate(() => {
        const body = document.querySelector('.ant-drawer-body');
        if (body) body.scrollTop = 0;
      });
      await sleep(150);
      await page.screenshot({ path: join(SCREENSHOTS_DIR, `task-drawer-l9-top-${w}w.png`), fullPage: false });
    }
    // Capture Level 9 drawer scrolled to the subtasks section (proving no add-subtask button) across all 8 widths
    uiSummary.captures.taskDrawerLevel9 = await captureWidths(
      page,
      'task-drawer-l9',
      SCREENSHOTS_DIR,
      overflowFailures,
      async p => {
        await p.evaluate(() => {
          const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
          if (sec) sec.scrollIntoView({ block: 'center' });
        });
      }
    );
    await page.close();
  }

  // 4) Dark theme: expand 9 levels & capture 8 widths
  {
    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    await page.goto(projectUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await dismissCookieBanner(page);

    await expandNineLevelChain(page, chain1Ids);
    await sleep(400);
    await saveRenderedHtml(page, join(HTML_DIR, 'task-list-dark.html'));
    uiSummary.captures.taskListDark = await captureWidths(
      page,
      'task-list-dark',
      SCREENSHOTS_DIR,
      overflowFailures,
      (p, w) => scrollTaskListForWidth(p, w, chain1Ids[8])
    );

    // Capture dark-theme drawer 9-level tree on mobile (320/375/414) + desktop (1440)
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(200);
    await openTaskDrawerForRow(page, chain1Ids[0]);
    await expandDrawerNineLevelTree(page, chain1Ids);
    // Capture dark-theme drawer 9-level tree top on desktop (1440) + end of tree on mobile (320/375/414) and desktop (1440)
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(250);
    await page.evaluate(() => {
      const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
      const panel = sec?.closest('.ant-collapse-item') || sec;
      if (panel) panel.scrollIntoView({ block: 'start' });
    });
    await sleep(150);
    await page.screenshot({
      path: join(SCREENSHOTS_DIR, 'task-drawer-tree-9-levels-top-dark-1440w.png'),
      fullPage: false,
    });

    for (const w of [320, 375, 414, 1440]) {
      await page.setViewport({ width: w, height: 900, deviceScaleFactor: 1 });
      await sleep(250);
      await page.evaluate(() => {
        const addBtn = document.querySelector('.ant-drawer-content button[aria-label*="Add new sub task" i]');
        if (addBtn) {
          addBtn.scrollIntoView({ block: 'end' });
        } else {
          const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
          if (sec) sec.scrollIntoView({ block: 'end' });
        }
      });
      await sleep(150);
      await page.screenshot({
        path: join(SCREENSHOTS_DIR, `task-drawer-tree-9-levels-dark-${w}w.png`),
        fullPage: false,
      });
    }
    await closeTaskDrawer(page);

    // Also capture Level 9 drawer in dark theme (breadcrumbs on 375, 768, 1024, 1280, 1440, 1920 + max-depth hint)
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(200);
    await openTaskDrawerForRow(page, chain1Ids[8]);
    await page.waitForSelector('[data-drawer-max-depth-hint="true"]', { timeout: 20000 });
    for (const w of [375, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewport({ width: w, height: 900, deviceScaleFactor: 1 });
      await sleep(250);
      await page.evaluate(() => {
        const body = document.querySelector('.ant-drawer-body');
        if (body) body.scrollTop = 0;
      });
      await sleep(150);
      await page.screenshot({
        path: join(SCREENSHOTS_DIR, `task-drawer-l9-top-dark-${w}w.png`),
        fullPage: false,
      });
    }
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await sleep(200);
    await page.evaluate(() => {
      const sec = document.querySelector('[data-drawer-subtasks-section="true"]');
      if (sec) sec.scrollIntoView({ block: 'center' });
    });
    await sleep(200);
    await page.screenshot({
      path: join(SCREENSHOTS_DIR, 'task-drawer-l9-dark-1440w.png'),
      fullPage: false,
    });
    await page.close();
  }

  // 5) Capture Hallmark UI state screenshots (empty, loading, error, depth-loading, focus)
  console.log('Capturing Hallmark tree states (empty, loading, error, depth-loading, focus)...');
  uiSummary.stateScreenshots = await captureHallmarkStates(
    context,
    projectUrl,
    chain1Ids,
    emptyLeafTaskId,
    SCREENSHOTS_DIR
  );

  // 6) Verify creating L9 subtask from L8 via both Task List table and Task Drawer
  console.log('Verifying L8 -> L9 subtask creation via UI (table and drawer)...');
  uiSummary.createSubtaskL8ToL9 = await verifyCreateSubtaskL8ToL9(
    context,
    projectUrl,
    projectId,
    chain1Ids
  );
  console.log(`Verified L8 -> L9 creation: ${JSON.stringify(uiSummary.createSubtaskL8ToL9)}`);

  // 7) Verify editing name and status on every level L1-L9 in the drawer (after clean screenshots)
  console.log('Verifying drawer open + name/status edit persistence across levels L1-L9...');
  uiSummary.levelEdits = await verifyEditAllNineLevels(context, projectUrl, projectId, chain1Ids);
  console.log(`Verified ${uiSummary.levelEdits.length}/9 levels edited and persisted.`);

  // 8) Verify archived 9-level chain in UI archived mode
  console.log('Verifying 9-level archived chain in UI archived mode...');
  uiSummary.archivedUiChain = await verifyArchivedUiNineLevels(context, projectUrl, archivedChainIds);
  console.log(`Verified archived UI chain: ${uiSummary.archivedUiChain.visibleLevels}/9 levels visible.`);

  return uiSummary;
}

async function main() {
  const perfData = JSON.parse(readFileSync(PERF_JSON, 'utf8'));
  const { projectId, chain1Ids, archivedChainIds, emptyLeafTaskId } = perfData;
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
    const branchContext = await browser.createBrowserContext();
    const branchAuthPage = await branchContext.newPage();
    await login(branchAuthPage, BASE_URL);
    await branchAuthPage.close();

    let branchBrowserPerf;
    if (MAIN_BASE_URL && MAIN_PERF_JSON && MAIN_OUT_PATH) {
      const mainPerfData = JSON.parse(readFileSync(MAIN_PERF_JSON, 'utf8'));
      const mainContext = await browser.createBrowserContext();
      const mainAuthPage = await mainContext.newPage();
      await login(mainAuthPage, MAIN_BASE_URL);
      await mainAuthPage.close();

      console.log(`Measuring interleaved browser ${MEASURE_NAME} (${RUNS} paired runs)...`);
      const { mainPerf, branchPerf } = await measureInterleaved(
        mainContext,
        MAIN_BASE_URL,
        mainPerfData.projectId,
        branchContext,
        BASE_URL,
        projectId,
        RUNS
      );
      if (MAIN_HTML_DIR) {
        console.log(`Capturing baseline HTML snapshots on main into ${MAIN_HTML_DIR}...`);
        await captureMainHtmlSnapshots(
          mainContext,
          MAIN_BASE_URL,
          mainPerfData.projectId,
          mainPerfData.chain1Ids,
          MAIN_HTML_DIR
        );
      }
      await mainContext.close();

      console.log(
        `Interleaved ${MEASURE_NAME}: main p50=${mainPerf.p50Ms}ms (p95=${mainPerf.p95Ms}ms) vs branch p50=${branchPerf.p50Ms}ms (p95=${branchPerf.p95Ms}ms)`
      );
      writeFileSync(
        MAIN_OUT_PATH,
        `${JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            projectId: mainPerfData.projectId,
            browserPerf: mainPerf,
            uiVerification: null,
          },
          null,
          2
        )}\n`,
        'utf8'
      );
      branchBrowserPerf = branchPerf;
    } else {
      console.log(`Measuring browser ${MEASURE_NAME} (${RUNS} runs)...`);
      branchBrowserPerf = await measureProjectViewToRows(branchContext, BASE_URL, projectId, RUNS);
      console.log(`Browser ${MEASURE_NAME}: p50=${branchBrowserPerf.p50Ms}ms, p95=${branchBrowserPerf.p95Ms}ms`);
    }

    let uiVerification = null;
    if (VERIFY_UI) {
      console.log('Running 9-level UI verification & 8-width Hallmark screenshot capture...');
      uiVerification = await verifyUiAndCapture(
        branchContext,
        BASE_URL,
        projectId,
        chain1Ids,
        archivedChainIds,
        emptyLeafTaskId
      );
      console.log('UI verification and 8-width capture complete.');
    }

    const output = {
      timestamp: new Date().toISOString(),
      projectId,
      browserPerf: branchBrowserPerf,
      uiVerification,
    };
    writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(`Wrote browser verification output to ${OUT_PATH}`);

    if (uiVerification?.overflowFailures?.length > 0) {
      throw new Error(
        `Horizontal overflow detected on ${uiVerification.overflowFailures.length} width(s): ${JSON.stringify(uiVerification.overflowFailures)}`
      );
    }

    await branchContext.close();
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
