import { launch, open, park } from './lib.mjs';
const b = await launch();
for (const theme of ['light','dark']) {
const page = await open(b, { width: 720, theme, dpr: 1 }); await park(page);
console.log(theme, await page.evaluate(() => ['priority','phase','dueDate','dueTime','labels','billable'].map(f => { const c = document.querySelector(`.wl-task-details--summary [data-details-field="${f}"]`); const e = c.querySelector('.ant-select-selector') ?? c.querySelector('.ant-picker') ?? c.querySelector('button'); const s = getComputedStyle(e); return `${f}: bg=${s.backgroundColor} border=${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`; }).join('\n  ')));
await page.context().close(); }
await b.close();
