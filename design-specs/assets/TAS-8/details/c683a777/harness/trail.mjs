import { launch, openScenario } from '/workspace/repo/design-specs/assets/TAS-8/details/c683a777/harness/lib.mjs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const b = await launch();
for (const theme of ['light','dark']) for (const vw of [720, 560, 360, 320]) {
const p = await openScenario(b, { scenario: 'allset', width: vw, height: 780, theme, dpr: 2 });
await p.waitForSelector('.wl-details-toggle'); await wait(2500); await p.mouse.move(1,1); await wait(500);
const r = await p.evaluate(() => [...document.querySelectorAll('.wl-details-field[data-details-set="true"]')].map(f => {
  const fr = f.getBoundingClientRect(); const name = f.dataset.detailsField;
  const host = f.querySelector('.ant-select, .ant-picker, button, .ant-tag, [role=button]') || f;
  const hr = host.getBoundingClientRect();
  let cr = f.getBoundingClientRect(); // chip box = 24px high ancestor
  let chip = host; while (chip && chip!==f.parentElement) { const q=chip.getBoundingClientRect(); if (Math.abs(q.height-24)<0.6 && q.width>=20) break; chip=chip.parentElement; }
  const c = chip.getBoundingClientRect();
  // content: all visible svg + text nodes
  let L=1e9,R=-1e9; const add=(q)=>{ if(q.width>0&&q.height>0){L=Math.min(L,q.left);R=Math.max(R,q.right);} };
  chip.querySelectorAll('svg, .wl-chip__dot, .ant-avatar').forEach(e=>{ if (getComputedStyle(e).visibility!=='hidden' && +getComputedStyle(e).opacity>0.05) add(e.getBoundingClientRect());});
  const w=document.createTreeWalker(chip,NodeFilter.SHOW_TEXT); let n; while(n=w.nextNode()){ if(!n.textContent.trim())continue; const rg=document.createRange(); rg.selectNodeContents(n); add(rg.getBoundingClientRect()); }
  const arrow = chip.querySelector('.ant-select-arrow'); const ar = arrow ? arrow.getBoundingClientRect() : null;
  const cs = getComputedStyle(chip); const sel = chip.querySelector('.ant-select-selector'); const ss = sel?getComputedStyle(sel):null;
  return { name, w: Math.round(c.width*100)/100, lead: Math.round((L-c.left)*100)/100, trail: Math.round((c.right-R)*100)/100, arrowShown: arrow ? [Math.round((c.right-ar.right)*100)/100, getComputedStyle(arrow).opacity, ar.width] : null, selPad: ss ? ss.paddingLeft+'/'+ss.paddingRight : null };
}));
console.log(theme, vw, 'compact', await p.evaluate(()=>document.querySelector('.wl-details-body').dataset.compact));
for (const x of r) console.log('  ', x.name.padEnd(11), 'w', String(x.w).padStart(7), 'lead', String(x.lead).padStart(6), 'trail', String(x.trail).padStart(6), x.arrowShown ? 'arrow '+JSON.stringify(x.arrowShown):'', x.selPad||'');
await p.close(); }
await b.close();
