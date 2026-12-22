import { launch, openScenario } from './lib.mjs';
import { tag, ink, boxOff } from './probe.mjs';
import { writeFileSync } from 'node:fs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const WIDTHS = (process.env.WIDTHS || '720,560,414,360,320').split(',').map(Number);
const THEMES = (process.env.THEMES || 'light,dark').split(',');
const DPR = 3;
const SPEC = `(document) => {
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const out = [];
  document.querySelectorAll('.wl-task-details--summary .wl-details-field[data-details-set="true"]').forEach(f => {
    const field = f.dataset.detailsField;
    const glyphs = [...f.querySelectorAll('svg, .wl-chip__dot, .ant-avatar-group')].filter(g => vis(g) && !g.closest('.ant-select-arrow, .ant-select-clear, .ant-input-number-handler-wrap, .ant-input-number-handler') && !(g.tagName === 'svg' && g.closest('.ant-avatar-group')));
    if (!glyphs.length) return;
    // one glyph set per chip: the host is the 24px-high ancestor of the first glyph
    let host = glyphs[0].parentElement;
    while (host && host !== f) { const r = host.getBoundingClientRect(); if (Math.abs(r.height - 24) < 0.6 && r.width >= 20) break; host = host.parentElement; }
    if (!host || host === f) return;
    const hr = host.getBoundingClientRect();
    out.push({ name: field, label: field + ' w=' + Math.round(hr.width * 10) / 10, host, glyphs: glyphs.filter(g => host.contains(g)) });
  });
  const tg = document.querySelector('.wl-details-toggle .wl-details-toggle__chevron');
  if (tg && vis(tg)) out.push({ name: 'details-toggle-chevron', label: 'toggle', host: tg.closest('.wl-details-toggle'), glyphs: [tg] });
  const more = document.querySelector('.wl-details-more');
  if (more && vis(more)) out.push({ name: 'more(+N)', label: more.textContent, host: more, glyphs: [more], mode: 't' });
  return out;
}`;
const b = await launch();
const rows = [];
for (const theme of THEMES) for (const vw of WIDTHS) {
  const page = await openScenario(b, { scenario: 'allset', width: vw, height: 780, theme, dpr: DPR });
  await page.waitForSelector('.wl-details-toggle'); await wait(1500); await page.mouse.move(1, 1); { let last='', n=0; for (let i=0;i<40 && n<4;i++){ await wait(400); const c=await page.evaluate(()=>{const e=document.querySelector('.wl-details-body');return e.dataset.compact+'/'+[...document.querySelectorAll('.wl-details-field[data-details-set="true"]')].map(f=>Math.round(f.getBoundingClientRect().width)).join(',')}); if(c===last)n++; else {n=0;last=c;} } }
  const meta = await page.evaluate(() => { const e = document.querySelector('.wl-details-body'); return { c: e?.dataset.compact, o: e?.dataset.overflow }; });
  const items = await tag(page, SPEC);
  for (const it of items) {
    const k = await ink(page, it, DPR);
    rows.push({ theme, vw, compact: meta.c, overflow: meta.o, name: it.name, label: it.label, hostW: it.host.w, hostH: it.host.h, ...boxOff(it), ...(k || { inkMissing: true }) });
  }
  await page.close();
}
await b.close();
writeFileSync(process.env.OUT || '/workspace/tools/chips-out.json', JSON.stringify(rows, null, 1));
const f = v => v === undefined ? '  -  ' : (v >= 0 ? ' ' : '') + v.toFixed(2);
console.log('theme vw  cmp name                      hostW  boxDx boxDy | inkDx inkDy | cenDx cenDy | gapL gapR gapT gapB');
for (const r of rows) console.log(`${r.theme.padEnd(5)} ${String(r.vw).padEnd(4)} ${r.compact}${r.overflow?'+':' '}  ${r.name.padEnd(22)} ${String(r.hostW).padStart(6)}  ${f(r.boxDx)} ${f(r.boxDy)} | ${f(r.inkDx)} ${f(r.inkDy)} | ${f(r.cenDx)} ${f(r.cenDy)} | ${f(r.gapL)} ${f(r.gapR)} ${f(r.gapT)} ${f(r.gapB)}`);
