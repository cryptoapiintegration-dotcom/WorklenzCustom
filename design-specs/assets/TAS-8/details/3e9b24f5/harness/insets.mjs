import { launch, open, ink, level, park, wait, FIELDS } from './lib.mjs';
const widths = (process.env.WIDTHS ?? '1280,1024,720,540,480,420,400,380,360,340,320,240').split(',').map(Number);
const themes = (process.env.THEMES ?? 'light,dark').split(',');
const query = process.env.QUERY ?? '';
const b = await launch();
for (const theme of themes) {
  const page = await open(b, { width: widths[0], theme, query });
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 800 }); await wait(900); await park(page);
    const lv = await level(page);
    console.log(`${theme} ${w}px level=${lv.compact}${lv.overflow ? ' +' + lv.more : ''}`);
    for (const f of Object.keys(FIELDS)) {
      const r = await ink(page, f);
      if (!r) { console.log(`   ${f.padEnd(9)} (not visible)`); continue; }
      console.log(`   ${f.padEnd(9)} w=${String(r.w).padStart(6)} lead=${String(r.lead).padStart(5)} trail=${String(r.trail).padStart(5)} diff=${String(Math.round((r.trail - r.lead) * 100) / 100).padStart(5)} ${r.w > 24.5 ? 'TEXT' : 'icon'} top=${r.top} bottom=${r.bottom}`);
    }
  }
  await page.context().close();
}
await b.close();
