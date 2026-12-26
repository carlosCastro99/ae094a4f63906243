// Gráfico de linha em SVG, uma série por gráfico. Dias sem registo ficam em branco: a linha interrompe-se, nunca desce a zero.
import { diffDays, addDays } from '../../core/util.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const dayMonth = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
export const fmtNum = (v) => (v == null ? '' : String(Math.round(v * 1000) / 1000).replace('.', ','));
const frac = (t) => (t ? (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) / 1440 : 0.5);

function ticks(lo, hi, n = 4) {
  const raw = (hi - lo) / n || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw * 0.999);
  const out = [];
  for (let k = Math.floor(lo / step + 1e-9); k * step < hi + step * 0.999; k++) out.push(Math.round(k * step * 1e6) / 1e6);
  return out;
}

/** Agrupa pontos em troços contínuos: um dia inteiro sem valor abre uma lacuna. Exportado para teste. */
export function segments(points) {
  const out = [];
  for (const p of points) {
    const last = out.at(-1)?.at(-1);
    if (last && diffDays(last.date, p.date) <= 1) out.at(-1).push(p);
    else out.push([p]);
  }
  return out;
}

/**
 * points: [{date, time?, value}] ; from/to: 'YYYY-MM-DD' ; min/max: limites fixos do eixo (opcional)
 * mark: data do início do tratamento ; ref: {min,max} introduzidos pelo utilizador
 */
export function lineChart({ title, unit = '', points, from, to, mark, ref, min, max }) {
  const fig = el('figure', 'x-chart');
  const cap = el('figcaption', 'x-chart-head');
  const names = el('span', 'x-chart-title', title);
  if (unit) names.append(el('span', 'x-chart-unit', ` ${unit}`));
  const read = el('span', 'x-chart-read');
  cap.append(names, read);
  fig.append(cap);
  const pts = points.filter((p) => p.value != null && Number.isFinite(p.value) && p.date >= from && p.date <= to)
    .sort((a, b) => (a.date + (a.time || '12:00')).localeCompare(b.date + (b.time || '12:00')));
  if (!pts.length) { fig.append(el('p', 'x-chart-none', 'Sem valores neste período.')); return fig; }

  const W = 350, H = 178, L = 40, R = 12, T = 20, B = 24;
  const vals = pts.map((p) => p.value);
  const refs = [ref?.min, ref?.max].filter((v) => v != null);
  let lo = min ?? Math.min(...vals, ...refs), hi = max ?? Math.max(...vals, ...refs);
  if (min == null && lo === hi) { const d = Math.abs(lo) * 0.05 || 1; lo -= d; hi += d; }
  let ty = ticks(lo, hi);
  if (min != null) ty = ty.filter((v) => v >= min && v <= max);
  if (min == null && Math.min(...vals, ...refs) >= 0) ty = ty.filter((v) => v >= 0);
  lo = Math.min(ty[0], lo); hi = Math.max(ty.at(-1), hi);
  const days = diffDays(from, to) + 1;
  const X = (p) => L + ((diffDays(from, p.date) + frac(p.time)) / days) * (W - L - R);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': `${title}, ${pts.length} valores de ${dayMonth(from)} a ${dayMonth(to)}. Valores na tabela abaixo.` });
  for (const v of ty) {
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'x-grid' }));
    svg.append(s('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, fmtNum(v)));
  }
  // Datas no eixo: até 4, em dias inteiros
  const step = Math.max(1, Math.ceil(days / 4));
  for (let i = 0; i < days; i += step) {
    const x = L + ((i + 0.5) / days) * (W - L - R);
    svg.append(s('text', { x: Math.min(x, W - R - 16), y: H - 6, 'text-anchor': 'middle' }, dayMonth(addDays(from, i))));
  }
  for (const [v, name] of [[ref?.min, 'mín.'], [ref?.max, 'máx.']]) {
    if (v == null) continue;
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'x-ref' }));
    svg.append(s('text', { x: W - R, y: Y(v) + (name === 'mín.' ? 13 : -4), 'text-anchor': 'end' }, `ref. ${name} ${fmtNum(v)}`));
  }
  if (mark && mark >= from && mark <= to) {
    const x = L + (diffDays(from, mark) / days) * (W - L - R);
    svg.append(s('line', { x1: x, x2: x, y1: T - 4, y2: H - B, class: 'x-mark' }));
    const right = x > W * 0.6;
    svg.append(s('text', { x: right ? x - 4 : x + 4, y: 11, 'text-anchor': right ? 'end' : 'start' }, 'Início do tratamento'));
  }
  const segs = segments(pts);
  const dense = pts.length > 45;
  for (const seg of segs) {
    if (seg.length > 1) svg.append(s('path', { d: seg.map((p, i) => `${i ? 'L' : 'M'}${X(p).toFixed(1)} ${Y(p.value).toFixed(1)}`).join(''), class: 'x-line' }));
    for (const p of seg) if (!dense || seg.length === 1) svg.append(s('circle', { cx: X(p), cy: Y(p.value), r: 4, class: 'x-dot' }));
  }
  const cross = s('line', { y1: T, y2: H - B, class: 'x-cross', visibility: 'hidden' });
  const sel = s('circle', { r: 6, class: 'x-sel', visibility: 'hidden' });
  svg.append(cross, sel);
  const show = (i, mark_ = true) => {
    const p = pts[i]; cur = i;
    read.textContent = `${fmtNum(p.value)} · ${dayMonth(p.date)}${p.time ? ` ${p.time}` : ''}`;
    if (!mark_) return;
    for (const [k, v] of [['x1', X(p)], ['x2', X(p)], ['visibility', 'visible']]) cross.setAttribute(k, v);
    for (const [k, v] of [['cx', X(p)], ['cy', Y(p.value)], ['visibility', 'visible']]) sel.setAttribute(k, v);
  };
  let cur = pts.length - 1;
  show(cur, false);
  const pick = (ev) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * W;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(X(p) - x) < Math.abs(X(pts[best]) - x)) best = i; });
    show(best);
  };
  svg.addEventListener('pointerdown', pick);
  svg.addEventListener('pointermove', pick);
  svg.addEventListener('keydown', (ev) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (d) { ev.preventDefault(); show(Math.max(0, Math.min(pts.length - 1, cur + d))); }
  });
  fig.append(svg);

  const det = el('details', 'x-values');
  det.append(el('summary', '', `Valores (${pts.length})`));
  const tb = el('table');
  tb.append(el('caption', 'x-sr', `${title} ${unit}`));
  for (const p of [...pts].reverse()) {
    const tr = el('tr');
    tr.append(el('td', '', `${dayMonth(p.date)}${p.time ? `, ${p.time}` : ''}`), el('td', 'x-num', fmtNum(p.value)));
    tb.append(tr);
  }
  det.append(tb);
  fig.append(det);
  return fig;
}
