import { launch, openScenario, SCENARIOS, baseTask, allLabels } from './lib.mjs';
const b = await launch();
const desc = () => document.activeElement && (() => { const a = document.activeElement; const cs = getComputedStyle(a); const f = a.closest('[data-details-field]'); const wrap = a.closest('.ant-select, .ant-picker, button') || a; const ws = getComputedStyle(wrap); return { tag: a.tagName, field: f?.dataset.detailsField || (a.closest('.wl-details-toggle') ? 'toggle' : null), label: (a.getAttribute('aria-label') || '').slice(0, 40), w: Math.round(a.getBoundingClientRect().width), outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, shadow: cs.boxShadow.slice(0, 60), wrapOutline: ws.outlineStyle + ' ' + ws.outlineWidth + ' ' + ws.outlineColor, wrapShadow: ws.boxShadow.slice(0, 60), wrapBorder: ws.borderTopColor + ' ' + ws.borderTopWidth }; })();
for (const vw of [720, 414, 360]) {
  const p = await openScenario(b, { scenario: 'allset', width: vw });
  await p.waitForSelector('.wl-details-toggle'); await new Promise(r => setTimeout(r, 1500));
  const compact = await p.evaluate(() => document.querySelector('.wl-details-body').dataset.compact);
  await p.focus('.wl-details-toggle'); await p.keyboard.press('Tab'); // enter via keyboard
  await p.keyboard.down('Shift'); await p.keyboard.press('Tab'); await p.keyboard.up('Shift');
  console.log(`== width ${vw} compact ${compact}`);
  const seen = [];
  for (let i = 0; i < 12; i++) {
    await p.keyboard.press('Tab'); await new Promise(r => setTimeout(r, 250));
    const d = await p.evaluate(desc);
    seen.push(d.field || d.tag);
    if (['estimation', 'dueTime', 'dueDate', 'phase', 'priority', 'labels', 'assignees', 'billable', 'recurring'].includes(d.field)) console.log('  ', d.field, d.tag, 'w=' + d.w, '| ring(wrap)', d.wrapOutline, '| el', d.outline);
    if (d.field == null && i > 3) break;
  }
  console.log('   tab order:', seen.join(' > '));
  await p.close();
}
await b.close();
