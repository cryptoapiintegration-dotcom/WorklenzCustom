import { launch, open, wait, park } from './lib.mjs';
const b = await launch();
for (const w of [1280, 420, 360, 320]) {
  const page = await open(b, { width: w, theme: 'light', dpr: 1 }); await park(page);
  const chips = await page.evaluate(() => [...document.querySelectorAll('.wl-task-details--summary .wl-details-field[data-details-set="true"]')].filter(c=>c.getClientRects().length).map(c => { const r = (c.querySelector('.ant-select, .ant-picker, button') ?? c).getBoundingClientRect(); return `${c.dataset.detailsField}:${r.left.toFixed(1)}-${r.right.toFixed(1)}`; }).join(' '));
  console.log(w, chips);
  await page.locator('.wl-task-details--summary .wl-details-field[data-details-field="dueDate"] .ant-picker').click(); await wait(600);
  console.log('  due popup', await page.evaluate(() => { const p = document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'); const r = p.getBoundingClientRect(); const pn = p.querySelector('.ant-picker-panel-container')?.getBoundingClientRect(); return `dropdown ${r.left.toFixed(1)}..${r.right.toFixed(1)} panel ${pn?.left.toFixed(1)}..${pn?.right.toFixed(1)} vw=${innerWidth}`; }));
  await page.context().close();
}
await b.close();
