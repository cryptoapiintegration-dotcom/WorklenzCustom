import { launch, open, wait } from './lib.mjs';
const b = await launch();
const widths = (process.env.WIDTHS ?? '340,360,380,400,410,420,430,440,480,540').split(',').map(Number);
for (const lng of (process.env.LANGS ?? 'de,fr,pl,zh_cn,en').split(',')) for (const w of widths) {
  const page = await open(b, { width: w, theme: 'light', dpr: 1, height: 600, query: `lang=${lng}` }); await wait(900);
  const r = await page.evaluate(() => { const bar=document.querySelector('.wl-task-details--summary'); const body=document.querySelector('.wl-details-body'); const br=bar.getBoundingClientRect(); const chips=[...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')].filter(c=>c.getClientRects().length).map(c=>{const e=(c.querySelector('.ant-select, .ant-picker, button')??c);const r=e.getBoundingClientRect();return {f:c.dataset.detailsField,l:r.left,r:r.right}}); const maxR=Math.max(...chips.map(c=>c.r)); const toggle=document.querySelector('.wl-details-toggle')?.getBoundingClientRect(); return { lv:body.dataset.compact, more:body.dataset.overflow, scroll:bar.scrollWidth, client:bar.clientWidth, barL:br.left, barR:br.right, maxR, toggleR: toggle?.right, vw: innerWidth, hidden: body.querySelectorAll('[data-overflow-hidden]').length }; });
  const ov = r.scroll - r.client;
  console.log(`${lng} ${w}px L${r.lv}${r.more==='true'?'+':''} hidden=${r.hidden} scroll-client=${ov} chipsRight=${r.maxR.toFixed(1)} barRight=${r.barR.toFixed(1)} ${ov>0.5?'<<< OVERFLOW':''}`);
  await page.context().close();
}
await b.close();
