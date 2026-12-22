import { launch, openScenario } from './lib.mjs';
const b = await launch(); const wait = ms => new Promise(r => setTimeout(r, ms));
const vw = +process.argv[2] || 720;
const rowSel = k => `[data-details-field="${k}"]`;
const tests = [
  ['priority', `${rowSel('priority')} .ant-select-selector`],
  ['phase', `${rowSel('phase')} .ant-select-selector`],
  ['dueDate', `${rowSel('dueDate')} .ant-picker-input input`],
  ['dueTime', `${rowSel('dueTime')} input`],
  ['assignees', `${rowSel('assignees')} .ant-dropdown-trigger`],
  ['labels', `${rowSel('labels')} .ant-dropdown-trigger, ${rowSel('labels')} button`],
];
for (const [k, sel] of tests) {
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: 900 });
  await p.waitForSelector('.wl-details-toggle'); await wait(1500); await p.click('.wl-details-toggle'); await wait(1000);
  const pop = () => p.evaluate(() => [...document.querySelectorAll('.ant-dropdown, .ant-select-dropdown, .ant-picker-dropdown, .ant-popover')].filter(e => !/hidden/.test(e.className) && e.getBoundingClientRect().width > 0).map(e => e.className.split(' ').find(c => /^ant-(dropdown|select-dropdown|picker-dropdown|popover)$/.test(c)) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height) + (e.querySelector('.ant-select-item-option') ? ' options=' + e.querySelectorAll('.ant-select-item-option').length : '')));
  let el = null;
  for (const s of sel.split(', ')) { const c = await p.$$(s); for (const x of c) { if (await x.boundingBox()) { el = x; break; } } if (el) break; }
  if (!el) { console.log(k, 'NO TARGET', sel); await p.close(); continue; }
  await el.click(); await wait(800);
  console.log(k, 'opens:', JSON.stringify(await pop()));
  await p.screenshot({ path: `/workspace/qa/picker-${k}-${vw}.png` });
  await p.keyboard.press('Escape'); await wait(1000);
  console.log('   after Esc: popups', JSON.stringify(await pop()), '| drawer still shown:', await p.evaluate(() => window.__qa.store.getState().taskDrawerReducer.showTaskDrawer), '| focus:', await p.evaluate(() => document.activeElement.tagName));
  await p.close();
}
await b.close();
