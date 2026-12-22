import { launch, openScenario } from './lib.mjs';
const OUT = '/workspace/evidence/2a93f864';
const b = await launch(); const wait = ms => new Promise(r => setTimeout(r, ms));
for (const theme of ['light', 'dark']) for (const vw of [720, 360, 320]) {
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: vw === 720 ? 900 : 780, theme, dpr: 2 });
  await p.waitForSelector('.wl-details-toggle'); await wait(1800); await p.mouse.move(1, 1); await wait(300);
  await p.screenshot({ path: `${OUT}/a-collapsed-${vw}-${theme}.png` });
  await p.click('.wl-details-toggle'); await wait(1000); await p.mouse.move(1, 1); await wait(300);
  await p.screenshot({ path: `${OUT}/b-expanded-${vw}-${theme}.png` });
  await p.close();
}
await b.close();
