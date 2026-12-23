import { launch, wait, BASE } from './lib.mjs';
const widths = (process.env.WIDTHS ?? '').split(',').map(Number);
const theme = process.env.THEME ?? 'light';
const LONG = 'Frontend engineering team';
const S = { A:'lang=en&prio=p-high&lab1=Frontend', B:'lang=en&prio=p-low&lab1=Frontend', C:'lang=en&prio=p-high&lab1=UI', D:`lang=en&prio=p-high&lab1=${encodeURIComponent(LONG)}`, E:'lang=de&prio=p-high&lab1=Frontend', F:'lang=fr&prio=p-high&lab1=Frontend', G:'lang=zh_cn&prio=p-high&lab1=Frontend' };
const L = n => [{ id:'l1', name:n, color_code:'#1677ff' },{ id:'l2', name:'Design', color_code:'#722ed1' },{ id:'l3', name:'Bug', color_code:'#f5222d' },{ id:'l4', name:'Urgent', color_code:'#fa8c16' }];
const act = { prioLow: p => p.evaluate(() => window.__patchTask({ priority_id:'p-low' })), prioHigh: p => p.evaluate(() => window.__patchTask({ priority_id:'p-high' })), toUI: p => p.evaluate(l => window.__patchTask({ labels:l }), L('UI')), toLong: p => p.evaluate(l => window.__patchTask({ labels:l }), L(LONG)), toEn: p => p.evaluate(() => window.__setLang('en')), toDe: p => p.evaluate(() => window.__setLang('de')), toFr: p => p.evaluate(() => window.__setLang('fr')) };
const T = [['A','B','Priority High->Low','prioLow'],['B','A','Priority Low->High','prioHigh'],['D','C','Label long->"UI"','toUI'],['C','D','Label "UI"->long','toLong'],['E','A','Locale de->en','toEn'],['F','A','Locale fr->en','toEn'],['A','E','Locale en->de','toDe'],['A','F','Locale en->fr','toFr'],['G','A','Locale zh_cn->en','toEn']];
const st = page => page.evaluate(() => { const b=document.querySelector('.wl-details-body'); const bar=document.querySelector('.wl-task-details--summary'); return { lv:Number(b.dataset.compact), more:b.dataset.overflow==='true'?b.querySelector('.wl-details-more')?.textContent:'', over: bar.scrollWidth - bar.clientWidth }; });
const key = s => `L${s.lv}${s.more?'+'+s.more:''}`;
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 400, height: 500 }, deviceScaleFactor: 1 });
async function open(_b, { width, theme, query }) {
  const page = await ctx.newPage(); await page.setViewportSize({ width, height: 500 });
  await page.goto(`${BASE}?scenario=all&theme=${theme}&${query}`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForSelector('.wl-details-field[data-details-set="true"]', { timeout: 200000 });
  await page.evaluate(() => document.fonts.ready); return page;
} let total=0, bad=0, changed=0;
for (const w of widths) {
  const ref = {}; const pages = {};
  for (const k of Object.keys(S)) { const p = await open(b, { width: w, theme, dpr:1, height:500, query:S[k] }); await wait(400); ref[k] = await st(p); await p.close(); }
  console.log(`[${theme} ${w}px] fresh: ` + Object.entries(ref).map(([k,v])=>`${k}=${key(v)}${v.over>0?'(over '+v.over+')':''}`).join(' '));
  for (const [from, to, name, a] of T) {
    const p = await open(b, { width: w, theme, dpr:1, height:500, query:S[from] }); await wait(400);
    const s0 = await st(p); await act[a](p); await wait(900); const s1 = await st(p);
    total++; if (key(s0)!==key(ref[to])) changed++;
    const ok = key(s1)===key(ref[to]) && s1.over<=ref[to].over;
    if (!ok) { bad++; console.log(`   FAIL ${name} ${from}->${to}: start ${key(s0)}, after change (no resize) ${key(s1)} over=${s1.over}, fresh target ${key(ref[to])} over=${ref[to].over}`); }
    else if (key(s0)!==key(ref[to])) console.log(`   ok(level change) ${name}: ${key(s0)} -> ${key(s1)} (fresh ${key(ref[to])})`);
    await p.close();
  }
}
console.log(`DONE ${theme}: transitions=${total}, with level change=${changed}, mismatches=${bad}`);
await b.close();
