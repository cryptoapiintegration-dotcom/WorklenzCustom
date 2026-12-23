import { launch, open, wait, park } from './lib.mjs';
const OUT = process.argv[2];
const b = await launch();
const shotBody = async (page, path) => { const box = await page.evaluate(() => { const r = document.querySelector('#harness-drawer').getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(Math.min(innerHeight, r.bottom + 8)) }; }); await page.screenshot({ path, clip: box }); };
for (const theme of ['light', 'dark']) for (const w of [720, 360, 320]) {
  // collapsed (2x) + 4x chip close-up
  let page = await open(b, { width: w, theme, dpr: 2, height: 420 }); await park(page);
  await shotBody(page, `${OUT}/a-collapsed-${w}-${theme}.png`);
  await page.context().close();
  page = await open(b, { width: w, theme, dpr: 4, height: 200 }); await park(page);
  const bar = await page.$('.wl-task-details--summary'); await bar.screenshot({ path: `${OUT}/c-chips-closeup-${w}-${theme}.png` });
  await page.context().close();
  // expanded (2x)
  page = await open(b, { width: w, theme, dpr: 2, height: 560 }); await page.click('.wl-details-toggle'); await wait(700); await park(page);
  await shotBody(page, `${OUT}/b-expanded-${w}-${theme}.png`);
  await page.context().close();
}
// defect evidence
for (const [name, end] of [['may28', '2026-05-28'], ['jan11', '2026-01-11']]) for (const theme of ['light', 'dark']) {
  const page = await open(b, { width: 720, theme, dpr: 4, height: 200, query: `end=${end}` }); await park(page);
  const bar = await page.$('.wl-task-details--summary'); await bar.screenshot({ path: `${OUT}/x-due-date-${name}-720-${theme}.png` });
  await page.context().close();
}
for (const w of [360, 320]) {
  const page = await open(b, { width: w, theme: 'light', dpr: 2, height: 560 }); await park(page);
  await page.locator('.wl-task-details--summary .wl-details-field[data-details-field="dueDate"] .ant-picker').click(); await wait(700);
  await page.screenshot({ path: `${OUT}/x-due-date-popup-clipped-${w}-light.png` });
  await page.context().close();
}
await b.close();
