import { launch, openScenario } from './lib.mjs';
import { mkdirSync } from 'node:fs';
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const b = await launch();
for (const theme of ['light', 'dark']) for (const vw of [720, 360, 320]) {
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: vw === 720 ? 900 : 780, theme, dpr: 2 });
  await p.waitForSelector('.wl-details-toggle'); await wait(1800); await p.mouse.move(1, 1); await wait(300);
  await p.screenshot({ path: `${OUT}/a-collapsed-${vw}-${theme}.png` });
  // close-up crop of the chip bar at 6x
  const bar = await p.$('.wl-details-body');
  const bb = await bar.boundingBox();
  await p.close();
  const q = await openScenario(b, { scenario: 'allset', width: vw, height: vw === 720 ? 900 : 780, theme, dpr: 6 });
  await q.waitForSelector('.wl-details-toggle'); await wait(1800); await q.mouse.move(1, 1); await wait(300);
  const bb2 = await (await q.$('.wl-details-body')).boundingBox();
  await q.screenshot({ path: `${OUT}/c-chips-closeup-${vw}-${theme}.png`, clip: { x: Math.max(0, bb2.x - 6), y: bb2.y - 6, width: Math.min(vw - Math.max(0, bb2.x - 6), bb2.width + 12), height: bb2.height + 12 } });
  await q.close();
  const p2 = await openScenario(b, { scenario: 'allset', width: vw, height: vw === 720 ? 900 : 780, theme, dpr: 2 });
  await p2.waitForSelector('.wl-details-toggle'); await wait(1800);
  await p2.click('.wl-details-toggle'); await wait(1000); await p2.mouse.move(1, 1); await wait(300);
  await p2.screenshot({ path: `${OUT}/b-expanded-${vw}-${theme}.png` });
  await p2.close();
}
await b.close();
