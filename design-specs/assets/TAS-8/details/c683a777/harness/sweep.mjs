import { launch, openScenario } from './lib.mjs';
const widths = [1280,1200,1100,1024,960,900,820,768,720,640,600,560,520,480,440,414,390,375,360,340,320];
const scen = process.argv[2] || 'allset';
const b = await launch();
const rows = [];
for (const vw of widths) {
  const p = await openScenario(b, { scenario: scen, width: vw });
  await p.waitForSelector('.wl-details-body', { timeout: 15000 });
  await new Promise(r => setTimeout(r, 1500));
  const r = await p.evaluate(() => {
    const body = document.querySelector('.wl-details-body');
    const bar = body.querySelector('.wl-task-details--summary');
    const R = el => el.getBoundingClientRect();
    const visible = el => { const cs = getComputedStyle(el); const r = R(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0.5 && r.height > 0.5; };
    const fields = [...bar.querySelectorAll('.wl-details-field[data-details-set="true"]')];
    const hiddenAttr = fields.filter(f => f.hasAttribute('data-overflow-hidden')).length;
    const shown = fields.filter(f => !f.hasAttribute('data-overflow-hidden') && visible(f));
    const rects = shown.map(f => ({ k: f.dataset.detailsField, ...(({left,right,top,bottom,width,height})=>({left,right,top,bottom,width,height}))(R(f)) }));
    // overlap between field boxes
    const boxOverlaps = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], c = rects[j];
      const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
      if (ox > 0.5 && oy > 0.5) boxOverlaps.push(a.k + '/' + c.k + ' ox=' + ox.toFixed(1));
    }
    // content overflow: any visible leaf descendant outside its field box
    const contentOverflow = [];
    for (const f of shown) {
      const fr = R(f);
      for (const el of f.querySelectorAll('*')) {
        if (el.closest('label') || !visible(el)) continue;
        const er = R(el);
        if (el.matches('input') ) continue;
        if (er.right > fr.right + 1 || er.left < fr.left - 1) contentOverflow.push(f.dataset.detailsField + ':' + el.className.toString().slice(0, 40) + ' dR=' + (er.right - fr.right).toFixed(1) + ' dL=' + (fr.left - er.left).toFixed(1));
      }
    }
    // leaf overlap across different fields
    const leaves = [];
    for (const f of shown) for (const el of f.querySelectorAll('svg, .ant-avatar, .wl-chip__text, .wl-chip__more, .ant-select-selection-item, .wl-prop-value__text, input')) {
      if (el.closest('label') || !visible(el)) continue; const r = R(el); if (r.width < 1) continue; leaves.push({ f: f.dataset.detailsField, ...(({left,right,top,bottom})=>({left,right,top,bottom}))(r) });
    }
    const leafOverlaps = [];
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i], c = leaves[j]; if (a.f === c.f) continue;
      const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
      if (ox > 0.5 && oy > 0.5) leafOverlaps.push(a.f + '/' + c.f);
    }
    const tops = rects.map(x => x.top);
    const more = body.querySelector('.wl-details-more');
    return {
      compact: body.dataset.compact, overflow: body.dataset.overflow || null,
      setChips: fields.length, hiddenChips: hiddenAttr, shownChips: shown.length,
      moreChip: more && visible(more) ? more.textContent.trim() : null,
      oneLine: tops.length ? (Math.max(...tops) - Math.min(...tops)) < 1 : null,
      barScrollW: bar.scrollWidth, barClientW: bar.clientWidth, docScrollW: document.documentElement.scrollWidth, drawerW: R(body).width,
      lastRight: rects.length ? Math.max(...rects.map(x => x.right)) : null, barRight: R(bar).right,
      boxOverlaps, contentOverflow: contentOverflow.slice(0, 4), leafOverlaps: [...new Set(leafOverlaps)].slice(0, 6),
    };
  });
  rows.push({ vw, ...r });
  await p.close();
}
for (const r of rows) console.log(JSON.stringify(r));
await b.close();
