import { launch } from './lib.mjs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const b = await launch();
for (const theme of ['light','dark']) for (const s of ['home','planner','reporting','analytics']) {
  const p = await b.newPage(); await p.setViewport({ width: 720, height: 700, deviceScaleFactor: 2 });
  await p.goto(`http://127.0.0.1:5173/e2e/surfaces-harness.html?surface=${s}&theme=${theme}&collapsed=1`, { waitUntil: 'load', timeout: 180000 }); await wait(1200);
  console.log(theme, s, JSON.stringify(await p.evaluate(() => {
    const icons = [...document.querySelectorAll('.wl-nav-item.is-collapsed .wl-nav-item__icon')];
    return icons.map(ic => { let rail = ic; while (rail && Math.abs(rail.getBoundingClientRect().width - 52) > 0.6) rail = rail.parentElement; const r = ic.getBoundingClientRect(); const rr = rail && rail.getBoundingClientRect(); return rr ? { railW: rr.width, dx: Math.round(((r.left + r.right) / 2 - (rr.left + rr.right) / 2) * 100) / 100 } : { noRail: r.width }; });
  })));
  await p.close();
}
await b.close();
