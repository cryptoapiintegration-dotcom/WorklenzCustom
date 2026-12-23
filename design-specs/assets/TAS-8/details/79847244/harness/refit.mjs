import { launch, open, wait, level } from './lib.mjs';
const widths = (process.env.WIDTHS ?? '340,360,380,400,420,440').split(',').map(Number);
const theme = process.env.THEME ?? 'light';
const L = n => [{ id:'l1', name:n, color_code:'#1677ff' },{ id:'l2', name:'Design', color_code:'#722ed1' },{ id:'l3', name:'Bug', color_code:'#f5222d' },{ id:'l4', name:'Urgent', color_code:'#fa8c16' }];
const steps = [
  ['Priority High->Low', p => p.evaluate(() => window.__patchTask({ priority_id: 'p-low' }))],
  ['Priority Low->High', p => p.evaluate(() => window.__patchTask({ priority_id: 'p-high' }))],
  ['Label "Frontend"->"UI"', p => p.evaluate(l => window.__patchTask({ labels: l }), L('UI'))],
  ['Label "UI"->"Frontend engineering team"', p => p.evaluate(l => window.__patchTask({ labels: l }), L('Frontend engineering team'))],
  ['Label back to "Frontend"', p => p.evaluate(l => window.__patchTask({ labels: l }), L('Frontend'))],
  ['Locale en->de', p => p.evaluate(() => window.__setLang('de'))],
  ['Locale de->zh_cn', p => p.evaluate(() => window.__setLang('zh_cn'))],
  ['Locale zh_cn->fr', p => p.evaluate(() => window.__setLang('fr'))],
  ['Locale fr->en', p => p.evaluate(() => window.__setLang('en'))],
  ['Priority High->Low + label "UI" together', async p => { await p.evaluate(l => window.__patchTask({ priority_id: 'p-low', labels: l }), L('UI')); }],
  ['Priority Low->High + label "Frontend" together', async p => { await p.evaluate(l => window.__patchTask({ priority_id: 'p-high', labels: l }), L('Frontend')); }],
];
const state = page => page.evaluate(() => { const b=document.querySelector('.wl-details-body'); const bar=document.querySelector('.wl-task-details--summary'); const chips=[...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')].filter(c=>c.getClientRects().length).map(c=>{const r=(c.querySelector('.ant-select, .ant-picker, button')??c).getBoundingClientRect();return [r.left,r.right]}).sort((a,b)=>a[0]-b[0]); const ov=chips.slice(1).filter((c,i)=>c[0]<chips[i][1]-0.01).length; return { lv:Number(b.dataset.compact), more:b.dataset.overflow==='true'?b.querySelector('.wl-details-more')?.textContent:'', hid:b.querySelectorAll('[data-overflow-hidden]').length, scrollOver: bar.scrollWidth>bar.clientWidth+0.5, overlaps:ov, right:Math.max(...chips.map(c=>c[1])), barR:bar.getBoundingClientRect().right }; });
const key = s => `L${s.lv}${s.more?'+'+s.more:''}/h${s.hid}`;
const b = await launch(); let fails = 0, total = 0;
for (const w of widths) {
  const page = await open(b, { width: w, theme, dpr: 1, height: 600 });
  await wait(600);
  const s0 = await state(page); console.log(`\n[${theme} ${w}px] start ${key(s0)}`);
  for (const [name, fn] of steps) {
    await fn(page); await wait(900);
    const after = await state(page);
    // reference: nudge the width (resize) and come back -> a fresh fit of the same text
    await page.setViewportSize({ width: w + 5, height: 600 }); await wait(500); await page.setViewportSize({ width: w, height: 600 }); await wait(900);
    const fresh = await state(page);
    total++;
    const ok = key(after) === key(fresh) && !after.scrollOver && after.overlaps === 0;
    if (!ok) fails++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(48)} no-resize=${key(after)}  after-resize-nudge=${key(fresh)} overlaps=${after.overlaps} barOverflow=${after.scrollOver}`);
  }
  await page.context().close();
}
console.log(`\nre-fit checks: ${total}, mismatches: ${fails}`);
await b.close();
