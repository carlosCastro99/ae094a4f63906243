// Trilho do ecrã Hoje: sete dias; tocar num dia até hoje abre-o. Só orienta no tempo; não avalia registos.
import { addDays, diffDays, today, fmtDate } from './util.js';
import { awayOn } from './days.js';
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
const X0 = 30, STEP = 55, y = x => 46 - 17 * Math.sin((x - 8) / 46) - x * 0.035;
const line = (a, b) => { let d = ''; for (let x = a; x <= b; x += 3) d += `${d ? 'L' : 'M'}${x.toFixed(1)} ${y(x).toFixed(1)}`; return d; };

export function trail(date, s, events = []) {
  const now = today(), svg = el('svg', { class: 'trail', viewBox: '0 -14 390 118', role: 'group', 'aria-label': 'Escolher o dia' });
  svg.append(el('path', { class: 'hill', d: line(0, 393) + 'L393 104L0 104Z' }));
  // Enquanto o dia aberto couber, a janela fica parada com hoje na quinta posição; só recua para dias mais antigos.
  let from = addDays(diffDays(date, now) <= 4 ? now : date, -4);
  if (s.admissionDate && diffDays(from, s.admissionDate) > 0) from = diffDays(s.admissionDate, date) >= 0 ? s.admissionDate : date;
  const xt = Math.min(393, diffDays(from, now) * STEP + X0), begins = from === s.admissionDate;
  svg.append(el('path', { class: 'ahead', d: line(xt, 393) }), el('path', { class: 'walked', d: line(begins ? X0 : 0, xt) }));
  // Em alta temporária, outra cor: da saída até ao regresso, ou até hoje.
  for (let i = -1; i < 7; i++) {
    const d = addDays(from, i);
    if (d < now && awayOn(d, events)) svg.append(el('path', { class: 'away', d: line(Math.max(0, X0 + i * STEP), Math.min(393, X0 + (i + 1) * STEP)) }));
  }
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i), x = X0 + i * STEP, cy = y(x), open = d === date, can = d <= now, away = can && awayOn(d, events);
    const g = can ? el('a', { href: d === now ? '#hoje' : '#hoje/' + d, 'data-day': d, 'aria-label': fmtDate(d) + (away ? ', alta temporária' : ''), ...(open ? { 'aria-current': 'date' } : {}) }) : el('g', { 'aria-hidden': 'true' });
    if (can) g.append(el('rect', { class: 'hit', x: x - STEP / 2, y: -14, width: STEP, height: 118 }));
    if (d === s.treatmentDate) g.append(el('path', { class: 'flag', d: `M${x} ${cy}v-25l15 5.500-15 5.500` }));
    g.append(el('circle', { class: (open ? 'now' : can ? 'past' : 'next') + (away ? ' out' : ''), cx: x, cy, r: open ? 10 : can ? 6 : 5 }));
    g.append(el('text', { class: open ? 'on' : '', x, y: 92, 'text-anchor': 'middle' }, Number(d.slice(8))));
    svg.append(g);
  }
  return svg;
}
