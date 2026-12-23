import { launch, open, wait, park } from './lib.mjs';
const b = await launch(); let bad = 0;
const WID = (process.env.WIDTHS ?? '720,540,420,360,320').split(',').map(Number);
for (const theme of ['light','dark']) for (const w of WID) {
  const page = await open(b, { width: w, theme, dpr: 1, height: 700 }); await park(page);
  const row = [];
  for (const f of ['dueDate','dueTime']) {
    const host = page.locator(`.wl-task-details--summary .wl-details-field[data-details-field="${f}"][data-details-set="true"] .ant-picker`).first();
    if (!(await host.isVisible())) { row.push(`${f}: not visible`); continue; }
    const hb = await host.boundingBox();
    await host.click(); await wait(700);
    const r = await page.evaluate(() => { const d=document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'); if(!d) return null; const a=d.getBoundingClientRect(); const pn=d.querySelector('.ant-picker-panel-container, .ant-picker-panel')?.getBoundingClientRect(); const els=[...d.querySelectorAll('.ant-picker-content th, .ant-picker-time-panel-column, .ant-picker-footer')].map(e=>e.getBoundingClientRect()); return { dl:a.left, dr:a.right, dt:a.top, db:a.bottom, pl:pn?.left, pr:pn?.right, vw:innerWidth, vh:innerHeight, cl:Math.min(...els.map(e=>e.left)), cr:Math.max(...els.map(e=>e.right)) }; });
    if (!r) { bad++; row.push(`${f}: NO POPUP`); }
    else { const inside = r.pl>=-0.5 && r.pr<=r.vw+0.5 && r.cl>=-0.5 && r.cr<=r.vw+0.5; if(!inside) bad++; row.push(`${f}: panel ${r.pl.toFixed(0)}..${r.pr.toFixed(0)} content ${r.cl.toFixed(0)}..${r.cr.toFixed(0)} top ${r.dt.toFixed(0)} (chip ${hb.x.toFixed(0)}..${(hb.x+hb.width).toFixed(0)}) vw=${r.vw} ${inside?'IN':'OUT'}`); }
    await page.screenshot({ path: `/workspace/qa/shots/popup-${f}-${w}-${theme}.png` }).catch(()=>{});
    await page.keyboard.press('Escape'); await wait(400); await page.mouse.click(5, 650); await wait(200);
  }
  console.log(`${theme} ${w}px | ${row.join(' | ')}`);
  await page.context().close();
}
console.log(`popup failures: ${bad}`);
await b.close();
