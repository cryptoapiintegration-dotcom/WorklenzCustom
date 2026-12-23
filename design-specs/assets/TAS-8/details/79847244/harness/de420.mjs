import { launch, open, wait } from './lib.mjs';
const b = await launch();
const st = page => page.evaluate(() => { const bar=document.querySelector('.wl-task-details--summary'); const body=document.querySelector('.wl-details-body'); const chips=[...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')].filter(c=>c.getClientRects().length).map(c=>{const e=(c.querySelector('.ant-select, .ant-picker, button')??c);const r=e.getBoundingClientRect();return `${c.dataset.detailsField}:${r.left.toFixed(1)}-${r.right.toFixed(1)}`}); return `L${body.dataset.compact} scroll=${bar.scrollWidth} client=${bar.clientWidth} barR=${bar.getBoundingClientRect().right.toFixed(1)} chips=${chips.join(' ')}`; });
for (const [w, from, to] of [[420,'en','de'],[420,'en','fr'],[420,'en','pl'],[440,'en','de'],[400,'en','de']]) {
  const page = await open(b, { width: w, theme: 'light', dpr: 1, height: 600, query: `lang=${from}` }); await wait(800);
  console.log(`\n${w}px ${from}->${to}\n  before: ${await st(page)}`);
  await page.evaluate(l => window.__setLang(l), to);
  for (const t of [300, 1500]) { await wait(t); console.log(`  +${t}ms: ${await st(page)}`); }
  await page.setViewportSize({ width: w + 5, height: 600 }); await wait(800); console.log(`  nudge+5: ${await st(page)}`);
  await page.setViewportSize({ width: w, height: 600 }); await wait(900); console.log(`  back   : ${await st(page)}`);
  const f = await open(b, { width: w, theme: 'light', dpr: 1, height: 600, query: `lang=${to}` }); await wait(900); console.log(`  fresh ${to}: ${await st(f)}`);
  await page.context().close(); await f.context().close();
}
await b.close();
