import { chromium } from '/workspace/wl/worklenz-frontend/node_modules/playwright-core/index.mjs';
import { createRequire } from 'node:module';
const { decode } = createRequire('/workspace/wl/worklenz-frontend/package.json')('fast-png');
export const BASE = process.env.QA_URL ?? 'http://127.0.0.1:5199/e2e/qa-harness.html';
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const r2 = v => Math.round(v * 100) / 100;
export const FIELDS = { priority: '.ant-select.wl-chip-select', phase: '.ant-select.wl-chip-select', dueDate: '.ant-picker.wl-chip-picker', labels: 'button.wl-chip' };
export async function launch() {
  return chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
}
export async function open(browser, { width, theme = 'light', query = '', dpr = 4, height = 800, scenario = 'all', lng = 'en' }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  await ctx.addInitScript(l => localStorage.setItem('i18nextLng', l), lng);
  const page = await ctx.newPage();
  await page.goto(`${BASE}?scenario=${scenario}&theme=${theme}${query ? '&' + query : ''}`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForSelector('.wl-details-field[data-details-set="true"]', { timeout: 200000 });
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '[data-qa-hide] *{visibility:hidden !important; color:transparent !important; -webkit-text-fill-color:transparent !important; text-shadow:none !important; caret-color:transparent !important}' });
  await wait(800);
  return page;
}
// Locates the chip of a field; tags the element whose descendants are hidden for the ink diff.
export const chipBox = (page, field) => page.evaluate(([field, sel]) => {
  const f = document.querySelector(`.wl-task-details--summary .wl-details-field[data-details-field="${field}"][data-details-set="true"]`);
  if (!f || !f.getClientRects().length) return null;
  const el = f.querySelector(sel); if (!el) return null;
  const r = el.getBoundingClientRect();
  document.querySelectorAll('[data-qa-chip]').forEach(e => e.removeAttribute('data-qa-chip'));
  (el.querySelector(':scope > .ant-select-selector') ?? el).setAttribute('data-qa-chip', field);
  return { l: r.left, t: r.top, w: r.width, h: r.height };
}, [field, FIELDS[field]]);
async function shot(page, clip) { return decode(await page.screenshot({ clip })); }
// Ink of the chip content (text + icons) = pixels that change when all descendants are hidden.
export async function ink(page, field, dpr = 4, thr = 36) {
  const b = await chipBox(page, field); if (!b) return null;
  const pad = 2;
  const clip = { x: Math.max(0, Math.floor(b.l) - pad), y: Math.floor(b.t) - pad, width: Math.ceil(b.w) + 2 * pad + 1, height: Math.ceil(b.h) + 2 * pad + 1 };
  const sel = `[data-qa-chip="${field}"]`;
  await page.evaluate(s => document.querySelector(s).setAttribute('data-qa-hide', ''), sel); await wait(60);
  const hid = await shot(page, clip);
  await page.evaluate(s => document.querySelector(s).removeAttribute('data-qa-hide'), sel); await wait(60);
  const shown = await shot(page, clip);
  const W = shown.width, H = shown.height, ch = shown.channels;
  let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * ch; let d = 0;
    for (let c = 0; c < 3; c++) d += Math.abs(shown.data[k + c] - hid.data[k + c]);
    if (d < thr) continue;
    if (x < minX) minX = x; if (x + 1 > maxX) maxX = x + 1; if (y < minY) minY = y; if (y + 1 > maxY) maxY = y + 1;
  }
  if (maxX < 0) return { field, w: r2(b.w), h: r2(b.h), ink: false };
  const L = clip.x + minX / dpr, R = clip.x + maxX / dpr, T = clip.y + minY / dpr, B = clip.y + maxY / dpr;
  return { field, w: r2(b.w), h: r2(b.h), lead: r2(L - b.l), trail: r2(b.l + b.w - R), top: r2(T - b.t), bottom: r2(b.t + b.h - B), inkW: r2(R - L) };
}
export const level = page => page.evaluate(() => { const b = document.querySelector('.wl-details-body'); return { compact: Number(b.dataset.compact), overflow: b.dataset.overflow === 'true', hidden: b.querySelectorAll('[data-overflow-hidden]').length, more: b.querySelector('.wl-details-more')?.textContent ?? null }; });
export async function park(page) { await page.mouse.move(1, 1); await wait(100); }
