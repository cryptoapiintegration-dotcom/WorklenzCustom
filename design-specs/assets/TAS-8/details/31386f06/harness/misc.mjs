import { launch, openScenario } from './lib.mjs';
import { tag, ink, boxOff } from './probe.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/workspace/tools/package.json'); const { PNG } = require('pngjs');
const wait = ms => new Promise(r => setTimeout(r, ms)); const OUT = process.env.OUT;
const b = await launch();
for (const theme of ['light', 'dark']) for (const vw of [720, 360, 320]) {
  const p = await openScenario(b, { scenario: 'empty', width: vw, height: 780, theme, dpr: 3 });
  await p.waitForSelector('.wl-details-add'); await wait(1500); await p.mouse.move(1, 1); await wait(300);
  const items = await tag(p, `(d)=>{const h=d.querySelector('.wl-details-add');return [{name:'add-details',label:'',host:h,glyphs:[...h.querySelectorAll('svg')]}];}`);
  for (const it of items) { const k = await ink(p, it, 3); console.log('ADD', theme, vw, 'w', it.host.w.toFixed(1), JSON.stringify(boxOff(it)), JSON.stringify(k)); }
  await p.close();
}
// text-chip horizontal slack (720 light/dark): chip box vs content extents (ink)
for (const theme of ['light', 'dark']) {
  const p = await openScenario(b, { scenario: 'allset', width: 720, height: 780, theme, dpr: 3 });
  await p.waitForSelector('.wl-details-toggle'); await wait(1500);
  console.log('SLACK', theme, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('.wl-task-details--summary .wl-details-field[data-details-set="true"]')].map(f => {
    let host = null; for (const e of f.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (Math.abs(r.height - 24) < 0.6 && r.width > 30) { host = e; break; } } if (!host) return null;
    const hr = host.getBoundingClientRect(); let minL = 1e9, maxR = -1e9;
    host.querySelectorAll('svg, .wl-chip__dot, .ant-avatar, .wl-chip__text, .wl-chip__more, .ant-select-selection-item, .wl-prop-value__text, input').forEach(e => { if (e.closest('.ant-select-arrow,.ant-select-clear')) return; const rg = document.createRange(); rg.selectNodeContents(e); const r = e.matches('input') ? e.getBoundingClientRect() : (e.children.length ? e.getBoundingClientRect() : rg.getBoundingClientRect()); if (r.width > 0) { minL = Math.min(minL, r.left); maxR = Math.max(maxR, r.right); } });
    return { f: f.dataset.detailsField, w: Math.round(hr.width * 10) / 10, leftInset: Math.round((minL - hr.left) * 100) / 100, rightInset: Math.round((hr.right - maxR) * 100) / 100 };
  }).filter(Boolean))));
  await p.close();
}
// expanded Due Date / Due Time rows: 3x crop of the picker
for (const theme of ['light', 'dark']) { const vw = 360;
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: 1100, theme, dpr: 4 });
  await p.waitForSelector('.wl-details-toggle'); await wait(1500); await p.click('.wl-details-toggle'); await wait(1200); await p.mouse.move(1, 1); await wait(300);
  const rs = await p.evaluate(() => ['dueDate', 'dueTime'].map(k => { const r = document.querySelector(`[data-details-field="${k}"] .ant-picker`).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
  const png = PNG.sync.read(await p.screenshot({ type: 'png' })); const S = 4;
  const x = Math.floor((rs[0].x - 6) * S), y = Math.floor((rs[0].y - 6) * S), w = Math.ceil((rs[0].w + 12) * S), h = Math.ceil((rs[1].y + rs[1].h - rs[0].y + 12) * S);
  const out = new PNG({ width: w, height: h }); PNG.bitblt(png, out, x, y, w, h, 0, 0);
  fs.writeFileSync(`${OUT}/x-picker-icon-overlap-${vw}-${theme}.png`, PNG.sync.write(out));
  await p.close(); }
await b.close();
