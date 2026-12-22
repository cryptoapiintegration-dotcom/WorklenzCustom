import { launch, openScenario } from './lib.mjs';
import { tag, ink, boxOff } from './probe.mjs';
import { writeFileSync } from 'node:fs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const WIDTHS = (process.env.WIDTHS || '720,360,320').split(',').map(Number);
const THEMES = (process.env.THEMES || 'light,dark').split(',');
const DPR = 3;
const SPEC = `(document) => {
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const out = []; const root = document.querySelector('.wl-task-details:not(.wl-task-details--summary)');
  if (!root) return out;
  const add = (name, host, glyphs, mode) => { glyphs = glyphs.filter(vis); if (host && vis(host) && glyphs.length) out.push({ name, label: name, host, glyphs, mode }); };
  root.querySelectorAll('.wl-details-field, .ant-form-item').forEach(f => {
    const fld = f.dataset.detailsField || f.closest('[data-details-field]')?.dataset.detailsField || '';
    f.querySelectorAll('.wl-prop-value').forEach(v => { const host = v.closest('.wl-prop'); if (host) add('row glyph ' + fld, host, [...v.querySelectorAll('svg, .ant-avatar-group, .ant-avatar')].filter(g=>!g.closest('.ant-avatar-group')||g.classList.contains('ant-avatar-group'))); });
  });
  root.querySelectorAll('.ant-select').forEach(s => { const a = s.querySelector('.ant-select-arrow svg'); if (a) add('select arrow ' + (s.closest('[data-details-field]')?.dataset.detailsField || ''), s, [a]); });
  root.querySelectorAll('.ant-picker').forEach(s => { const a = s.querySelectorAll('.ant-picker-suffix svg, .ant-picker-prefix svg'); a.forEach((x,i)=> add('picker icon ' + (s.closest('[data-details-field]')?.dataset.detailsField || '') + i, s, [x])); });
  root.querySelectorAll('.wl-label-chip').forEach((c,i) => { const x = c.querySelector('.ant-tag-close-icon svg'); if (x) add('label close icon ' + i, c, [x]); });
  root.querySelectorAll('.wl-prop-icon-button, .wl-prop-trigger').forEach((c,i) => { const g = [...c.querySelectorAll(':scope > .anticon svg, :scope > svg')]; if (g.length && !c.textContent.trim()) add('icon button ' + i, c, g); });
  const tg = document.querySelector('.wl-details-toggle .wl-details-toggle__chevron'); if (tg) add('details toggle chevron', tg.closest('.wl-details-toggle'), [tg]);
  const st = document.querySelector('.task-drawer-status-select, .wl-task-header .ant-select');
  return out;
}`;
const b = await launch(); const rows = [];
for (const theme of THEMES) for (const vw of WIDTHS) {
  const page = await openScenario(b, { scenario: 'allset', width: vw, height: 1100, theme, dpr: DPR });
  await page.waitForSelector('.wl-details-toggle'); await wait(1500);
  await page.click('.wl-details-toggle'); await wait(1200); await page.mouse.move(1, 1); await wait(300);
  const items = await tag(page, SPEC);
  for (const it of items) { const k = await ink(page, it, DPR); rows.push({ theme, vw, name: it.name, hostW: it.host.w, hostH: it.host.h, ...boxOff(it), ...(k || { inkMissing: true }) }); }
  // due-date / due-time overlap: suffix icon rect vs text of the input value
  const ov = await page.evaluate(() => [...document.querySelectorAll('.wl-task-details:not(.wl-task-details--summary) .ant-picker')].map(p => {
    const inp = p.querySelector('input'); const suf = p.querySelector('.ant-picker-suffix'); if (!inp || !suf) return null;
    const cs = getComputedStyle(inp); const c = document.createElement('canvas').getContext('2d'); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const tw = c.measureText(inp.value || '').width; const ir = inp.getBoundingClientRect(); const sr = suf.getBoundingClientRect();
    const align = cs.textAlign; const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
    const textRight = align === 'right' || align === 'end' ? ir.right - pr : ir.left + pl + tw; const textLeft = textRight - tw;
    const svg = suf.querySelector('svg'); const gr = svg ? svg.getBoundingClientRect() : sr;
    return { field: p.closest('[data-details-field]')?.dataset.detailsField, value: inp.value, textAlign: align, inputRight: ir.right, textLeft: Math.round(textLeft*100)/100, textRight: Math.round(textRight*100)/100, iconLeft: Math.round(gr.left*100)/100, iconRight: Math.round(gr.right*100)/100, clearanceTextToIcon: Math.round((gr.left - textRight)*100)/100, w: Math.round(ir.width*10)/10 };
  }).filter(Boolean));
  rows.push({ theme, vw, name: '__overlap', data: ov });
  await page.close();
}
await b.close();
writeFileSync(process.env.OUT || '/workspace/tools/exp-out.json', JSON.stringify(rows, null, 1));
for (const r of rows) { if (r.name === '__overlap') console.log(r.theme, r.vw, 'picker clearance', JSON.stringify(r.data.map(d => [d.field, d.value, d.textAlign, d.clearanceTextToIcon]))); else console.log(r.theme, String(r.vw).padEnd(4), r.name.padEnd(28), String(r.hostW).padStart(6), 'box', r.boxDx, r.boxDy, 'ink', r.inkDx, r.inkDy, 'gapL', r.gapL, 'gapR', r.gapR); }
