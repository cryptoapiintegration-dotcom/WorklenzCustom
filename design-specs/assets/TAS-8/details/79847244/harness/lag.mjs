import { launch, open, wait } from './lib.mjs';
const b = await launch();
const page = await open(b, { width: 540, theme: 'light', dpr: 1, query: `lang=en&end_date=2025-12-28`, height: 700 });
const snap = () => page.evaluate(() => { const p=[...document.querySelectorAll('[data-details-field="dueDate"] .ant-picker')].find(e=>e.getClientRects().length); const i=p.querySelector('input'); return `${i.value} chip=${p.getBoundingClientRect().width.toFixed(2)} client=${i.clientWidth} scroll=${i.scrollWidth}`; });
for (const d of ['2026-01-23','2025-09-29','2025-08-28','2026-05-28']) {
  await page.evaluate(d => window.__patchTask({ end_date: d }), d);
  const out = []; for (const t of [0,100,220,500,1000,2000]) { await wait(t ? t - (out.t||0) : 0); out.t = t; out.push(`${t}ms: ${await snap()}`); }
  console.log(d); console.log('  ' + out.join('\n  '));
}
await b.close();
