import { launch, openScenario } from '/workspace/repo/design-specs/assets/TAS-8/details/c683a777/harness/lib.mjs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const b = await launch();
for (const vw of [414, 410, 420]) for (const theme of ['light','dark']) {
const p = await openScenario(b, { scenario: 'allset', width: vw, height: 780, theme, dpr: 3 });
await p.waitForSelector('.wl-details-toggle'); await wait(1000); await p.mouse.move(1,1);
const seq=[];
for (let i=0;i<30;i++){ seq.push(await p.evaluate(() => { const e = document.querySelector('.wl-details-body'); return e.dataset.compact + ':' + [...document.querySelectorAll('.wl-details-field[data-details-set="true"]')].map(f=>Math.round(f.getBoundingClientRect().width)).join('/'); })); await wait(200); }
console.log(vw, theme, seq.filter((v,i)=>i===0||v!==seq[i-1]).join(' -> '));
await p.close(); }
await b.close();
