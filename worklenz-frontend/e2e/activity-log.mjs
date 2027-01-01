// Real-browser checks for the compact Task Drawer Activity Log (TAS-119 spec, TAS-121), Light and Dark.
//   1. Geometry: single-line rows are 30px (the long-value row grows to at most 3 lines), rows are flush, the
//      avatar is 18px, nothing scrolls horizontally, the connector is a continuous 1px line.
//   2. Content: every attribute type is present, the trailing period is gone, dots follow the theme, the time is a
//      <time> element, the 90-day footer shows on the free plan only.
//   3. Accessibility: ol/li semantics, time contrast >= 4.5:1, truncated values reachable by keyboard with a
//      tooltip, reduced motion disables the transition, no hex/rgb literals in the component or the CSS.
//   4. `--shots <dir>` also writes one PNG per theme and width. `--before --shots <dir>` only captures screenshots of
//      the pre-change Timeline markup (run it against the old component) and skips every check.
//
// Usage (needs a Vite dev server and a Chromium binary; keep it serial: one browser, one page at a time):
//   npx vite --port 5199 --host 127.0.0.1 &
//   CHROMIUM_PATH=/usr/bin/chromium node e2e/activity-log.mjs [--report] [--shots /tmp/shots]
// Exit code 1 when any check fails.
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE_URL = process.env.HARNESS_URL ?? 'http://127.0.0.1:5199/e2e/activity-log-harness.html';
const THEMES = ['light', 'dark'];
const WIDTHS = [520, 720];
const ROW_HEIGHT = 30;
const TOLERANCE = 0.75;
const failures = [];
const report = process.argv.includes('--report');
const beforeOnly = process.argv.includes('--before');
const shotsIndex = process.argv.indexOf('--shots');
const shotsDir = shotsIndex > -1 ? process.argv[shotsIndex + 1] : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const check = (condition, message) => {
  if (!condition) failures.push(message);
  return condition;
};
const log = (...parts) => report && console.log(...parts);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
for (const file of beforeOnly ? [] : [
  'src/styles/activity-log.css',
  'src/components/task-drawer/shared/activity-log/task-drawer-activity-log.tsx',
  'src/components/task-drawer/shared/activity-log/activity-log-parts.tsx',
]) {
  const source = stripComments(readFileSync(path.join(root, file), 'utf8'));
  check(!/#[0-9a-fA-F]{3,8}\b/.test(source), `${file}: hex color literal`);
  check(!/\brgba?\(/.test(source), `${file}: rgb() literal`);
  check(!/transition:\s*all/.test(source), `${file}: transition: all`);
}

const open = async (browser, { theme, width, query = '' }) => {
  const page = await browser.newPage({ viewport: { width: width + 40, height: 1100 } });
  await page.goto(`${BASE_URL}?theme=${theme}&width=${width}${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector(beforeOnly ? '.ant-timeline-item' : 'ol.wl-activity li.wl-activity-row', { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  return page;
};

const measure = page =>
  page.evaluate(() => {
    const list = document.querySelector('ol.wl-activity');
    const rows = [...list.querySelectorAll(':scope > li')];
    const parse = color => {
      const m = color.match(/rgba?\(([^)]+)\)/);
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const lum = ({ r, g, b }) => {
      const f = v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bg = parse(getComputedStyle(document.getElementById('harness-drawer')).backgroundColor);
    const contrast = color => {
      const c = parse(color);
      const blended = { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) };
      const [hi, lo] = [lum(blended), lum(bg)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    };
    const rects = rows.map(row => row.getBoundingClientRect());
    const timeEl = list.querySelector('time');
    return {
      role: list.getAttribute('role'),
      label: list.getAttribute('aria-label'),
      rows: rows.map((row, index) => {
        const text = row.querySelector('.wl-activity-text');
        const avatar = row.querySelector('.wl-activity-rail .ant-avatar');
        return {
          height: rects[index].height,
          top: rects[index].top,
          bottom: rects[index].bottom,
          text: text.innerText.replace(/\s+/g, ' ').trim(),
          overflowX: text.scrollWidth > text.clientWidth + 1,
          lineCount: Math.round(text.getBoundingClientRect().height / 18),
          avatar: avatar ? avatar.getBoundingClientRect().width : 0,
          beforeContent: getComputedStyle(row, '::before').content,
          afterContent: getComputedStyle(row, '::after').content,
          afterWidth: getComputedStyle(row, '::after').width,
          afterBg: getComputedStyle(row, '::after').backgroundColor,
          afterLeft: getComputedStyle(row, '::after').left,
          transition: getComputedStyle(row).transitionDuration,
        };
      }),
      timeContrast: timeEl ? contrast(getComputedStyle(timeEl).color) : 0,
      textContrast: contrast(getComputedStyle(list.querySelector('.wl-activity-action')).color),
      timeTag: timeEl ? { dateTime: timeEl.getAttribute('datetime'), aria: timeEl.getAttribute('aria-label') } : null,
      dots: [...list.querySelectorAll('.wl-activity-dot')].map(dot => getComputedStyle(dot).backgroundColor),
      statusDots: [...rows[0].querySelectorAll('.wl-activity-dot')].map(dot => getComputedStyle(dot).backgroundColor),
      footer: document.querySelector('.wl-activity-locked')?.getBoundingClientRect().height ?? null,
      tags: document.querySelectorAll('.ant-tag, .ant-timeline').length,
      pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
});
try {
  if (beforeOnly) {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const page = await open(browser, { theme, width });
        await page.locator('#harness-drawer').screenshot({ path: path.join(shotsDir, `activity-log-before-${theme}-${width}.png`) });
        await page.close();
      }
    }
    await browser.close();
    console.log('before screenshots written');
    process.exit(0);
  }
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const tag = `${theme} ${width}px`;
      const page = await open(browser, { theme, width });
      const m = await measure(page);
      log(`\n== ${tag}: ${m.rows.length} rows`);
      check(m.role === 'list' && m.label === 'Activity Log', `${tag}: <ol role=list aria-label="Activity Log">`);
      check(m.rows.length === 17, `${tag}: expected 16 entries + created row, got ${m.rows.length}`);
      check(m.tags === 0, `${tag}: no AntD Tag / Timeline left`);
      check(!m.pageScroll, `${tag}: page scrolls horizontally`);

      m.rows.forEach((row, index) => {
        const long = row.text.includes('Customer onboarding');
        if (long) {
          check(row.height <= 18 * 3 + 12 + TOLERANCE, `${tag}: long row too tall (${row.height})`);
          check(row.lineCount <= 3, `${tag}: long row has ${row.lineCount} lines`);
        } else if (width >= 720) {
          check(Math.abs(row.height - ROW_HEIGHT) <= TOLERANCE, `${tag}: row ${index} (${row.text}) is ${row.height}px, expected ${ROW_HEIGHT}`);
        }
        if (width < 720) {
          // Narrow stress width: a row is one line, or wraps to two lines (48px) and never more.
          check(Math.abs(row.height - ROW_HEIGHT) <= TOLERANCE || Math.abs(row.height - 48) <= TOLERANCE, `${tag}: row ${index} is ${row.height}px, expected 30 or 48`);
        }
        check(!row.overflowX, `${tag}: row ${index} scrolls horizontally`);
        check(row.avatar === 18, `${tag}: row ${index} avatar is ${row.avatar}px`);
        check(!/(status|priority|phase|assignee|label|name|weight|progress|project|due date|time log)\.(\s|$)/.test(row.text),
          `${tag}: row ${index} still has the trailing period: ${row.text}`);
        if (index < m.rows.length - 1) {
          check(Math.abs(m.rows[index + 1].top - row.bottom) < 0.5, `${tag}: rows ${index}/${index + 1} are not flush`);
          check(row.afterContent !== 'none' && row.afterWidth === '1px' && row.afterBg !== 'rgba(0, 0, 0, 0)', `${tag}: row ${index} has no connector below the avatar`);
        } else {
          check(row.afterContent === 'none', `${tag}: the last row must not draw a connector below`);
        }
        log(`${String(index).padStart(2)} ${String(row.height).padStart(5)}px  ${row.text}`);
      });
      check(m.rows[0].beforeContent === 'none', `${tag}: first row must not draw a connector above`);
      check(m.rows[1].beforeContent !== 'none', `${tag}: row 1 has no connector above its avatar`);

      const all = m.rows.map(r => r.text).join('\n');
      for (const needle of ['updated the status', 'To Do', 'In Progress', 'updated the priority', 'Medium', 'High', 'added assignee',
        'removed assignee', 'Alan Turing', 'added label', 'removed label', 'Frontend', 'Bug', 'updated the phase', 'Planning', 'Build',
        '40%', '60%', 'Weight: 100', 'Weight: 50', 'updated the due date', 'Dec 28', 'updated the name', 'Compact activity log',
        'updated the project', 'moved the time log', 'From Website redesign', 'To another project', 'GitHub PR #118', 'created the task', ' · ']) {
        check(all.includes(needle), `${tag}: missing "${needle}"`);
      }
      check(all.includes('Added details'), `${tag}: the 120-day-old entry must be visible with Business access`);
      check(m.footer === null, `${tag}: 90-day footer must be hidden with Business access`);
      check(m.timeContrast >= 4.5, `${tag}: time contrast ${m.timeContrast.toFixed(2)} < 4.5`);
      check(m.textContrast >= 4.5, `${tag}: action text contrast ${m.textContrast.toFixed(2)} < 4.5`);
      check(m.timeTag?.dateTime && !Number.isNaN(Date.parse(m.timeTag.dateTime)) && m.timeTag.aria, `${tag}: <time datetime aria-label>`);
      const expectedDots = theme === 'dark' ? ['rgb(75, 75, 75)', 'rgb(67, 130, 247)'] : ['rgb(216, 215, 216)', 'rgb(112, 166, 243)'];
      check(JSON.stringify(m.statusDots) === JSON.stringify(expectedDots), `${tag}: status dots ${m.statusDots} should follow the ${theme} theme`);
      log(`time contrast ${m.timeContrast.toFixed(2)}, action contrast ${m.textContrast.toFixed(2)}`);

      // Keyboard: Tab reaches the truncated project value and shows its full text in a tooltip.
      await page.evaluate(() => document.body.focus());
      let reached = false;
      for (let i = 0; i < 12 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        reached = await page.evaluate(() => document.activeElement?.classList.contains('wl-activity-value') && document.activeElement.textContent.endsWith('...'));
      }
      check(reached, `${tag}: truncated project value is not reachable by keyboard`);
      if (reached) {
        await page.waitForSelector('.ant-tooltip:not(.ant-tooltip-hidden)', { timeout: 3000 }).catch(() => {});
        const tip = await page.evaluate(() => document.querySelector('.ant-tooltip:not(.ant-tooltip-hidden) .ant-tooltip-inner')?.textContent);
        check(tip === 'Customer onboarding revamp for the enterprise segment', `${tag}: keyboard tooltip text is "${tip}"`);
        const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
        check(ring === 'solid', `${tag}: focused value has no focus ring`);
      }

      if (shotsDir) {
        await page.mouse.move(0, 0);
        await page.keyboard.press('Escape');
        await page.evaluate(() => document.activeElement?.blur());
        await page.waitForTimeout(200);
        await page.locator('#harness-drawer').screenshot({ path: path.join(shotsDir, `activity-log-after-${theme}-${width}.png`) });
      }
      await page.close();
    }
  }

  // Free plan: the 90-day gate shows the compact footer and hides the old entry.
  {
    const page = await open(browser, { theme: 'light', width: 520, query: '&plan=free' });
    const m = await measure(page);
    check(m.rows.length === 16, `free plan: expected 15 entries + created row, got ${m.rows.length}`);
    check(m.footer !== null && m.footer <= 28.75, `free plan: locked footer should be one 28px row, got ${m.footer}`);
    check(await page.getByRole('button', { name: 'View activity history' }).isVisible(), 'free plan: "View activity history" button');
    if (shotsDir) await page.locator('#harness-drawer').screenshot({ path: path.join(shotsDir, 'activity-log-after-free-plan-light-520.png') });
    await page.close();
  }

  // Reduced motion: no hover transition.
  {
    const page = await browser.newPage({ viewport: { width: 560, height: 900 }, reducedMotion: 'reduce' });
    await page.goto(`${BASE_URL}?theme=light&width=520`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForSelector('li.wl-activity-row');
    const duration = await page.evaluate(() => getComputedStyle(document.querySelector('li.wl-activity-row')).transitionDuration);
    check(duration === '0s', `reduced motion: transition-duration is ${duration}`);
    await page.close();
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('activity-log e2e: all checks passed (light + dark, 520px + 720px, free plan, reduced motion)');
