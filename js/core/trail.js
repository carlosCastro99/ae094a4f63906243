// Trilho do ecrã Hoje: sete dias em volta do dia aberto. Só orienta no tempo; não avalia registos.
import { addDays, diffDays } from './util.js';
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
const X0 = 30, STEP = 55, y = x => 46 - 17 * Math.sin((x - 8) / 46) - x * 0.035;
const line = (a, b) => { let d = ''; for (let x = a; x <= b; x += 3) d += `${d ? 'L' : 'M'}${x.toFixed(1)} ${y(x).toFixed(1)}`; return d; };

export function trail(date, s) {
  const svg = el('svg', { class: 'trail', viewBox: '0 -14 390 118', 'aria-hidden': 'true' });
  svg.append(el('path', { class: 'hill', d: line(0, 393) + 'L393 104L0 104Z' }));
  let from = addDays(date, -4);
  if (s.admissionDate && diffDays(from, s.admissionDate) > 0) from = diffDays(s.admissionDate, date) >= 0 ? s.admissionDate : date;
  const xs = diffDays(from, date) * STEP + X0;
  const begins = from === s.admissionDate;
  svg.append(el('path', { class: 'ahead', d: line(xs, 393) }), el('path', { class: 'walked', d: line(begins ? X0 : 0, xs) }));
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i), x = X0 + i * STEP, cy = y(x), now = d === date;
    if (d === s.treatmentDate) svg.append(el('path', { class: 'flag', d: `M${x} ${cy}v-25l15 5.500-15 5.500` }));
    svg.append(el('circle', { class: now ? 'now' : i * STEP + X0 < xs ? 'past' : 'next', cx: x, cy, r: now ? 10 : 5 }));
    svg.append(el('text', { class: now ? 'on' : '', x, y: 92, 'text-anchor': 'middle' }, Number(d.slice(8))));
  }
  return svg;
}
