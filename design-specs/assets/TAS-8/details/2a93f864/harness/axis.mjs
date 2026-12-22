import { launch, openScenario } from './lib.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/workspace/tools/package.json');
const { PNG } = require('pngjs');
const themes = (process.argv[3] || 'light').split(',');
const widths = (process.argv[2] || '720,360,320').split(',').map(Number);
const b = await launch();
for (const theme of themes) for (const vw of widths) {
  const p = await openScenario(b, { scenario: process.argv[4] || 'allset', width: vw, height: 1400, theme, dpr: 2 });
  await p.waitForSelector('.wl-details-toggle'); await new Promise(r => setTimeout(r, 1200));
  await p.click('.wl-details-toggle'); await new Promise(r => setTimeout(r, 1200));
  const info = await p.evaluate(() => {
    const body = document.querySelector('.wl-details-body');
    return { mode: document.querySelector('.wl-details-section')?.dataset.mode, rows: [...body.querySelectorAll('.ant-form-item')].filter(f => !f.parentElement.closest('.ant-form-item')).map(f => { const r = f.getBoundingClientRect(); const cs = getComputedStyle(f); const lab = f.querySelector('.ant-form-item-label'); let dom = -Infinity, who = '';
      const vis = el => { for (let e = el; e && e !== f.parentElement; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) return false; } return true; };
      for (const el of f.querySelectorAll('*')) {
        if (lab && lab.contains(el)) continue; if (!vis(el)) continue;
        let rr = null;
        if (el.matches('svg, input, img, .ant-avatar, .ant-switch, button')) { if (el.closest('svg') !== el && el.tagName !== 'svg') {} rr = el.getBoundingClientRect(); if (el.matches('input') && getComputedStyle(el).borderTopWidth === '0px' && el.type !== 'checkbox') { rr = null; } }
        for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); const b2 = rg.getBoundingClientRect(); if (b2.width > 0 && b2.right > (rr ? rr.right : -Infinity)) { rr = b2; } }
        if (rr && rr.width > 0 && rr.right > dom) { dom = rr.right; who = el.className.toString().slice(0, 30) || el.tagName; }
      }
      return { k: (f.closest('[data-details-field]')?.dataset.detailsField) || f.className.slice(0,30), disp: cs.display, l: r.left, r: r.right, t: r.top, b: r.bottom, dom: dom - r.right, who }; }).filter(x => x.disp !== 'none' && x.r - x.l > 1), est: [...document.querySelectorAll('[data-details-field="estimation"] input')].map(i => ({ v: i.value, sw: i.scrollWidth, cw: i.clientWidth, w: i.getBoundingClientRect().width, pad: getComputedStyle(i).padding })) };
  });
  await p.mouse.move(1, 1); await new Promise(r => setTimeout(r, 300));
  const buf = await p.screenshot({ type: 'png' });
  if (process.env.DUMP) fs.writeFileSync(`axis-${theme}-${vw}.png`, buf);
  const png = PNG.sync.read(buf);
  const px = (x, y) => { const i = (png.width * y + x) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]]; };
  const diff = (a, c) => Math.abs(a[0] - c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2]);
  const out = [];
  for (const row of info.rows) {
    const S = 2; const y0 = Math.max(0, Math.floor(row.t * S) + 2), y1 = Math.min(png.height - 1, Math.ceil(row.b * S) - 2);
    const bgx = Math.max(0, Math.floor(row.l * S) - 6); const bg = px(bgx, Math.floor((y0 + y1) / 2));
    let rightmost = null;
    for (let x = Math.min(png.width - 1, Math.ceil(row.r * S) + 24); x >= Math.floor(row.l * S); x--) {
      let hit = false; for (let y = y0; y <= y1; y++) if (diff(px(x, y), bg) > 14) { hit = true; break; }
      if (hit) { rightmost = (x + 1) / S; break; }
    }
    out.push(`${row.k}: edge ${rightmost == null ? 'n/a' : (rightmost - row.r).toFixed(1)}`);
  }
  console.log(theme, vw, 'mode=' + info.mode, '\n   ' + out.join('\n   '));
  console.log('   est', JSON.stringify(info.est));
  await p.close();
}
await b.close();
