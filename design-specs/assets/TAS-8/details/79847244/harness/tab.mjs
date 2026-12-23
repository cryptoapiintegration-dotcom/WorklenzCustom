import { launch, open, wait, park } from './lib.mjs';
const b = await launch();
const page = await open(b, { width: 720, theme: 'light', dpr: 1 }); await park(page);
console.log(await page.evaluate(() => { const bar = document.querySelector('.wl-task-details--summary'); const body = document.querySelector('.wl-details-body'); return { barParent: bar.parentElement.className, bodyChildren: [...body.children].map(c => c.className + ' ' + c.tagName + ' disp=' + getComputedStyle(c).display + ' h=' + Math.round(c.getBoundingClientRect().height)) }; }));
await page.focus('.wl-details-toggle');
for (let i = 0; i < 16; i++) {
  await page.keyboard.press('Tab'); await wait(100);
  console.log(i, await page.evaluate(() => { const e = document.activeElement; if (e === document.body) return 'BODY'; const r = e.getBoundingClientRect(); const f = e.closest('[data-details-field]'); return `${e.tagName}.${(e.className + '').slice(0, 40)} field=${f?.dataset.detailsField} inBar=${!!e.closest('.wl-task-details--summary')} rect=${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} label=${e.getAttribute('aria-label')}`; }));
}
await b.close();
