import { launch, open, wait, park } from './lib.mjs';
const b = await launch();
const R = r => ({ l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2) });
const inter = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
for (const theme of ['light', 'dark']) for (const w of [720, 360, 320]) {
  const page = await open(b, { width: w, theme, dpr: 1 });
  await page.click('.wl-details-toggle'); await wait(700); await park(page);
  const m = await page.evaluate(() => {
    const rect = e => e.getBoundingClientRect();
    const f = n => document.querySelector(`.wl-details-body form .wl-details-field[data-details-field="${n}"]`);
    const out = { rows: {} };
    const items = {};
    const dd = f('dueDate'), dt = f('dueTime');
    const pickers = [...dd.querySelectorAll('.ant-picker')].filter(p => p.getClientRects().length);
    const tpick = [...dt.querySelectorAll('.ant-picker')].filter(p => p.getClientRects().length);
    const content = el => { // every visible text range / svg / input box inside an element
      const out = []; const wk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = wk.nextNode(); n; n = wk.nextNode()) if (n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); const r = rg.getBoundingClientRect(); if (r.width) out.push(r); }
      el.querySelectorAll('svg').forEach(s => { if (s.closest('.ant-picker-clear')) return; const r = rect(s); if (r.width) out.push(r); });
      return out.map(r => ({ l: r.left, r: r.right, t: r.top, b: r.bottom }));
    };
    out.dueDateBoxes = pickers.map(p => { const r = rect(p); return { l: r.left, r: r.right, t: r.top, b: r.bottom, cls: p.className.replace(/css-\S+|ant-picker-\S*|\s+/g, ' ').trim() }; });
    out.dueTimeBoxes = tpick.map(p => { const r = rect(p); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
    out.dueDateContent = pickers.flatMap(content); out.dueTimeContent = tpick.flatMap(content);
    out.dueDateRow = (() => { const r = rect(dd.querySelector('.ant-form-item')); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })();
    out.dueTimeRow = (() => { const r = rect(dt.querySelector('.ant-form-item')); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })();
    out.layout = { dueDateTop: rect(dd).top, dueTimeTop: rect(dt).top, ddDisplay: getComputedStyle(dd).display, dtDisplay: getComputedStyle(dt).display };
    return out;
  });
  let boxOverlap = 0, inkOverlap = 0;
  for (const a of m.dueDateBoxes) for (const c of m.dueTimeBoxes) boxOverlap += inter(a, c);
  for (const a of m.dueDateContent) for (const c of m.dueTimeContent) inkOverlap += inter(a, c);
  const rowOverlap = inter(m.dueDateRow, m.dueTimeRow);
  console.log(`[${theme} ${w}px expanded] Due Date row ${m.dueDateRow.t}-${m.dueDateRow.b}, Due Time row ${m.dueTimeRow.t}-${m.dueTimeRow.b}; rows overlap=${rowOverlap}px2; picker boxes overlap=${boxOverlap}px2; content (text/icon) overlap=${inkOverlap}px2; due-date content right max=${Math.max(...m.dueDateContent.map(c => c.r)).toFixed(2)}; boxes=${JSON.stringify(m.dueDateBoxes.map(x => [x.l, x.r]))} time=${JSON.stringify(m.dueTimeBoxes.map(x => [x.l, x.r]))}`);
  // open the expanded Due Date picker and hover clear
  const dpick = page.locator('.wl-details-body form .wl-details-field[data-details-field="dueDate"] .ant-picker:visible').first();
  await dpick.hover(); await wait(300);
  const clear = await page.evaluate(() => { const c = document.querySelector('.wl-details-body form [data-details-field="dueDate"] .ant-picker-clear'); if (!c) return 'no clear icon'; const r = c.getBoundingClientRect(); const p = c.closest('.ant-picker').getBoundingClientRect(); const txt = c.closest('.ant-picker').querySelector('input').getBoundingClientRect(); return `clear icon opacity=${getComputedStyle(c).opacity} at ${r.left.toFixed(1)}..${r.right.toFixed(1)} (picker ${p.left.toFixed(1)}..${p.right.toFixed(1)}), input ${txt.left.toFixed(1)}..${txt.right.toFixed(1)}`; });
  console.log('  hover:', clear);
  await dpick.click(); await wait(600);
  const pop = await page.evaluate(() => { const p = document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'); if (!p) return 'no popup'; const r = p.getBoundingClientRect(); return `popup ${r.left.toFixed(1)}..${r.right.toFixed(1)} vw=${innerWidth} ${r.left >= -0.5 && r.right <= innerWidth + 0.5 ? 'in viewport' : 'CLIPPED'}`; });
  const rowsOpen = await page.evaluate(() => { const g = n => document.querySelector(`.wl-details-body form [data-details-field="${n}"] .ant-form-item`).getBoundingClientRect(); return `dueDate row ${g('dueDate').top.toFixed(1)}-${g('dueDate').bottom.toFixed(1)}, dueTime row ${g('dueTime').top.toFixed(1)}-${g('dueTime').bottom.toFixed(1)}`; });
  console.log(`  open: ${pop}; ${rowsOpen}`);
  await page.keyboard.press('Escape'); await wait(300);
  await page.context().close();
}
await b.close();
