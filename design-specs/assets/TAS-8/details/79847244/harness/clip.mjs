import { launch, open, park, wait } from './lib.mjs';
const LOCALES = ['en','de','fr','pl','zh_cn'];
const WIDTHS = (process.env.WIDTHS ?? '1280,540').split(',').map(Number);
const YEAR = new Date().getFullYear();
const DATES = [
  ...Array.from({length:12},(_,m)=>`2025-${String(m+1).padStart(2,'0')}-${m%2?28:29}`),
  ...Array.from({length:12},(_,m)=>`${YEAR}-${String(m+1).padStart(2,'0')}-${m%3?11:23}`),
  `${YEAR}-05-28`,`${YEAR}-01-11`,`${YEAR}-07-23`,`${YEAR}-12-28`,
];
const probe = () => page => page.evaluate(() => {
  const f = document.querySelector('[data-details-field="dueDate"] .ant-picker');
  const vis = [...document.querySelectorAll('[data-details-field="dueDate"] .ant-picker')].find(e => e.getClientRects().length) ?? f;
  const i = vis.querySelector('input'); const cs = getComputedStyle(i);
  const cv = document.createElement('canvas').getContext('2d'); cv.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const ls = parseFloat(cs.letterSpacing) || 0;
  // real text width: an off-screen span with the same font, inheriting the input's lang
  const sp = document.createElement('span'); sp.lang = i.closest('[lang]')?.lang ?? ''; sp.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${cs.font};letter-spacing:${cs.letterSpacing}`; sp.textContent = i.value; i.parentElement.appendChild(sp);
  const spanW = sp.getBoundingClientRect().width; sp.remove();
  const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
  const content = i.clientWidth - pl - pr;
  return { v: i.value, chip: +vis.getBoundingClientRect().width.toFixed(2), client: i.clientWidth, scroll: i.scrollWidth, content: +content.toFixed(2), span: +spanW.toFixed(2), canvas: +(cv.measureText(i.value).width + ls * i.value.length).toFixed(2), slack: +(content - spanW).toFixed(2), cslack: +(content - cv.measureText(i.value).width).toFixed(2) };
});
const b = await launch(); let bad = 0, n = 0; const minBy = {};
for (const form of ['collapsed', 'expanded']) for (const w of (form === 'collapsed' ? WIDTHS : [720, 360])) for (const lng of LOCALES) {
  const page = await open(b, { width: w, theme: 'light', dpr: 1, query: `lang=${lng}&end_date=${DATES[0]}`, height: 700 });
  if (form === 'expanded') { await page.click('.wl-details-toggle'); await wait(600); }
  for (const d of DATES) {
    await page.evaluate(d => window.__patchTask({ end_date: d }), d); await wait(450);
    const r = await probe()(page); n++;
    const over = r.scroll > r.client; const neg = r.slack < -0.01;
    if (over || neg) { bad++; console.log(`FAIL ${form} ${w} ${lng} ${d} ${JSON.stringify(r)}`); }
    const k = `${form}/${w}/${lng}`; if (!minBy[k] || r.slack < minBy[k].slack) minBy[k] = { slack: r.slack, cslack: r.cslack, v: r.v, chip: r.chip };
  }
  await page.context().close();
}
console.log(`checked ${n} (form x width x locale x date); failures=${bad}`);
for (const [k, v] of Object.entries(minBy)) console.log(`min slack ${k}: span ${v.slack}px canvas ${v.cslack}px (${v.v}, chip ${v.chip})`);
await b.close();
