import { launch, open, wait } from './lib.mjs';
const b = await launch();
const cases = [['en','2026-05-28'],['en','2025-04-28'],['de','2025-09-11'],['de','2026-09-11'],['fr','2026-07-23'],['pl','2025-08-28'],['zh_cn','2025-10-28'],['zh_cn','2026-10-28'],['en','2026-01-11']];
for (const theme of ['light','dark']) for (const [lng,d] of cases) {
  const page = await open(b, { width: 1280, theme, dpr: 4, height: 300, query: `lang=${lng}&end_date=${d}` }); await wait(500);
  const r = await page.evaluate(() => { const p=[...document.querySelectorAll('[data-details-field="dueDate"] .ant-picker')].find(e=>e.getClientRects().length); const i=p.querySelector('input'); return { v:i.value, chip:+p.getBoundingClientRect().width.toFixed(2), client:i.clientWidth, scroll:i.scrollWidth }; });
  console.log(`${theme} fresh ${lng} ${d}: ${r.v} chip=${r.chip} clip=${r.scroll>r.client}`);
  await page.context().close();
}
await b.close();
