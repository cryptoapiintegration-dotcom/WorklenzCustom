// Generic ink/box probe engine. In-page: tag hosts + glyphs; node: screenshot with/without glyph, diff.
import { createRequire } from 'node:module';
const require = createRequire('/workspace/tools/package.json');
const { PNG } = require('pngjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
export const r2 = v => Math.round(v * 100) / 100;

// Tag elements. spec: {name, hosts: fn(document)->[{host, glyphs:[el], label}], mode:'icon'|'text'}
export async function tag(page, specFnSource) {
  return page.evaluate(src => {
    const fn = new Function('document', 'return (' + src + ')(document)');
    const items = fn(document);
    document.querySelectorAll('[data-qa-host]').forEach(e => { e.removeAttribute('data-qa-host'); });
    document.querySelectorAll('[data-qa-glyph]').forEach(e => { e.removeAttribute('data-qa-glyph'); });
    if (!document.getElementById('qa-hide-style')) {
      const s = document.createElement('style'); s.id = 'qa-hide-style';
      s.textContent = '[data-qa-hidden="v"]{visibility:hidden !important} [data-qa-hidden="t"]{color:transparent !important; text-shadow:none !important}';
      document.head.appendChild(s);
    }
    const rect = e => { const x = e.getBoundingClientRect(); return { l: x.left, t: x.top, w: x.width, h: x.height }; };
    return items.map((it, i) => {
      it.host.setAttribute('data-qa-host', i);
      it.glyphs.forEach(g => g.setAttribute('data-qa-glyph', i));
      const gr = it.glyphs.map(rect);
      const l = Math.min(...gr.map(r => r.l)), t = Math.min(...gr.map(r => r.t));
      const rr = Math.max(...gr.map(r => r.l + r.w)), b = Math.max(...gr.map(r => r.t + r.h));
      const hs = getComputedStyle(it.host);
      return { i, name: it.name, label: it.label, host: rect(it.host), glyph: { l, t, w: rr - l, h: b - t },
        pad: [hs.paddingLeft, hs.paddingTop].map(parseFloat), br: hs.borderRadius, mode: it.mode || 'v' };
    });
  }, specFnSource);
}

async function shot(page, clip) {
  const buf = await page.screenshot({ clip, captureBeyondViewport: false });
  return PNG.sync.read(buf);
}

// ink of glyph for item i: bbox/centroid of pixels that change when glyph hidden.
export async function ink(page, it, dpr, thr = 24) {
  const pad = 4;
  const clip = { x: Math.floor(it.host.l) - pad, y: Math.floor(it.host.t) - pad, width: Math.ceil(it.host.w) + 2 * pad + 1, height: Math.ceil(it.host.h) + 2 * pad + 1 };
  if (clip.x < 0 || clip.y < 0) return null;
  const sel = `[data-qa-glyph="${it.i}"]`;
  await page.evaluate((sel, mode) => document.querySelectorAll(sel).forEach(e => e.setAttribute('data-qa-hidden', mode)), sel, it.mode);
  await wait(30);
  const hidden = await shot(page, clip);
  await page.evaluate(sel => document.querySelectorAll(sel).forEach(e => e.removeAttribute('data-qa-hidden')), sel);
  await wait(30);
  const shown = await shot(page, clip);
  const W = shown.width, H = shown.height;
  let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1, wsum = 0, sx = 0, sy = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    const d = Math.abs(shown.data[k] - hidden.data[k]) + Math.abs(shown.data[k + 1] - hidden.data[k + 1]) + Math.abs(shown.data[k + 2] - hidden.data[k + 2]);
    if (d < thr) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x + 1); minY = Math.min(minY, y); maxY = Math.max(maxY, y + 1);
    wsum += d; sx += (x + 0.5) * d; sy += (y + 0.5) * d;
  }
  if (!wsum) return null;
  // convert to CSS px page coords
  const ox = clip.x, oy = clip.y;
  const L = ox + minX / dpr, R = ox + maxX / dpr, T = oy + minY / dpr, B = oy + maxY / dpr;
  const hc = { x: it.host.l + it.host.w / 2, y: it.host.t + it.host.h / 2 };
  return {
    inkDx: r2((L + R) / 2 - hc.x), inkDy: r2((T + B) / 2 - hc.y),
    cenDx: r2(ox + sx / wsum / dpr - hc.x), cenDy: r2(oy + sy / wsum / dpr - hc.y),
    inkW: r2(R - L), inkH: r2(B - T),
    gapL: r2(L - it.host.l), gapR: r2(it.host.l + it.host.w - R), gapT: r2(T - it.host.t), gapB: r2(it.host.t + it.host.h - B),
  };
}
export function boxOff(it) {
  const hc = { x: it.host.l + it.host.w / 2, y: it.host.t + it.host.h / 2 };
  return { boxDx: r2(it.glyph.l + it.glyph.w / 2 - hc.x), boxDy: r2(it.glyph.t + it.glyph.h / 2 - hc.y) };
}
