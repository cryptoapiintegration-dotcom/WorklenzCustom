import { launch, openScenario, baseTask, allLabels, members } from './lib.mjs';
const b = await launch();
const one = baseTask({ priority_id: 'p-high', assignees: ['tm1'], names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }], assignee_names: [{ name: 'Alice Archer', team_member_id: 'tm1', color_code: '#1677ff' }], labels: [allLabels[0]] });
const act = (p) => p.evaluate(() => { const a = document.activeElement; const f = a.closest('[data-details-field]'); return (a.closest('.wl-details-toggle') ? 'DETAILS-TOGGLE' : f ? 'chip:' + f.dataset.detailsField + '(' + a.tagName + ')' : a.tagName + (a.className ? '.' + a.className.toString().slice(0, 30) : '')); });
const popups = (p) => p.evaluate(() => [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-popover:not(.ant-popover-hidden)')].filter(e => e.getBoundingClientRect().width > 0).length);
const wait = ms => new Promise(r => setTimeout(r, ms));
for (const vw of [720, 360]) {
  console.log('== width', vw);
  for (const field of ['assignees', 'labels']) {
    // (1) Esc closes, focus returns to chip
    let p = await openScenario(b, { scenario: 'x', width: vw, task: one }); await p.waitForSelector('.wl-details-toggle'); await wait(1500);
    const chip = `[data-details-field="${field}"] button`;
    await p.click(chip); await wait(600);
    const opened = await popups(p);
    await p.keyboard.press('Escape'); await wait(500);
    console.log(` ${field}: Esc -> popups open before=${opened} after=${await popups(p)}; focus=${await act(p)}`);
    await p.close();
    // (2) last value removed while open, then Esc
    p = await openScenario(b, { scenario: 'x', width: vw, task: one }); await p.waitForSelector('.wl-details-toggle'); await wait(1500);
    await p.click(chip); await wait(600);
    await p.evaluate((field) => { const q = window.__qa; if (field === 'labels') q.store.dispatch(q.setTaskLabels({ id: 't1', all_labels: [], labels: [] })); else q.store.dispatch(q.setTaskAssignee({ id: 't1', assignees: [], names: [], assignee_names: [] })); }, field);
    await wait(600);
    const st = await p.evaluate((field) => { const f = document.querySelector(`[data-details-field="${field}"]`); return { set: f.dataset.detailsSet, display: getComputedStyle(f).display, w: f.getBoundingClientRect().width }; }, field);
    const popOpen = await popups(p); const focusBefore = await act(p);
    await p.keyboard.press('Escape'); await wait(600);
    console.log(` ${field}: last removed while open -> chip ${JSON.stringify(st)} popups=${popOpen} focus=${focusBefore}; after Esc popups=${await popups(p)} focus=${await act(p)}`);
    await p.close();
  }
}
await b.close();
