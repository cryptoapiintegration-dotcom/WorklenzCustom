import { launch, open, park, wait } from './lib.mjs';
const b = await launch(); let bad = 0;
const sample = (page, f) => page.evaluate(f => { const c=document.querySelector(`.wl-task-details--summary [data-details-field="${f}"]`); const e=c.querySelector('.ant-select-selector')??c.querySelector('.ant-picker')??c.querySelector('button'); const s=getComputedStyle(e); return `${s.backgroundColor}|${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`; }, f);
for (const theme of ['light','dark']) for (const w of [720,420,320]) {
  const page = await open(b, { width: w, theme, dpr: 1, height: 600 }); await park(page);
  const out = [];
  for (const f of ['priority','phase','dueDate','dueTime','labels']) {
    const vis = await page.locator(`.wl-task-details--summary [data-details-field="${f}"][data-details-set="true"]`).first().isVisible();
    if (!vis) { out.push(`${f}: hidden at this level`); continue; }
    out.push(`${f}: ${await sample(page, f)}`);
  }
  const ref = out.find(o=>o.startsWith('priority')).split(': ')[1];
  for (const o of [...out]) { if (o.includes('hidden')) continue; if (o.split(': ')[1] !== ref) { bad++; out.push('  MISMATCH vs priority: ' + o); } }
  console.log(`[${theme} ${w}px]\n  ` + out.join('\n  '));
  // hover + open states for due chips
  for (const f of ['dueDate','dueTime']) {
    const host = page.locator(`.wl-task-details--summary [data-details-field="${f}"][data-details-set="true"] .ant-picker`).first();
    if (!(await host.isVisible())) continue;
    await host.hover(); await wait(300); const hov = await sample(page, f);
    await host.click(); await wait(500); const opn = await sample(page, f);
    await page.keyboard.press('Escape'); await wait(300); await page.mouse.click(5, 560); await wait(200);
    console.log(`  ${f} hover: ${hov}\n  ${f} open : ${opn}`);
  }
  await page.context().close();
}
console.log('dark-chip mismatches vs Priority at rest: ' + bad);
await b.close();
