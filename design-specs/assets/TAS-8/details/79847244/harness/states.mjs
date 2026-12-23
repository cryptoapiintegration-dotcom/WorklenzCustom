import { launch, open, wait, park, level } from './lib.mjs';
const b = await launch();
const HOST = '.ant-select, .ant-picker, button';
const rects = page => page.evaluate(HOST => {
  const bar = document.querySelector('.wl-task-details--summary');
  const chips = [...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')].filter(c => c.getClientRects().length).map(c => {
    const el = c.querySelector(HOST) ?? c; const r = el.getBoundingClientRect();
    return { f: c.dataset.detailsField, l: r.left, r: r.right };
  }).sort((a, b) => a.l - b.l);
  return chips;
}, HOST);
const gaps = c => c.slice(1).map((x, i) => Math.round((x.l - c[i].r) * 100) / 100);
const sig = c => c.map(x => `${x.f}:${x.l.toFixed(1)}-${x.r.toFixed(1)}`).join(' ');
const popupSel = '.ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-picker-dropdown:not(.ant-picker-dropdown-hidden), .ant-dropdown:not(.ant-dropdown-hidden)';
const THEMES = (process.env.THEMES ?? 'light,dark').split(','); const WID = (process.env.WIDTHS ?? '720,360,320').split(',').map(Number);
const ONLY_OPEN = process.env.ONLY_OPEN === '1';
for (const theme of THEMES) for (const w of WID) {
  const page = await open(b, { width: w, theme, dpr: 1 }); await park(page);
  const lv = await level(page); const base = await rects(page); const g = gaps(base);
  console.log(`\n[${theme} ${w}px] level=${lv.compact}${lv.overflow ? ' +' + lv.more : ''} chips=${base.length} min-gap=${Math.min(...g)}px overlaps=${g.filter(x => x < 0).length}`);
  // Tab order, rings
  const seen = []; if (!ONLY_OPEN) await page.focus('.wl-details-toggle');
  for (let i = 0; i < (ONLY_OPEN ? 0 : 12); i++) {
    await page.keyboard.press('Tab'); await wait(120);
    const info = await page.evaluate(HOST => {
      const e = document.activeElement; if (e === document.body) return { body: true };
      const chip = e.closest('.wl-details-field'); const host = e.closest(HOST) ?? e; const hs = getComputedStyle(host), es = getComputedStyle(e);
      const r = host.getBoundingClientRect(); const ring = o => `${o.outlineStyle} ${o.outlineWidth} +${o.outlineOffset} ${o.outlineColor}${o.boxShadow !== 'none' ? ' shadow' : ''}`;
      return { f: chip?.dataset.detailsField ?? (e.classList.contains('wl-details-toggle') ? 'toggle' : e.tagName), host: ring(hs), el: ring(es), l: r.left, r: r.right, vis: r.width > 0 && !!e.closest('.wl-task-details--summary') };
    }, HOST);
    if (info.body) { seen.push('<body>'); break; }
    seen.push(info);
  }
  const bar = seen.filter(s => typeof s !== 'string' && s.vis);
  const order = []; for (const s of bar) if (!order.length || order[order.length - 1] !== s.f) order.push(s.f);
  console.log(`  Tab order in bar: ${order.join(' > ')}  (${seen.filter(s => s === '<body>').length ? 'then leaves to <body>' : ''})`);
  const seenRing = {}; for (const s of bar) seenRing[s.f] = `host[${s.host}] input[${s.el}]`;
  for (const [f, v] of Object.entries(seenRing)) console.log(`    ring ${f}: ${v}`);
  // ring of 2px+1px offset: needs gap >= 0 between neighbours' boxes? (ring spills 3px outside each box)
  console.log(`  ring spill 3px vs gaps: min-gap ${Math.min(...g)}px => neighbour rings overlap only if gap < 6px: ${g.filter(x => x < 6).length ? 'YES ' + JSON.stringify(g) : 'no'}`);
  // Open states
  for (const f of ['priority', 'phase', 'dueDate', 'labels']) {
    const chip = page.locator(`.wl-task-details--summary .wl-details-field[data-details-field="${f}"][data-details-set="true"]`).first();
    const host = chip.locator('.ant-select.wl-chip-select, .ant-picker.wl-chip-picker, button.wl-chip').first();
    if (!(await host.count()) || !(await host.isVisible())) { console.log(`  open ${f}: no chip`); continue; }
    const wBefore = (await host.boundingBox()).width;
    await host.click(); await wait(500);
    const isOpen = await page.evaluate(s => !!document.querySelector(s), popupSel);
    const lv2 = await level(page); const s2 = await rects(page); const g2 = gaps(s2);
    const popup = await page.evaluate(s => { const p = document.querySelector(s); if (!p) return null; const r = p.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, vw: innerWidth }; }, popupSel);
    const barB = await page.evaluate(() => document.querySelector('.wl-task-details--summary').getBoundingClientRect().bottom);
    const wAfter = (await host.boundingBox()).width;
    console.log(`  open ${f} (${wBefore.toFixed(1)}px chip): popup=${isOpen} level ${lv.compact}->${lv2.compact} chips-moved=${sig(s2) !== sig(base)} width ${wBefore.toFixed(1)}->${wAfter.toFixed(1)} overlaps=${g2.filter(x => x < 0).length} popup-below-bar=${popup ? popup.t >= barB - 0.5 : 'n/a'} popup-in-viewport=${popup ? popup.l >= -0.5 && popup.r <= popup.vw + 0.5 : 'n/a'}`);
    await page.keyboard.press('Escape'); await wait(400);
    const closed = await page.evaluate(s => !document.querySelector(s), popupSel);
    const act = await page.evaluate(() => document.activeElement?.closest('.wl-details-field')?.dataset.detailsField ?? document.activeElement?.tagName);
    console.log(`     Esc: popup closed=${closed} focus returns to=${act}`);
    await page.mouse.click(5, 700); await wait(150);
  }
  await page.context().close();
}
await b.close();
