import { launch, open } from './lib.mjs';
const b = await launch();
const observe = (page, ms) => page.evaluate(ms => new Promise(res => {
  const body = document.querySelector('.wl-details-body'); const log = [];
  const rd = () => body.dataset.compact + '/' + body.querySelectorAll('[data-overflow-hidden]').length;
  const t0 = performance.now(); const start = rd();
  const mo = new MutationObserver(() => log.push([Math.round(performance.now() - t0), rd()]));
  mo.observe(body, { attributes: true, subtree: true, attributeFilter: ['data-compact', 'data-overflow-hidden', 'data-overflow'] });
  setTimeout(() => { mo.disconnect(); res({ start, end: rd(), changes: log }); }, ms);
}), ms);
const bad = [];
for (const theme of ['light', 'dark']) {
  const page = await open(b, { width: 440, theme, dpr: 1 });
  for (const dir of ['narrowing', 'widening']) {
    const ws = []; for (let w = 440; w >= 340; w -= 2) ws.push(w);
    if (dir === 'widening') ws.reverse();
    const rows = [];
    for (const w of ws) {
      await page.setViewportSize({ width: w, height: 800 });
      const r = await observe(page, 2500);
      rows.push({ w, ...r });
      const late = r.changes.filter(c => c[0] > 600);
      if (late.length) bad.push(`${theme} ${dir} ${w}px late changes ${JSON.stringify(r.changes)}`);
    }
    const trans = []; let prev = null;
    for (const r of rows) { if (prev !== null && r.end !== prev) trans.push(`${r.w}px:${prev}->${r.end}`); prev = r.end; }
    console.log(`${theme} ${dir}: ${rows.length} widths x 2.5s, total mutations=${rows.reduce((a, r) => a + r.changes.length, 0)}, level/hidden transitions: ${trans.join('  ')}`);
    console.log('  widths with >1 mutation in the 2.5s window:', rows.filter(r => r.changes.length > 1).map(r => r.w + ':' + JSON.stringify(r.changes)).join(' | ') || 'none');
  }
  await page.context().close();
}
for (const theme of ['light', 'dark']) for (const w of [350, 351, 352, 414]) {
  const page = await open(b, { width: w, theme, dpr: 1 });
  const r = await observe(page, 5000);
  console.log(`fresh ${theme} ${w}px: level/hidden=${r.end}, mutations during 5s after settle: ${r.changes.length} ${JSON.stringify(r.changes)}`);
  if (r.changes.length) bad.push(`fresh ${theme} ${w}`);
  await page.context().close();
}
console.log(bad.length ? 'INSTABILITY:\n' + bad.join('\n') : 'RESULT: no level change after settling at any sampled width');
await b.close();
