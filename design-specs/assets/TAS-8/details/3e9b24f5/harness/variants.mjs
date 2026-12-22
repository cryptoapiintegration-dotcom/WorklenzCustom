import { launch, open, ink, level, park, wait } from './lib.mjs';
const b = await launch();
const clip = page => page.evaluate(() => { const i = document.querySelector('.wl-task-details--summary [data-details-field="dueDate"] .ant-picker input'); const p = i?.closest('.ant-picker'); if (!i) return null; return { value: i.value, scrollOverflow: +(i.scrollWidth - i.clientWidth).toFixed(2), chipW: +p.getBoundingClientRect().width.toFixed(2) }; });
const cases = [];
for (const lng of ['en', 'de', 'fr']) for (const end of ['2026-12-24', '2026-05-28', '2026-03-30', '2026-01-11', '2026-09-29', '2026-07-23', '2026-11-30']) cases.push({ lng, q: `end=${end}`, fields: ['dueDate'], note: `date ${end}` });
for (const prio of ['p-low', 'p-medium', 'p-high']) cases.push({ lng: 'en', q: `prio=${prio}&scenario=few`, fields: ['priority'], note: prio });
for (const ph of ['Planning', 'Implementation phase two', 'QA']) cases.push({ lng: 'en', q: `phase=${encodeURIComponent(ph)}`, fields: ['phase'], note: ph });
for (const theme of ['light', 'dark']) {
  console.log(`== ${theme}`);
  for (const c of cases) {
    const page = await open(b, { width: 1280, theme, query: c.q, lng: c.lng });
    await park(page); await wait(500);
    const lv = await level(page);
    for (const f of c.fields) {
      const r = await ink(page, f); const k = f === 'dueDate' ? await clip(page) : null;
      console.log(`${c.lng} ${c.note.padEnd(26)} L${lv.compact} ${f.padEnd(8)} ${r ? `w=${r.w} lead=${r.lead} trail=${r.trail} diff=${(r.trail - r.lead).toFixed(2)}` : 'n/a'}${k ? ` value="${k.value}" inputScrollOverflow=${k.scrollOverflow}` : ''}`);
    }
    await page.context().close();
  }
}
await b.close();
