import { launch, openScenario } from './lib.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/workspace/tools/package.json'); const { PNG } = require('pngjs');
const OUT = process.env.OUT; const wait = ms => new Promise(r => setTimeout(r, ms)); const S = 4;
const b = await launch();
for (const theme of ['light', 'dark']) for (const vw of [720, 360, 320]) {
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: 780, theme, dpr: S });
  await p.waitForSelector('.wl-details-toggle'); await wait(1800); await p.mouse.move(1, 1); await wait(300);
  const bb = await p.evaluate(() => { const e = document.querySelector('.wl-details-body').getBoundingClientRect(); const more = !!document.querySelector('.wl-details-more'); return { x: e.x, y: e.y, w: e.width, h: e.height, more }; });
  const png = PNG.sync.read(await p.screenshot({ type: 'png' }));
  const x0 = Math.max(0, Math.floor((bb.x - 4) * S)), y0 = Math.floor((bb.y - 4) * S), w = Math.min(png.width - x0, Math.ceil((bb.w + 8) * S)), h = Math.ceil((bb.h + 8) * S);
  const out = new PNG({ width: w, height: h }); PNG.bitblt(png, out, x0, y0, w, h, 0, 0);
  fs.writeFileSync(`${OUT}/c-chips-closeup-${vw}-${theme}.png`, PNG.sync.write(out));
  console.log(theme, vw, JSON.stringify(bb));
  await p.close();
}
// empty scenario: "+ Add details" button
for (const theme of ['light', 'dark']) { const vw = 360;
  const p = await openScenario(b, { scenario: 'empty', width: vw, height: 780, theme, dpr: S });
  await p.waitForSelector('.wl-details-toggle'); await wait(1800); await p.mouse.move(1, 1); await wait(300);
  console.log('empty', theme, await p.evaluate(() => [...document.querySelectorAll('.wl-details-section button, .wl-details-section [role=button]')].map(e => e.className + '|' + e.textContent.trim() + '|' + JSON.stringify(e.getBoundingClientRect().toJSON()))));
  await p.screenshot({ path: `${OUT}/a-empty-${vw}-${theme}.png` });
  await p.close(); }
await b.close();
