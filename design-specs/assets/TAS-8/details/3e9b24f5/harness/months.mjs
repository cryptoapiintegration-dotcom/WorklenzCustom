import { launch, open, park, wait } from './lib.mjs';
const b = await launch();
const rows = [];
for (const day of ['28', '11']) for (let m = 1; m <= 12; m++) {
  const mm = String(m).padStart(2, '0');
  const page = await open(b, { width: 1280, theme: 'light', query: `end=2026-${mm}-${day}`, dpr: 1 }); await wait(300);
  const r = await page.evaluate(() => { const p = document.querySelector('.wl-task-details--summary [data-details-field="dueDate"] .ant-picker'); const i = p.querySelector('input'); const cv = document.createElement('canvas').getContext('2d'); const cs = getComputedStyle(i); cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return { v: i.value, chip: +p.getBoundingClientRect().width.toFixed(2), input: +i.clientWidth.toFixed(2), textW: +cv.measureText(i.value).width.toFixed(2), over: i.scrollWidth - i.clientWidth, ch: p.style.getPropertyValue('--wl-chip-picker-ch') }; });
  console.log(`${r.v.padEnd(7)} chip=${r.chip} input=${r.input} text=${r.textW} spare=${(r.input - r.textW).toFixed(2)} scrollOverflow=${r.over} ch=${r.ch}`);
  await page.context().close();
}
await b.close();
