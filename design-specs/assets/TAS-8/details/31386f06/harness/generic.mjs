import { launch } from './lib.mjs';
const wait = ms => new Promise(r => setTimeout(r, ms));
const BASE = process.env.SBASE; const TAG = process.env.TAG;
const SURFS = ['home','home&collapsed=1','settings','admin','reporting','subtasks','status'];
const b = await launch();
for (const theme of ['light','dark']) for (const s of SURFS) { const vw = 720;
  const p = await b.newPage(); await p.setViewport({ width: vw, height: 800, deviceScaleFactor: 2 });
  const [surface, ...rest] = s.split('&');
  await p.goto(`${BASE}?surface=${surface}&theme=${theme}${rest.length ? '&' + rest.join('&') : ''}`, { waitUntil: 'load', timeout: 240000 }).catch(e=>console.log('ERR',e.message)); await wait(1500);
  const res = await p.evaluate(() => {
    const out = [];
    document.querySelectorAll('svg').forEach(svg => {
      const r = svg.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return;
      const host = svg.closest('button, .ant-menu-item, .ant-avatar, .ant-tag, a, [role=button], .ant-select-selector, li, .ant-collapse-header');
      if (!host) return; const hr = host.getBoundingClientRect(); if (hr.width < 1) return;
      const cs = getComputedStyle(host); const txt = host.textContent.trim();
      out.push({ host: host.className.toString().replace(/css-\S+/g,'').trim().slice(0,40), txt: txt.slice(0,12), hostW: Math.round(hr.width), hostH: Math.round(hr.height), dy: Math.round(((r.top + r.bottom) / 2 - (hr.top + hr.bottom) / 2) * 100) / 100, dx: Math.round(((r.left + r.right) / 2 - (hr.left + hr.right) / 2) * 100) / 100, iconOnly: !txt });
    });
    return out;
  });
  const worstDy = res.reduce((m, x) => Math.max(m, Math.abs(x.dy)), 0); const io = res.filter(x => x.iconOnly); const worstDx = io.reduce((m, x) => Math.max(m, Math.abs(x.dx)), 0);
  const top = res.filter(x => Math.abs(x.dy) > 0.5 || (x.iconOnly && Math.abs(x.dx) > 0.5)).slice(0, 4);
  console.log(TAG, theme, s.padEnd(20), 'n', res.length, 'worst|dy|', worstDy, 'icon-only worst|dx|', worstDx, JSON.stringify(top));
  await p.close(); }
await b.close();
