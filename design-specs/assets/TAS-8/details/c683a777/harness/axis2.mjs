import { launch, openScenario } from './lib.mjs';
const widths = (process.argv[2] || '720,360,320').split(',').map(Number);
const b = await launch();
const SEL = { taskKey: '.ant-tag', phase: '.ant-select-selection-item', assignees: '.ant-avatar-group > span:last-child .ant-avatar', dueDate: '.ant-picker-input input', dueTime: '.ant-picker-input input', estimation: '.wl-prop-sublabel:last-of-type, .ant-typography', priority: '.wl-prop-value__text', labels: '.wl-label-add, button:last-child svg', billable: '.ant-switch', recurring: '.ant-switch', notify: '.ant-btn' };
for (const vw of widths) {
  const p = await openScenario(b, { scenario: 'allset', width: vw, height: 1400 });
  await p.waitForSelector('.wl-details-toggle'); await new Promise(r => setTimeout(r, 1200));
  await p.click('.wl-details-toggle'); await new Promise(r => setTimeout(r, 1200));
  await p.mouse.move(1, 1);
  const res = await p.evaluate((SEL) => {
    const out = [];
    for (const row of [...document.querySelectorAll('.ant-form-item')].filter(f => !f.parentElement.closest('.ant-form-item'))) {
      const k = row.closest('[data-details-field]')?.dataset.detailsField; if (!k || !SEL[k]) continue;
      const rr = row.getBoundingClientRect(); if (rr.width < 1) continue;
      const ctrl = row.querySelector('.ant-form-item-control');
      let cands = [...ctrl.querySelectorAll(SEL[k])].filter(e => e.getBoundingClientRect().width > 0);
      let best = null;
      for (const e of cands) {
        let r = e.getBoundingClientRect();
        if (e.matches('input')) { const rg = document.createRange(); const t = e.value; r = e.getBoundingClientRect(); /* text right-aligned inputs: use padding-box minus padding */ const cs = getComputedStyle(e); r = { right: r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) }; }
        else if (e.children.length === 0 && e.textContent.trim() && !e.matches('.ant-switch,.ant-btn,svg,.ant-tag,.ant-select-selection-item')) { const rg = document.createRange(); rg.selectNodeContents(e); r = rg.getBoundingClientRect(); }
        if (!best || r.right > best.right) best = { right: r.right, tag: e.className.toString().slice(0, 28) || e.tagName };
      }
      out.push(k + ': ' + (best ? (best.right - rr.right).toFixed(2) + ' (' + best.tag + ')' : 'n/a'));
    }
    return out;
  }, SEL);
  console.log(vw, '\n  ' + res.join('\n  '));
  await p.close();
}
await b.close();
