// Real-browser layout checks for the task drawer Details block (TAS-25).
//   1. Compaction: the "all set" task (9 chips) is swept from 1280px down to 320px; the chip bar
//      must stay on one line, chips must not overlap, and `data-compact` must grow as it narrows.
//   2. Right axis: in the expanded form every value ends on the row's right edge (within 0.5px).
//   3. Estimation digits: 2-digit hours / minutes fit inside their inputs.
//   4. Keyboard: Tab reaches every compacted chip, Esc closes dropdowns and focus never falls to <body>.
//
// Usage (needs a Vite dev server and a Chromium binary):
//   npx vite --port 5199 --host 127.0.0.1 &
//   CHROMIUM_PATH=/usr/bin/chromium node e2e/details-layout.mjs [--report]
//   5. Due Date / Due Time chip (TAS-37): the chip is sized from the measured text, so the picker input
//      never scrolls (scrollWidth <= clientWidth, real DOM text width <= content width) in en, de, fr, pl
//      and zh-cn, for every month of the `MMM D, YYYY` form, in the default and two other fonts; the
//      leading / trailing inset stays 7 / 9px (within 1px). The expanded picker is checked too.
//   5b. The collapsed Due Date / Due Time popups stay inside the viewport (720 to 320px) and the chips keep
//      their fill and border in the dark theme.
//   6. Re-fit (TAS-37): a text change that gets shorter at an icon-only level (labels, locale switch)
//      brings the bar back to the level a fresh measurement gives, with no resize.
// Exit code 1 when any check fails. `--report` prints the measured numbers as a table.
import { chromium } from 'playwright-core';

const BASE_URL = process.env.HARNESS_URL ?? 'http://127.0.0.1:5199/e2e/details-harness.html';
const AXIS_TOLERANCE_PX = 0.5;
const COMPACTION_WIDTHS = [1280, 1024, 720, 540, 480, 420, 400, 380, 360, 340, 320, 240];
const STABILITY_WIDTHS = Array.from({ length: 91 }, (_, index) => 480 - index * 2);
const STABILITY_SAMPLES = 6;
const STABILITY_INTERVAL_MS = 150;
const AXIS_WIDTHS = [1280, 720, 360, 320];
const LOCALES = ['en', 'de', 'fr', 'pl', 'zh_cn'];
// One date in every month, in both chip forms: `MMM D, YYYY` (2025, other year) and `MMM D` (the current
// year, the form of the tester's May / Jan / Jul / Dec repros).
const YEAR = new Date().getFullYear();
const PROBE_DATES = [
  ...Array.from({ length: 12 }, (_, month) => `2025-${String(month + 1).padStart(2, '0')}-${month % 2 ? 28 : 29}`),
  ...Array.from({ length: 12 }, (_, month) => `${YEAR}-${String(month + 1).padStart(2, '0')}-${month % 3 ? 11 : 23}`),
  `${YEAR}-05-28`,
];
const FONT_VARIANTS = { default: null, serif: 'Georgia, "DejaVu Serif", serif', monospace: '"DejaVu Sans Mono", monospace' };
const INSET_LEADING_PX = 7;
const INSET_TRAILING_PX = 9;
const INSET_TOLERANCE_PX = 1;
const failures = [];
const report = process.argv.includes('--report');

const check = (condition, message) => {
  if (!condition) failures.push(message);
  return condition;
};

const open = async (browser, width, { scenario = 'all', expanded = false, query = '' } = {}) => {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(`${BASE_URL}?scenario=${scenario}${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('.wl-details-toggle');
  await page.waitForSelector('.wl-details-field[data-details-set="true"]');
  await page.evaluate(() => document.fonts.ready);
  if (expanded) await page.click('.wl-details-toggle');
  await page.waitForTimeout(400);
  return page;
};

const measureBar = page =>
  page.evaluate(() => {
    const body = document.querySelector('.wl-details-body');
    const bar = body.querySelector('.wl-task-details--summary');
    const barBox = bar.getBoundingClientRect();
    const chips = [...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')]
      .filter(chip => chip.getClientRects().length > 0)
      .map(chip => {
        const rect = chip.getBoundingClientRect();
        return { field: chip.dataset.detailsField, left: rect.left, right: rect.right, top: rect.top, height: rect.height, width: rect.width };
      })
      .sort((a, b) => a.left - b.left);
    const more = body.querySelector('.wl-details-more')?.getBoundingClientRect();
    const items = more ? [...chips, { field: '+N', left: more.left, right: more.right, top: more.top, height: more.height, width: more.width }] : chips;
    let overlaps = 0;
    for (let index = 1; index < items.length; index += 1) {
      if (items[index].left < items[index - 1].right - 0.5) overlaps += 1;
    }
    // Content must not spill out of its chip either.
    const spilling = [...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')]
      .filter(chip => chip.getClientRects().length > 0)
      .filter(chip => {
        const box = chip.getBoundingClientRect();
        return [...chip.querySelectorAll('*')].some(node => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.right > box.right + 1.5;
        });
      })
      .map(chip => chip.dataset.detailsField);
    return {
      compact: Number(body.dataset.compact),
      overflow: body.dataset.overflow === 'true',
      hidden: body.querySelectorAll('[data-overflow-hidden]').length,
      visible: chips.length,
      moreLabel: body.querySelector('.wl-details-more')?.textContent ?? null,
      overlaps,
      spilling,
      oneLine: items.every(item => Math.abs(item.top - items[0].top) < 1),
      insideBar: items.every(item => item.left >= barBox.left - 1 && item.right <= barBox.right + 1),
      sizes: Object.fromEntries(chips.map(chip => [chip.field, Math.round(chip.width * 10) / 10])),
    };
  });

// The pickers re-render their input text one commit after the task changes: wait for it before measuring.
const pickerValues = page =>
  page.evaluate(() => [...document.querySelectorAll('.wl-details-field[data-details-field^="due"] input')].map(input => input.value).join('|'));
const settled = async (page, previous) => {
  await page.waitForFunction(
    before => [...document.querySelectorAll('.wl-details-field[data-details-field^="due"] input')].map(input => input.value).join('|') !== before,
    previous,
    { timeout: 5000 }
  );
  await page.waitForTimeout(100);
};

// Real text width of a picker chip's input (hidden span in the same font) and the insets around it.
const measurePicker = (page, field) =>
  page.evaluate(name => {
    const chip = document.querySelector(`.wl-details-field[data-details-field="${name}"] .ant-picker`);
    const input = chip.querySelector('input');
    const css = getComputedStyle(input);
    const probe = document.createElement('span');
    probe.textContent = input.value;
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    for (const property of ['font', 'letter-spacing', 'font-kerning']) probe.style.setProperty(property, css.getPropertyValue(property), 'important');
    input.parentElement.appendChild(probe);
    const textWidth = probe.getBoundingClientRect().width;
    probe.remove();
    const chipBox = chip.getBoundingClientRect();
    const inputBox = input.getBoundingClientRect();
    const content = input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const icon = chip.querySelector('.ant-picker-prefix').getBoundingClientRect();
    return {
      text: input.value,
      client: input.clientWidth,
      scroll: input.scrollWidth,
      slack: Math.round((content - textWidth) * 100) / 100,
      leading: Math.round((icon.left - chipBox.left) * 100) / 100,
      trailing: Math.round((chipBox.right - (inputBox.left + parseFloat(css.paddingLeft) + textWidth)) * 100) / 100,
    };
  }, field);

const measureAxis = page =>
  page.evaluate(() => {
    const body = document.querySelector('.wl-details-body');
    const form = body.querySelector('form');
    const style = getComputedStyle(form);
    const axis = form.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);

    // Right edge of the last visible "ink" (text, glyph, avatar, switch, control box) of a row.
    const inkRight = row => {
      let right = -Infinity;
      const label = row.querySelector('.ant-form-item-label');
      const visible = element => {
        for (let node = element; node && node !== row; node = node.parentElement) {
          const css = getComputedStyle(node);
          if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) === 0) return false;
        }
        return true;
      };
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || (label && label.contains(node))) continue;
        if (!visible(node.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect.width > 0) right = Math.max(right, rect.right);
      }
      row.querySelectorAll('svg, .ant-avatar, .ant-switch, .ant-tag, .ant-btn-dashed, input').forEach(element => {
        if ((label && label.contains(element)) || !visible(element)) return;
        if (element.closest('.ant-select-arrow, .ant-picker-suffix, .ant-picker-clear')) return;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0) return;
        if (element.tagName === 'INPUT') {
          // Text lives inside the input: its end-aligned text sits at the content edge.
          const css = getComputedStyle(element);
          if (css.textAlign === 'end' || css.textAlign === 'right') {
            right = Math.max(right, rect.right - parseFloat(css.paddingRight) - parseFloat(css.borderRightWidth));
          }
          return;
        }
        right = Math.max(right, rect.right);
      });
      return right;
    };

    // `.wl-details-field` wrappers may be `display: contents`; the form item is the real row.
    const rows = [...form.querySelectorAll('.wl-details-field')]
      .map(field => ({ field, row: field.querySelector('.ant-form-item') ?? field }))
      .filter(({ row }) => row.getClientRects().length > 0)
      .map(({ field, row }) => {
        return { field: field.dataset.detailsField ?? field.className, delta: Math.round((inkRight(row) - axis) * 100) / 100 };
      });
    return { axis, rows };
  });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
});

try {
  // 1. Compaction sweep.
  const sweep = [];
  for (const width of COMPACTION_WIDTHS) {
    const page = await open(browser, width);
    const result = await measureBar(page);
    sweep.push({ width, ...result });
    check(result.oneLine, `compaction @${width}px: chips are not on one line`);
    check(result.overlaps === 0, `compaction @${width}px: ${result.overlaps} chips overlap`);
    check(result.spilling.length === 0, `compaction @${width}px: content spills out of ${result.spilling.join(', ')}`);
    check(result.insideBar, `compaction @${width}px: a chip is outside the bar`);
    await page.close();
  }
  for (let index = 1; index < sweep.length; index += 1) {
    check(
      sweep[index].compact >= sweep[index - 1].compact,
      `compaction: level dropped from ${sweep[index - 1].compact} to ${sweep[index].compact} when narrowing ${sweep[index - 1].width}px -> ${sweep[index].width}px`
    );
  }
  check(sweep[0].compact === 0, `compaction @${sweep[0].width}px: expected level 0, got ${sweep[0].compact}`);
  const at360 = sweep.find(entry => entry.width === 360);
  const at320 = sweep.find(entry => entry.width === 320);
  check(at360.compact >= 2, `compaction @360px: expected level >= 2, got ${at360.compact}`);
  const at240 = sweep.find(entry => entry.width === 240);
  check(at240.compact === 4 && at240.overflow && at240.hidden > 0 && /^\+\d+$/.test(at240.moreLabel ?? ''),
    `compaction @240px: expected level 4 with a +N button, got level ${at240.compact}, +N ${at240.moreLabel}`);
  check(at320.compact >= 3, `compaction @320px: expected level >= 3, got ${at320.compact}`);

  // Stability (TAS-34): at every drawer width from 480px down to 300px in 2px steps the level must
  // settle and then stay put (the chip bar used to alternate between levels 3 and 4 about every
  // 200ms at ~414px), and the level (plus hidden chips) must never drop while the room of the bar narrows.
  {
    const page = await open(browser, STABILITY_WIDTHS[0]);
    const readLevel = () =>
      page.evaluate(() => {
        const body = document.querySelector('.wl-details-body');
        return {
          level: Number(body.dataset.compact) * 100 + body.querySelectorAll('[data-overflow-hidden]').length,
          // The drawer tightens its padding at <= 360px (media query), which gives the bar more room.
          room: body.querySelector('.wl-task-details--summary').clientWidth,
        };
      });
    let previous = null;
    const unstable = [];
    for (const width of STABILITY_WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(250);
      const samples = [];
      for (let sample = 0; sample < STABILITY_SAMPLES; sample += 1) {
        samples.push(await readLevel());
        await page.waitForTimeout(STABILITY_INTERVAL_MS);
      }
      const settled = new Set(samples.map(sample => sample.level));
      if (settled.size > 1) unstable.push(`${width}px: ${[...settled].join('/')}`);
      const { level, room } = samples[samples.length - 1];
      if (previous !== null && level < previous.level && room <= previous.room) {
        failures.push(`stability: level dropped from ${previous.level} to ${level} when the bar narrowed ${previous.room}px -> ${room}px (${previous.width}px -> ${width}px)`);
      }
      previous = { width, level, room };
    }
    check(unstable.length === 0, `stability: compaction level changes while idle at ${unstable.join(', ')}`);
    await page.close();
  }

  // Resizing an open page re-evaluates the level in both directions.
  {
    const page = await open(browser, 1280);
    const wide = (await measureBar(page)).compact;
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(300);
    const narrow = await measureBar(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);
    const back = (await measureBar(page)).compact;
    check(narrow.compact > wide, 'resize: narrowing the viewport did not raise the compaction level');
    check(back === wide, `resize: widening back gave level ${back}, expected ${wide}`);
    check(narrow.overlaps === 0 && narrow.oneLine, 'resize: chips overlap / wrap after a live resize to 360px');
    await page.close();
  }


  // 5. Due Date / Due Time chip width from a real measurement (TAS-37).
  const dueProbe = [];
  for (const locale of LOCALES) {
    for (const [fontName, fontFamily] of Object.entries(FONT_VARIANTS)) {
      // A fresh page per font: Chromium keeps a stale `scrollWidth` on an input whose font changed live.
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      if (fontFamily) {
        await page.addInitScript(css => {
          document.addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style');
            style.textContent = css;
            document.head.appendChild(style);
          });
        }, `.wl-details-body input { font-family: ${fontFamily} !important; }`);
      }
      await page.goto(`${BASE_URL}?scenario=few&lang=${locale}&end_date=2025-12-22`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForSelector('.wl-details-field[data-details-set="true"]');
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.__patchTask({ due_time: '17:30' }));
      await page.waitForTimeout(300);
      let worst = null;
      for (const [index, date] of PROBE_DATES.entries()) {
        // The time changes with the date so the Due Time chip re-measures as well.
        const previous = await pickerValues(page);
        await page.evaluate(([day, time]) => window.__patchTask({ end_date: day, due_time: time }), [date, `${10 + (index % 12)}:${index % 2 ? 48 : 20}`]);
        await settled(page, previous);
        const row = await measurePicker(page, 'dueDate');
        if (!worst || row.slack < worst.slack) worst = row;
        const label = `due date ${locale}/${fontName} "${row.text}"`;
        check(row.scroll <= row.client, `${label}: input scrolls (scrollWidth ${row.scroll} > clientWidth ${row.client})`);
        check(row.slack >= 0, `${label}: text is ${-row.slack}px wider than the input content box`);
        check(Math.abs(row.leading - INSET_LEADING_PX) <= INSET_TOLERANCE_PX, `${label}: leading inset ${row.leading}px, expected ${INSET_LEADING_PX}px +-${INSET_TOLERANCE_PX}`);
        check(Math.abs(row.trailing - INSET_TRAILING_PX) <= INSET_TOLERANCE_PX, `${label}: trailing inset ${row.trailing}px, expected ${INSET_TRAILING_PX}px +-${INSET_TOLERANCE_PX}`);
        check(row.trailing - row.leading <= 3, `${label}: trailing inset ${row.trailing}px is ${row.trailing - row.leading}px larger than the leading ${row.leading}px (limit 3px)`);
        const time = await measurePicker(page, 'dueTime');
        // Chromium keeps a stale `scrollWidth` on a read-only time input after its text got shorter
        // (35px for a 31.5px text in a 32px box), so the time chip is judged by the real text width.
        check(time.slack >= 0, `due time ${locale}/${fontName} "${time.text}": text is ${-time.slack}px wider than the input content box`);
      }
      dueProbe.push({ locale, font: fontName, ...worst });
      if (!fontFamily) {
        // Expanded picker: the stock antd width must hold the long form too.
        await page.click('.wl-details-toggle');
        await page.waitForTimeout(300);
        for (const date of PROBE_DATES.slice(0, 12)) {
          const previous = await pickerValues(page);
          await page.evaluate(day => window.__patchTask({ end_date: day }), date);
          await settled(page, previous);
          const expanded = await page.evaluate(() => {
            const input = document.querySelector('.wl-details-field[data-details-field="dueDate"] .ant-picker input');
            return input ? { text: input.value, client: input.clientWidth, scroll: input.scrollWidth } : null;
          });
          check(expanded !== null && expanded.scroll <= expanded.client, `expanded due date ${locale} "${expanded?.text}": input scrolls (${expanded?.scroll} > ${expanded?.client})`);
        }
      }
      await page.close();
    }
  }

  // 5b. The calendar / time popups of the collapsed chips stay inside the viewport (TAS-37), and the
  // chips keep their skin (fill + border) in the dark theme, where a global `.ant-picker` rule used to clear it.
  const popups = [];
  for (const theme of ['light', 'dark']) {
    for (const width of [720, 540, 420, 360, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.goto(`${BASE_URL}?scenario=all&end_date=${YEAR}-05-28&theme=${theme}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForSelector('.wl-details-field[data-details-set="true"]');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      const skin = await page.evaluate(() =>
        Object.fromEntries(
          ['dueDate', 'dueTime', 'priority'].map(field => {
            const chip = document.querySelector(`.wl-details-field[data-details-field="${field}"] .wl-prop`);
            const css = getComputedStyle(chip);
            return [field, { fill: css.backgroundColor, border: css.borderTopColor }];
          })
        )
      );
      for (const field of ['dueDate', 'dueTime']) {
        check(
          skin[field].fill === skin.priority.fill && skin[field].border === skin.priority.border,
          `chip skin ${theme} @${width}px: ${field} has fill ${skin[field].fill} / border ${skin[field].border}, expected the Priority chip's ${skin.priority.fill} / ${skin.priority.border}`
        );
        await page.click(`.wl-details-field[data-details-field="${field}"] .ant-picker`);
        await page.waitForSelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)');
        await page.waitForTimeout(400);
        const rect = await page.evaluate(() => {
          const box = document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)').getBoundingClientRect();
          return { left: Math.round(box.left), right: Math.round(box.right), vw: document.documentElement.clientWidth };
        });
        popups.push({ theme, width, field, ...rect });
        check(rect.left >= 0 && rect.right <= rect.vw, `popup ${theme} @${width}px: the ${field} popup spans x = ${rect.left}..${rect.right} of ${rect.vw}`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }
      await page.close();
    }
  }

  // 6. Re-fit after a shrink at an icon-only level (TAS-37): the level a live text change settles at
  // must equal the one a fresh measurement (a 1px resize wiggle) gives, and be lower than before.
  const levelOf = page =>
    page.evaluate(() => {
      const body = document.querySelector('.wl-details-body');
      return Number(body.dataset.compact) * 100 + body.querySelectorAll('[data-overflow-hidden]').length;
    });
  const refitCases = [
    {
      name: 'labels renamed shorter and due date changed to a short one',
      width: 420,
      query: '&end_date=2025-12-22',
      change: () => window.__patchTask({ labels: [{ id: 'l1', name: 'A', color_code: '#1677ff' }], end_date: '2026-12-24', priority_id: 'p-low' }),
    },
    {
      name: 'locale switch de -> zh_cn',
      width: 460,
      query: '&end_date=2025-09-30&lang=de',
      change: () => window.__setLang('zh_cn'),
    },
  ];
  const refit = [];
  for (const testCase of refitCases) {
    const page = await open(browser, testCase.width, { query: testCase.query });
    const before = await levelOf(page);
    await page.evaluate(testCase.change);
    await page.waitForTimeout(600);
    const after = await levelOf(page);
    await page.setViewportSize({ width: testCase.width + 1, height: 800 });
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: testCase.width, height: 800 });
    await page.waitForTimeout(500);
    const fresh = await levelOf(page);
    refit.push({ ...testCase, before, after, fresh });
    check(fresh < before, `re-fit (${testCase.name}): the case is vacuous, a fresh fit gives ${fresh}, the same as before (${before})`);
    check(after === fresh, `re-fit (${testCase.name}): level stays ${after} after the text got shorter, a fresh fit gives ${fresh}`);
    await page.close();
  }

  // 2 + 3. Expanded form: right axis and estimation digits.
  const axis = [];
  for (const width of AXIS_WIDTHS) {
    const page = await open(browser, width, { expanded: true });
    const result = await measureAxis(page);
    axis.push({ width, ...result });
    for (const row of result.rows) {
      check(
        Math.abs(row.delta) <= AXIS_TOLERANCE_PX,
        `right axis @${width}px: ${row.field} value ends ${row.delta}px from the axis (limit ${AXIS_TOLERANCE_PX}px)`
      );
    }
    const digits = await page.evaluate(() =>
      [...document.querySelectorAll('.wl-details-field[data-details-field="estimation"] input')].map(input => ({
        client: input.clientWidth,
        scroll: input.scrollWidth,
        value: input.value,
        free: input.getBoundingClientRect().width - parseFloat(getComputedStyle(input).paddingLeft) - parseFloat(getComputedStyle(input).paddingRight),
      }))
    );
    for (const input of digits) {
      check(input.free >= 18, `estimation @${width}px: input "${input.value}" has only ${input.free}px for its digits`);
      check(input.scroll <= input.client + 0.5, `estimation @${width}px: input "${input.value}" is clipped`);
    }
    // The labels "+" must be fully inside the viewport and the drawer.
    const plus = await page.evaluate(() => {
      const trigger = document.querySelector('.wl-details-field[data-details-field="labels"] .wl-prop-trigger, .wl-details-field[data-details-field="labels"] .wl-prop-icon-button');
      if (!trigger) return null;
      const icon = trigger.querySelector('svg')?.getBoundingClientRect();
      return icon ? { left: icon.left, right: icon.right, vw: document.documentElement.clientWidth } : null;
    });
    if (plus) check(plus.left >= 0 && plus.right <= plus.vw, `labels "+" @${width}px is clipped (${plus.left}..${plus.right} of ${plus.vw})`);
    await page.close();
  }

  // 4. Keyboard.
  const activeInfo = page =>
    page.evaluate(() => {
      const element = document.activeElement;
      const css = element ? getComputedStyle(element) : null;
      const picker = element?.closest('.ant-picker');
      return {
        tag: element?.tagName ?? null,
        field: element?.closest('[data-details-field]')?.getAttribute('data-details-field') ?? null,
        isToggle: !!element?.classList.contains('wl-details-toggle'),
        isBody: element === document.body,
        outlineStyle: css?.outlineStyle,
        outlineWidth: css?.outlineWidth,
        pickerOutlineWidth: picker ? getComputedStyle(picker).outlineWidth : null,
        pickerOutlineStyle: picker ? getComputedStyle(picker).outlineStyle : null,
        ringColor: css?.outlineColor,
        token: getComputedStyle(document.documentElement).getPropertyValue('--wl-focus-ring').trim(),
      };
    });

  for (const width of [720, 540, 360, 320]) {
    const page = await open(browser, width);
    const level = (await measureBar(page)).compact;
    await page.focus('.wl-details-toggle');
    const reached = [];
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press('Tab');
      const info = await activeInfo(page);
      if (info.isBody) break;
      if (info.field) reached.push({ ...info });
    }
    const fields = [...new Set(reached.map(entry => entry.field))];
    const expected = ['priority', 'assignees', 'labels', 'phase', 'dueDate', 'dueTime', 'estimation', 'billable', 'recurring'];
    for (const field of expected) {
      check(fields.includes(field), `keyboard @${width}px (level ${level}): Tab never reaches the ${field} chip`);
    }
    // Focus rings are the 2px solid token ring (never the browser default `auto 1px`).
    for (const entry of reached) {
      const ringWidth = entry.pickerOutlineWidth ?? entry.outlineWidth;
      const ringStyle = entry.pickerOutlineStyle ?? entry.outlineStyle;
      if (entry.field === 'estimation' || entry.field === 'dueTime' || entry.field === 'dueDate') {
        check(ringStyle === 'solid' && ringWidth === '2px', `focus ring @${width}px on ${entry.field}: ${ringStyle} ${ringWidth}, expected solid 2px`);
      }
    }
    await page.close();
  }

  // Esc closes the assignees popup and returns focus to its chip.
  {
    const page = await open(browser, 720);
    await page.click('.wl-details-field[data-details-field="assignees"] button.wl-prop');
    await page.waitForSelector('.ant-dropdown input', { state: 'visible' });
    check(await page.evaluate(() => document.activeElement?.closest('.ant-dropdown') !== null), 'assignees: search input is not focused after opening');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const info = await activeInfo(page);
    check(await page.evaluate(() => !document.querySelector('.ant-dropdown:not(.ant-dropdown-hidden)')), 'assignees: popup stays open after Esc');
    check(info.field === 'assignees', `assignees: focus after Esc is ${info.field ?? (info.isBody ? '<body>' : info.tag)}, expected the assignees chip`);
    await page.close();
  }

  // Removing the last label from inside the picker hides the chip: focus moves to the Details toggle.
  {
    const page = await open(browser, 720, { scenario: 'oneLabel' });
    await page.click('.wl-details-field[data-details-field="labels"] button.wl-prop');
    await page.waitForSelector('.ant-dropdown input', { state: 'visible' });
    await page.evaluate(() => window.__patchTask({ labels: [] }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const info = await activeInfo(page);
    check(info.isToggle, `labels: focus after the last label was removed is ${info.field ?? (info.isBody ? '<body>' : info.tag)}, expected the Details toggle`);
    await page.close();
  }

  if (report) {
    console.log('\nCompaction (all-set task, 9 chips):');
    console.log('width  data-compact  visible  +N  overlaps  sizes');
    for (const entry of sweep) {
      console.log(
        `${String(entry.width).padStart(5)}  ${String(entry.compact).padStart(12)}  ${String(entry.visible).padStart(7)}  ${String(entry.moreLabel ?? '-').padStart(2)}  ${String(entry.overlaps).padStart(8)}  ${JSON.stringify(entry.sizes)}`
      );
    }
    console.log('\nDue Date chip, tightest of 12 dates per locale and font (slack = free px after the text; insets in px):');
    for (const entry of dueProbe) {
      console.log(`${entry.locale.padEnd(6)} ${entry.font.padEnd(9)} "${entry.text}"  slack=${entry.slack}  leading=${entry.leading}  trailing=${entry.trailing}`);
    }
    console.log('\nCollapsed Due Date / Due Time popups (x range of the viewport width):');
    for (const entry of popups) {
      console.log(`${entry.theme.padEnd(5)} @${entry.width}px ${entry.field.padEnd(7)} x = ${entry.left}..${entry.right} of ${entry.vw}`);
    }
    console.log('\nRe-fit after a text shrink (level*100 + hidden chips):');
    for (const entry of refit) {
      console.log(`${entry.name} @${entry.width}px: before=${entry.before} after=${entry.after} fresh=${entry.fresh}`);
    }
    console.log('\nRight axis (value edge minus row edge, px):');
    for (const entry of axis) {
      console.log(`${entry.width}px: ${entry.rows.map(row => `${row.field}=${row.delta}`).join('  ')}`);
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:`);
  failures.forEach(message => console.error(` - ${message}`));
  process.exit(1);
}
console.log('details-layout: all checks passed');
