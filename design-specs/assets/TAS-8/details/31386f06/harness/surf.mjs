import { launch } from './lib.mjs';
import { tag, ink, boxOff } from './probe.mjs';
import { writeFileSync } from 'node:fs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const BASE = process.env.SBASE || 'http://127.0.0.1:5173/e2e/surfaces-harness.html';
const WIDTHS = (process.env.WIDTHS || '720,360,320').split(',').map(Number);
const THEMES = (process.env.THEMES || 'light,dark').split(',');
const DPR = 3;
const mk = (hostSel, glyphSel, name, filter) => `(document)=>{const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;};return [...document.querySelectorAll(${JSON.stringify(hostSel)})].filter(vis).map((h,i)=>({name:${JSON.stringify(name)}+' #'+i,label:'',host:h,glyphs:[...h.querySelectorAll(${JSON.stringify(glyphSel)})].filter(vis)})).filter(x=>x.glyphs.length);}`;
const SURF = [
  ['home', '', [['.wl-nav-item', '.wl-nav-item__icon', 'nav row icon']]],
  ['home', '&collapsed=1', [['.wl-nav-item', '.wl-nav-item__icon', 'rail row icon']]],
  ['planner', '', [['.wl-nav-item', '.wl-nav-item__icon', 'nav row icon']]],
  ['planner', '&collapsed=1', [['.wl-nav-item', '.wl-nav-item__icon', 'rail row icon']]],
  ['settings', '', [['.wl-nav-item', '.wl-nav-item__icon', 'nav row icon']]],
  ['admin', '', [['.wl-sidebar-menu .ant-menu-item', '.ant-menu-item-icon', 'admin menu icon']]],
  ['reporting', '', [['.wl-nav-item', '.wl-nav-item__icon', 'nav row icon'], ['.analytics-sider-toggle', 'svg', 'toggle']]],
  ['reporting', '&collapsed=1', [['.wl-nav-item', '.wl-nav-item__icon', 'rail row icon'], ['.analytics-sider-toggle', 'svg', 'toggle']]],
  ['analytics', '&collapsed=1', [['.wl-nav-item', '.wl-nav-item__icon', 'rail row icon']]],
  ['projectsettings', '', [['.wl-sidebar-menu .ant-menu-item', '.ant-menu-item-icon', 'project settings icon']]],
  ['subtasks', '', [['.wl-subtask-handle', 'svg', 'drag handle'], ['.wl-subtask-expand', 'svg', 'expand chevron'], ['.wl-subtask-row', '.wl-subtask-status svg', 'status icon'], ['.wl-subtask-priority', 'svg', 'priority glyph'], ['.wl-subtask-row', '.wl-subtask-assignees .ant-avatar', 'avatar 18'], ['.ant-btn.wl-icon-button', 'svg', 'edit/delete btn'], ['.ant-btn.wl-subtask-add', 'svg', 'add sub task +']]],
  ['status', '', [['.task-drawer-status-select', '.wl-prop-value svg', 'status glyph'], ['.task-drawer-status-select', '.ant-select-arrow svg', 'status arrow']]],
];
const b = await launch(); const rows = [];
for (const theme of THEMES) for (const vw of WIDTHS) for (const [surface, extra, probes] of SURF) {
  const page = await b.newPage(); await page.setViewport({ width: vw, height: 700, deviceScaleFactor: DPR });
  await page.goto(`${BASE}?surface=${surface}&theme=${theme}${extra}`, { waitUntil: 'load', timeout: 180000 }).catch(e => console.error('goto', e.message));
  await wait(1200); await page.mouse.move(1, 1);
  for (const [h, g, name] of probes) {
    let items = []; try { items = await tag(page, mk(h, g, name)); } catch (e) { console.error(e.message); }
    for (const it of items) { const k = await ink(page, it, DPR); rows.push({ theme, vw, surface: surface + extra, name: it.name, hostW: it.host.w, hostH: it.host.h, ...boxOff(it), ...(k || { inkMissing: true }) }); }
  }
  await page.close();
}
await b.close();
writeFileSync(process.env.OUT || '/workspace/tools/surf-out.json', JSON.stringify(rows, null, 1));
console.log('rows', rows.length);
