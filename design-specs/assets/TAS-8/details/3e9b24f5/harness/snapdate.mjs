import { launch, open, wait, park } from './lib.mjs';
const b = await launch();
let i = 0;
for (const end of ['2026-12-24', '2026-05-28', '2026-01-11', '2026-07-23']) {
  const page = await open(b, { width: 720, theme: 'light', query: `end=${end}`, dpr: 4 }); await park(page);
  const info = await page.evaluate(() => { const p = document.querySelector('.wl-task-details--summary [data-details-field="dueDate"] .ant-picker'); const inp = p.querySelector('input'); const cs = getComputedStyle(inp); return { style: p.getAttribute('style'), inputW: inp.getBoundingClientRect().width, textAlign: cs.textAlign, pad: cs.padding, font: cs.fontFamily.slice(0, 40), fnum: cs.fontVariantNumeric, ls: cs.letterSpacing, fs: cs.fontSize, pickerW: p.getBoundingClientRect().width }; });
  console.log(end, JSON.stringify(info));
  const el = await page.$('.wl-task-details--summary [data-details-field="dueDate"] .ant-picker');
  await el.screenshot({ path: `/workspace/.tmp/date-${end}.png` });
  await page.context().close();
}
await b.close();
