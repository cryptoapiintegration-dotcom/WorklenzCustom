// Icon centering audit (TAS-28): for every icon-in-container on the surfaces PR #50 touched, the offset
// between the icon box centre and the container's content-box centre is measured in a real browser,
// in light and dark, at 720 / 360 / 320px.
//   - Axes "xy": icon-only containers (24x24 chips, rail rows, icon buttons, drag handle ...): both axes.
//   - Axes "y":  containers that also hold text (chips with a label, expanded rows): the vertical axis,
//                plus the leading inset of chips: icon edge to the chip's BORDER box, which must equal the
//                chip token (`--wl-chip-pad` start + border; `--wl-chip-pad-avatar` for avatars) within
//                1px. Measured from the border box because select chips have a zero content-box inset
//                (TAS-31: glyph 1px from the border while every other chip had 7px).
//   - "overlap": an icon must not paint over the text of its own control (TAS-31: the 8px picker
//                suffix sat on the last character of "2026" / "17:30"). Measured on the text's real
//                glyph box (input value mirrored in a span), with the icon's CSS opacity ignored.
//   - "trail":   the trailing inset of a text chip (chip border box to the last painted pixel of text / glyph)
//                must match its leading inset within 2px (TAS-34: Priority / Phase kept antd's 18px arrow
//                reserve, 26px trailing vs 7px leading). Avatar chips are excluded (their token is asymmetric).
//   Target 0.5px; 1px for glyphs with intrinsic asymmetry (the Phase flag).
//   Icon-only chips are also checked on the rendered ink (pixel diff with / without the glyph).
//
// Usage (needs a Vite dev server and a Chromium binary):
//   npx vite --port 5199 --host 127.0.0.1 &
//   CHROMIUM_PATH=/usr/bin/chromium node e2e/icon-centering.mjs [--report] [--json=out.json]
// Exit code 1 when any measurement is out of tolerance.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const ORIGIN = process.env.HARNESS_ORIGIN ?? 'http://127.0.0.1:5199/e2e';
const flag = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
// Quick iterations: --widths=360 --themes=light --only=admin,details
const WIDTHS = (flag('widths') ?? '720,360,320').split(',').map(Number);
const THEMES = (flag('themes') ?? 'light,dark').split(',');
const ONLY = flag('only')?.split(',') ?? null;
const TOLERANCE = 0.5;
const ASYMMETRIC_TOLERANCE = 1;
const INK_TOLERANCE = 1;
const LEAD_TOLERANCE = 1;
// 3px: a text chip is 1px border + 6px leading padding vs 8px trailing padding, so the trailing inset is
// 2px larger by token; the Due Date chip adds a 0.5px measurement margin (TAS-37) so its text never clips.
const TRAIL_TOLERANCE = 3;
const OVERLAP_TOLERANCE = 0.5;
const args = process.argv.slice(2);
const report = args.includes('--report');
const jsonOut = args.find(arg => arg.startsWith('--json='))?.slice('--json='.length);

// One entry per icon-in-container. `host` / `icon` are CSS selectors; `icon` is searched inside the host
// (or is the host itself with '&'). Hosts and icons must be rendered (non-zero box) to count.
// kind: 'chip' = collapsed Details chip; others are labels in the report.
const DETAILS_COLLAPSED = [
  { name: 'chip glyph', host: '.wl-task-details--summary .wl-details-field[data-details-set="true"] :is(.wl-prop, .wl-estimation-group)', icon: 'svg:not(.ant-select-arrow svg), .wl-chip__dot, .ant-avatar', chip: true },
  { name: 'chip icon vs text', host: '.wl-task-details--summary .wl-details-field[data-details-set="true"] :is(.wl-prop, .wl-estimation-group)', icon: 'svg:not(.ant-select-arrow svg), .wl-chip__dot, .ant-avatar', text: 'input, .ant-select-selection-item, .wl-prop-label, .wl-chip__label', axes: 'none' },
  { name: 'chip trailing inset', host: '.wl-task-details--summary .wl-details-field[data-details-set="true"] .wl-prop', icon: '&', trail: true, axes: 'none' },
  { name: 'details toggle chevron', host: '.wl-details-toggle', icon: '.wl-details-toggle__chevron', axes: 'y' },
  { name: '+N button text', host: '.wl-details-more', icon: '&', text: true },
];
const DETAILS_EXPANDED = [
  { name: 'row glyph (status/priority/…)', host: '.wl-task-details:not(.wl-task-details--summary) .wl-prop', icon: '.wl-prop-value svg, .wl-prop-value .anticon', axes: 'y' },
  { name: 'avatar (14px)', host: '.wl-task-details:not(.wl-task-details--summary) .wl-prop', icon: '.ant-avatar', axes: 'y' },
  { name: 'select arrow', host: '.wl-task-details:not(.wl-task-details--summary) .ant-select.wl-prop-select', icon: '.ant-select-arrow svg', axes: 'y' },
  { name: 'picker icon vs text', host: '.wl-task-details:not(.wl-task-details--summary) .ant-picker.wl-prop-picker', icon: '.ant-picker-prefix svg, .ant-picker-suffix svg, .ant-picker-clear svg', text: 'input', axes: 'none' },
  { name: 'select arrow vs text', host: '.wl-task-details:not(.wl-task-details--summary) .ant-select.wl-prop-select', icon: '.ant-select-arrow svg', text: '.ant-select-selection-item, .ant-select-selection-placeholder', axes: 'none' },
  { name: 'picker prefix/suffix icon', host: '.wl-task-details:not(.wl-task-details--summary) .ant-picker.wl-prop-picker', icon: '.ant-picker-prefix svg, .ant-picker-suffix svg', axes: 'y' },
  { name: 'icon button (labels +)', host: '.wl-task-details:not(.wl-task-details--summary) .wl-prop-icon-button, .wl-task-details:not(.wl-task-details--summary) .wl-prop-trigger:has(> .anticon:only-child)', icon: 'svg', axes: 'xy' },
  { name: 'label chip close icon', host: '.wl-label-chip', icon: '.ant-tag-close-icon svg', axes: 'y' },
  { name: 'details toggle chevron', host: '.wl-details-toggle', icon: '.wl-details-toggle__chevron', axes: 'y' },
];
const SURFACES = [
  { id: 'home-expanded', query: 'surface=home', probes: [
    { name: 'nav row icon', host: '.wl-nav-item:not(.is-collapsed)', icon: '.wl-nav-item__icon', axes: 'y' },
    { name: 'rail toggle icon', host: '.wl-nav-icon-button', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'home-collapsed', query: 'surface=home&collapsed=1', probes: [
    { name: 'rail row icon', host: '.wl-nav-item.is-collapsed', icon: '.wl-nav-item__icon', axes: 'xy' },
    { name: 'icon in 52px rail', host: '.nav-rail-width-transition', icon: '.wl-nav-item.is-collapsed .wl-nav-item__icon', axes: 'x', all: true },
    { name: 'rail toggle icon', host: '.wl-nav-icon-button:not(.nav-rail-pin-affordance)', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'planner-expanded', query: 'surface=planner', probes: [
    { name: 'nav row icon', host: '.wl-nav-item:not(.is-collapsed)', icon: '.wl-nav-item__icon', axes: 'y' },
  ] },
  { id: 'planner-collapsed', query: 'surface=planner&collapsed=1', probes: [
    { name: 'rail row icon', host: '.wl-nav-item.is-collapsed', icon: '.wl-nav-item__icon', axes: 'xy' },
    { name: 'icon in 52px rail', host: '.nav-rail-width-transition', icon: '.wl-nav-item.is-collapsed .wl-nav-item__icon', axes: 'x', all: true },
  ] },
  { id: 'settings', query: 'surface=settings', probes: [
    { name: 'nav row icon', host: '.wl-nav-item', icon: '.wl-nav-item__icon', axes: 'y' },
    { name: 'search prefix icon', host: '.wl-settings-sidebar__search', icon: '.ant-input-prefix svg', axes: 'y' },
    { name: 'group collapse arrow', host: '.wl-settings-sidebar .ant-collapse-header', icon: '.ant-collapse-arrow svg', axes: 'y' },
  ] },
  { id: 'admin', query: 'surface=admin', probes: [
    { name: 'menu item icon', host: '.wl-sidebar-menu .ant-menu-item', icon: '.ant-menu-item-icon', axes: 'y' },
  ] },
  { id: 'reporting-expanded', query: 'surface=reporting', probes: [
    { name: 'nav row icon', host: '.wl-nav-item', icon: '.wl-nav-item__icon', axes: 'y' },
    { name: 'toolbar toggle icon', host: '.analytics-sider-toggle', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'reporting-collapsed', query: 'surface=reporting&collapsed=1', probes: [
    { name: 'rail row icon', host: '.wl-nav-item.is-collapsed', icon: '.wl-nav-item__icon', axes: 'xy' },
    { name: 'icon in rail', host: '.analytics-sider', icon: '.wl-nav-item.is-collapsed .wl-nav-item__icon', axes: 'x', all: true },
    { name: 'toolbar toggle icon', host: '.analytics-sider-toggle', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'analytics-expanded', query: 'surface=analytics', probes: [
    { name: 'nav row icon', host: '.wl-nav-item', icon: '.wl-nav-item__icon', axes: 'y' },
    { name: 'toolbar toggle icon', host: '.analytics-sider-toggle', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'analytics-collapsed', query: 'surface=analytics&collapsed=1', probes: [
    { name: 'rail row icon', host: '.wl-nav-item.is-collapsed', icon: '.wl-nav-item__icon', axes: 'xy' },
    { name: 'icon in rail', host: '.analytics-sider', icon: '.wl-nav-item.is-collapsed .wl-nav-item__icon', axes: 'x', all: true },
    { name: 'toolbar toggle icon', host: '.analytics-sider-toggle', icon: 'svg', axes: 'xy' },
  ] },
  { id: 'project-settings-nav (>=640px)', query: 'surface=projectsettings', probes: [
    { name: 'menu item icon', host: '.wl-sidebar-menu .ant-menu-item', icon: '.ant-menu-item-icon', axes: 'y' },
  ] },
  { id: 'subtasks', query: 'surface=subtasks', probes: [
    { name: 'drag handle', host: '.wl-subtask-handle', icon: 'svg', axes: 'xy' },
    { name: 'expand chevron', host: '.wl-subtask-expand', icon: 'svg', axes: 'xy' },
    { name: 'status icon (14px)', host: '.wl-subtask-row', icon: '.wl-subtask-status svg', axes: 'y' },
    { name: 'priority glyph', host: '.wl-subtask-priority', icon: 'svg', axes: 'xy' },
    { name: 'avatar (18px)', host: '.wl-subtask-row', icon: '.wl-subtask-assignees .ant-avatar', axes: 'y' },
    { name: 'edit / delete button', host: '.ant-btn.wl-icon-button', icon: 'svg', axes: 'xy' },
    { name: 'add sub task +', host: '.ant-btn.wl-subtask-add', icon: 'svg', axes: 'y' },
  ] },
  { id: 'status', query: 'surface=status', probes: [
    { name: 'status glyph', host: '.task-drawer-status-select', icon: '.wl-prop-value svg', axes: 'y' },
    { name: 'select arrow', host: '.task-drawer-status-select', icon: '.ant-select-arrow svg', axes: 'y' },
  ] },
];

// Runs inside the page. Returns one row per (host, icon) pair.
const collect = probes =>
  probes.flatMap(probe => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).display !== 'none';
    };
    // Distance from the chip's border-box leading edge to the icon's leading edge.
    const leading = (host, rect) => {
      const box = host.getBoundingClientRect();
      return getComputedStyle(host).direction === 'rtl' ? box.right - rect.right : rect.left - box.left;
    };
    // What the chip tokens prescribe: border + padding-start (avatars use the avatar token).
    const expectedLead = (host, icon) => {
      const css = getComputedStyle(host);
      const rtl = css.direction === 'rtl';
      const probeBox = document.createElement('div');
      probeBox.style.cssText = `position:absolute;visibility:hidden;padding:var(${icon.classList.contains('ant-avatar') ? '--wl-chip-pad-avatar' : '--wl-chip-pad'})`;
      host.appendChild(probeBox);
      const padding = parseFloat(getComputedStyle(probeBox)[rtl ? 'paddingRight' : 'paddingLeft']);
      probeBox.remove();
      return padding + parseFloat(css[rtl ? 'borderRightWidth' : 'borderLeftWidth']);
    };
    // Horizontal overlap (px) between an icon box and the painted text of the same control.
    const textOverlap = (host, icon, textSelector) => {
      const iconRect = icon.getBoundingClientRect();
      let worst = 0;
      host.querySelectorAll(textSelector).forEach(node => {
        const css = getComputedStyle(node);
        const nodeRect = node.getBoundingClientRect();
        // Unpainted text (the icon-only chips hide their input with opacity 0) cannot be overlapped.
        if (!nodeRect.width || node.contains(icon) || parseFloat(css.opacity) === 0 || css.visibility === 'hidden') return;
        let left;
        let right;
        if (node instanceof HTMLInputElement) {
          if (!node.value) return;
          const mirror = document.createElement('span');
          mirror.textContent = node.value;
          mirror.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${css.font};letter-spacing:${css.letterSpacing}`;
          document.body.appendChild(mirror);
          const width = mirror.getBoundingClientRect().width;
          mirror.remove();
          const innerLeft = nodeRect.left + parseFloat(css.paddingLeft);
          const innerRight = nodeRect.right - parseFloat(css.paddingRight);
          const endAligned = css.textAlign === 'end' || css.textAlign === 'right';
          [left, right] = endAligned ? [innerRight - width, innerRight] : [innerLeft, innerLeft + width];
        } else {
          const range = document.createRange();
          range.selectNodeContents(node);
          const boxes = [...range.getClientRects()].filter(box => box.width > 0);
          if (!boxes.length) return;
          left = Math.min(...boxes.map(box => box.left));
          right = Math.max(...boxes.map(box => box.right));
        }
        const overlapsY = iconRect.bottom > nodeRect.top && iconRect.top < nodeRect.bottom;
        if (overlapsY) worst = Math.max(worst, Math.min(iconRect.right, right) - Math.max(iconRect.left, left));
      });
      return Math.max(worst, 0);
    };
    // Painted extent (left / right edge) of everything a chip shows: glyphs, avatars, text nodes and the
    // value of its inputs (mirrored in a span, as for the overlap probe). Unpainted and clipped parts do not count.
    const paintedExtent = host => {
      const hidden = node => {
        for (let el = node; el && el !== host.parentElement; el = el.parentElement) {
          const css = getComputedStyle(el);
          if (css.display === 'none' || css.visibility === 'hidden' || parseFloat(css.opacity) === 0) return true;
        }
        return false;
      };
      const clip = (left, right, node) => {
        for (let el = node.parentElement; el && el !== host.parentElement; el = el.parentElement) {
          if (getComputedStyle(el).overflowX === 'visible') continue;
          const box = el.getBoundingClientRect();
          left = Math.max(left, box.left);
          right = Math.min(right, box.right);
        }
        return right > left ? [left, right] : null;
      };
      const spans = [];
      host.querySelectorAll('svg, .wl-chip__dot, .ant-avatar').forEach(node => {
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && !hidden(node)) spans.push([rect.left, rect.right]);
      });
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent.trim() || hidden(text.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        [...range.getClientRects()].forEach(box => {
          const span = box.width > 0 ? clip(box.left, box.right, text) : null;
          if (span) spans.push(span);
        });
      }
      host.querySelectorAll('input').forEach(input => {
        const css = getComputedStyle(input);
        const rect = input.getBoundingClientRect();
        if (!input.value || !rect.width || hidden(input)) return;
        const mirror = document.createElement('span');
        mirror.textContent = input.value;
        mirror.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${css.font};letter-spacing:${css.letterSpacing}`;
        document.body.appendChild(mirror);
        const width = mirror.getBoundingClientRect().width;
        mirror.remove();
        const innerLeft = rect.left + parseFloat(css.paddingLeft);
        const innerRight = rect.right - parseFloat(css.paddingRight);
        const endAligned = css.textAlign === 'end' || css.textAlign === 'right';
        spans.push(endAligned ? [innerRight - width, innerRight] : [innerLeft, innerLeft + width]);
      });
      if (!spans.length) return null;
      return { left: Math.min(...spans.map(span => span[0])), right: Math.max(...spans.map(span => span[1])) };
    };
    const rows = [];
    document.querySelectorAll(probe.host).forEach((host, hostIndex) => {
      if (!visible(host)) return;
      const css = getComputedStyle(host);
      const box = host.getBoundingClientRect();
      const left = box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
      const right = box.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight);
      const top = box.top + parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop);
      const bottom = box.bottom - parseFloat(css.borderBottomWidth) - parseFloat(css.paddingBottom);
      if (probe.trail) {
        // Text chips only: a chip with no text, an icon-only 24x24 chip or an avatar chip has its own token.
        const extent = paintedExtent(host);
        const hasText = [...host.querySelectorAll('.wl-chip__text, .wl-chip__label, .wl-prop-value__text, .ant-select-selection-item, input')].some(node => node.getBoundingClientRect().width > 0 && !!(node.value ?? node.textContent).trim());
        if (!extent || !hasText || box.width <= 24.5 || host.querySelector('.ant-avatar')) return;
        const rtl = css.direction === 'rtl';
        const lead = rtl ? box.right - extent.right : extent.left - box.left;
        const trail = rtl ? extent.left - box.left : box.right - extent.right;
        rows.push({
          name: probe.name,
          field: host.closest('[data-details-field]')?.getAttribute('data-details-field') ?? null,
          label: (host.getAttribute('aria-label') ?? host.textContent ?? '').trim().slice(0, 24),
          index: `${hostIndex}.0`,
          axes: 'none',
          dx: 0, dy: 0, lead: null, leadExpected: null, overlap: null,
          inset: Math.round(lead * 100) / 100,
          trail: Math.round(trail * 100) / 100,
          iconW: 0,
          iconOnly: false,
        });
        return;
      }
      const icons = probe.icon === '&' ? [host] : [...host.querySelectorAll(probe.icon)];
      if (probe.all) {
        // `icon` is a selector searched in the whole page (rail rows), one row per match.
        icons.length = 0;
        document.querySelectorAll(probe.icon).forEach(node => icons.push(node));
      }
      icons.filter(visible).forEach((icon, iconIndex) => {
        const rect = icon.getBoundingClientRect();
        const hostField = host.closest('[data-details-field]')?.getAttribute('data-details-field');
        const iconOnly = probe.chip && box.width <= 24.5;
        rows.push({
          name: probe.name,
          field: hostField ?? icon.closest('[data-details-field]')?.getAttribute('data-details-field') ?? null,
          label: (host.getAttribute('aria-label') ?? host.textContent ?? '').trim().slice(0, 24),
          index: `${hostIndex}.${iconIndex}`,
          axes: probe.chip ? (iconOnly ? 'xy' : 'y') : (probe.axes ?? 'xy'),
          dx: Math.round(((rect.left + rect.right) / 2 - (left + right) / 2) * 100) / 100,
          dy: Math.round(((rect.top + rect.bottom) / 2 - (top + bottom) / 2) * 100) / 100,
          lead: probe.chip && !iconOnly && iconIndex === 0 ? Math.round(leading(host, rect) * 100) / 100 : null,
          leadExpected: probe.chip && !iconOnly && iconIndex === 0 ? Math.round(expectedLead(host, icon) * 100) / 100 : null,
          overlap: probe.text ? Math.round(textOverlap(host, icon, probe.text) * 100) / 100 : null,
          iconW: Math.round(rect.width * 10) / 10,
          iconOnly: Boolean(iconOnly),
        });
      });
    });
    return rows;
  });

// Ink check for icon-only chips: screenshot of the chip with and without its glyph; the changed pixels
// are the glyph's ink; its bounding-box centre must be on the chip centre.
const inkOffsets = async page => {
  const hosts = await page.$$('.wl-task-details--summary .wl-details-field[data-details-set="true"] :is(.wl-prop, .wl-estimation-group)');
  const out = [];
  for (const host of hosts) {
    const box = await host.boundingBox();
    if (!box || box.width > 24.5 || box.width === 0) continue;
    const field = await host.evaluate(node => node.closest('[data-details-field]')?.getAttribute('data-details-field'));
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
    const withGlyph = await page.screenshot({ clip, scale: 'device' });
    await host.evaluate(node => {
      node.querySelectorAll('svg, .wl-chip__dot, .ant-avatar').forEach(glyph => {
        glyph.dataset.inkVisibility = glyph.style.visibility;
        glyph.style.visibility = 'hidden';
      });
    });
    const without = await page.screenshot({ clip, scale: 'device' });
    await host.evaluate(node => {
      node.querySelectorAll('[data-ink-visibility]').forEach(glyph => {
        glyph.style.visibility = glyph.dataset.inkVisibility;
        delete glyph.dataset.inkVisibility;
      });
    });
    const ink = await page.evaluate(async ([a, b, scale]) => {
      const load = async data => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      };
      const [first, second] = [await load(a), await load(b)];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, weight = 0, sumX = 0, sumY = 0;
      for (let y = 0; y < first.height; y += 1) {
        for (let x = 0; x < first.width; x += 1) {
          const i = (y * first.width + x) * 4;
          const diff = Math.abs(first.data[i] - second.data[i]) + Math.abs(first.data[i + 1] - second.data[i + 1]) + Math.abs(first.data[i + 2] - second.data[i + 2]);
          if (diff < 24) continue;
          minX = Math.min(minX, x); maxX = Math.max(maxX, x + 1); minY = Math.min(minY, y); maxY = Math.max(maxY, y + 1);
          weight += diff; sumX += (x + 0.5) * diff; sumY += (y + 0.5) * diff;
        }
      }
      if (!weight) return null;
      return {
        dx: ((minX + maxX) / 2 - first.width / 2) / scale,
        dy: ((minY + maxY) / 2 - first.height / 2) / scale,
        cx: (sumX / weight - first.width / 2) / scale,
        cy: (sumY / weight - first.height / 2) / scale,
      };
    }, [withGlyph.toString('base64'), without.toString('base64'), 4]);
    if (ink) out.push({ field, dx: Math.round(ink.dx * 100) / 100, dy: Math.round(ink.dy * 100) / 100 });
  }
  return out;
};

const toleranceFor = row => (row.field === 'phase' ? ASYMMETRIC_TOLERANCE : TOLERANCE);
const failures = [];
const results = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', args: ['--no-sandbox'] });

const load = async (page, file, query, ready) => {
  await page.goto(`${ORIGIN}/${file}?${query}`, { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.waitForSelector(ready, { state: 'attached', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
};

try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 4 });

      // Details: collapsed chip bar (compaction level follows the width) and the expanded form.
      if (!ONLY || ONLY.includes('details')) {
      await load(page, 'details-harness.html', `scenario=all&theme=${theme}`, '.wl-details-field[data-details-set="true"]');
      const level = Number(await page.evaluate(() => document.querySelector('.wl-details-body').dataset.compact));
      for (const row of await page.evaluate(collect, DETAILS_COLLAPSED)) results.push({ ...row, surface: `details-collapsed (level ${level})`, theme, width });
      for (const ink of await inkOffsets(page)) results.push({ name: 'chip ink', field: ink.field, label: '', index: '0', axes: 'ink', dx: ink.dx, dy: ink.dy, lead: null, leadExpected: null, overlap: null, surface: `details-collapsed (level ${level})`, theme, width });
      await page.click('.wl-details-toggle');
      await page.waitForTimeout(400);
      for (const row of await page.evaluate(collect, DETAILS_EXPANDED)) results.push({ ...row, surface: 'details-expanded', theme, width });
      }

      for (const surface of SURFACES) {
        if (ONLY && !ONLY.some(id => surface.id.startsWith(id))) continue;
        await load(page, 'surfaces-harness.html', `${surface.query}&theme=${theme}`, '#surface-host *');
        await page.waitForTimeout(500);
        for (const row of await page.evaluate(collect, surface.probes)) results.push({ ...row, surface: surface.id, theme, width });
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}

for (const row of results) {
  const tolerance = row.axes === 'ink' ? INK_TOLERANCE : toleranceFor(row);
  row.bad = [];
  if (row.axes.includes('x') && Math.abs(row.dx) > tolerance) row.bad.push(`dx ${row.dx}`);
  if (row.axes.includes('y') && Math.abs(row.dy) > tolerance) row.bad.push(`dy ${row.dy}`);
  if (row.axes === 'ink') {
    if (Math.abs(row.dx) > tolerance) row.bad.push(`ink dx ${row.dx}`);
    if (Math.abs(row.dy) > tolerance) row.bad.push(`ink dy ${row.dy}`);
  }
  // Leading inset from the border box vs the chip token: every chip, select or not, must agree within 1px.
  if (row.lead !== null && Math.abs(row.lead - row.leadExpected) > LEAD_TOLERANCE) row.bad.push(`leading inset ${row.lead} (token ${row.leadExpected})`);
  if (row.trail !== undefined && Math.abs(row.trail - row.inset) > TRAIL_TOLERANCE) row.bad.push(`trailing inset ${row.trail} vs leading ${row.inset}`);
  if (row.overlap !== null && row.overlap > OVERLAP_TOLERANCE) row.bad.push(`icon overlaps text by ${row.overlap}`);
  if (row.bad.length) failures.push(`${row.surface} / ${row.name}${row.field ? ` [${row.field}]` : ''} "${row.label}" @${row.width}px ${row.theme}: ${row.bad.join(', ')}`);
}

if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 1));
if (report) {
  const worst = new Map();
  for (const row of results) {
    const key = `${row.surface} | ${row.name}${row.field ? ` [${row.field}]` : ''}`;
    const entry = worst.get(key) ?? { n: 0, dx: 0, dy: 0, lead: 0, overlap: 0, trailDiff: 0 };
    entry.n += 1;
    if (row.axes.includes('x') || row.axes === 'ink') entry.dx = Math.max(entry.dx, Math.abs(row.dx));
    if (row.axes.includes('y') || row.axes === 'ink') entry.dy = Math.max(entry.dy, Math.abs(row.dy));
    if (row.lead !== null) entry.lead = Math.max(entry.lead, Math.abs(row.lead));
    if (row.trail !== undefined) entry.trailDiff = Math.max(entry.trailDiff, Math.abs(row.trail - row.inset));
    if (row.overlap !== null) entry.overlap = Math.max(entry.overlap, row.overlap);
    worst.set(key, entry);
  }
  console.log('\nWorst |offset| in px over light+dark and 720/360/320 (icon box centre vs container content-box centre):');
  console.log('surface | icon [field]'.padEnd(78), 'n'.padStart(4), '|dx|'.padStart(6), '|dy|'.padStart(6), 'lead'.padStart(6), 'overlap'.padStart(8), 'trail'.padStart(6));
  for (const [key, entry] of [...worst].sort()) {
    console.log(key.padEnd(78), String(entry.n).padStart(4), entry.dx.toFixed(2).padStart(6), entry.dy.toFixed(2).padStart(6), entry.lead.toFixed(2).padStart(6), entry.overlap.toFixed(2).padStart(8), entry.trailDiff.toFixed(2).padStart(6));
  }
}
console.log(`\nicon-centering: ${results.length} measurements`);
if (failures.length > 0) {
  console.error(`${failures.length} measurement(s) out of tolerance:`);
  failures.slice(0, 80).forEach(message => console.error(` - ${message}`));
  process.exit(1);
}
console.log('icon-centering: all icons centred within tolerance');
