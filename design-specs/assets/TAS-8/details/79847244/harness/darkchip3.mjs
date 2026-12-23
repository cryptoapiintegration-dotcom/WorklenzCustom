import { launch, open, park } from './lib.mjs';
const b = await launch();
for (const theme of ['light','dark']) {
  const page = await open(b, { width: 720, theme, dpr: 1, height: 500 }); await park(page);
  console.log(theme, await page.evaluate(() => ['priority','phase','labels','dueDate','dueTime','billable'].map(f => { const c=document.querySelector(`.wl-task-details--summary [data-details-field="${f}"]`); const els=[c.querySelector('.ant-select'),c.querySelector('.ant-select-selector'),c.querySelector('.ant-picker'),c.querySelector('button')].filter(Boolean); return f+': '+els.map(e=>{const s=getComputedStyle(e);return `${e.className.split(' ').find(x=>/^ant-(select|picker)(-selector)?$/.test(x))??e.tagName} bg=${s.backgroundColor} border=${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`}).join(' ; '); }).join('\n  ')));
  await page.context().close();
}
await b.close();
