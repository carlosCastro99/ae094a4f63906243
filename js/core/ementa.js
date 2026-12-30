// Folha semanal da ementa. A folha é uma foto de kind 'ementa', com menu: {start, boxes}:
//  start: a segunda-feira dessa semana; boxes: {0..6: [x, y, w, h]}, o retângulo de cada dia (0 = segunda), em frações da foto.
// A foto grava-se uma vez; os retângulos mudam-se com update. Tudo se faz neste telemóvel: a folha nunca sai dele.
import { all } from './db.js';
import { addDays, diffDays, canvasBlob } from './util.js';
import { readPage, key } from './ocr.js';

export const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const WORDS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'], MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monday = d => addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const nextMonday = d => addDays(monday(d), 7);

export const sheets = async () => (await all('photos')).filter(p => p.kind === 'ementa' && p.menu).sort((a, b) => b.menu.start.localeCompare(a.menu.start) || (a.time || '').localeCompare(b.time || ''));
const boxOf = (p, date) => p.menu.boxes?.[diffDays(p.menu.start, date)];

/** O retângulo de um dia, recortado da folha. Se houver mais do que uma folha com esse dia, ficam umas por baixo das outras. -> Blob ou null */
export async function dayMenu(date, list) {
  const parts = (list || await sheets()).filter(p => p.blob && boxOf(p, date)), cuts = [];
  for (const p of parts) {
    const url = URL.createObjectURL(p.blob), img = new Image();
    try {
      img.src = url; await img.decode();
      const [x, y, w, h] = boxOf(p, date), W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * W)); c.height = Math.max(1, Math.round(h * H));
      c.getContext('2d').drawImage(img, -Math.round(x * W), -Math.round(y * H)); cuts.push(c);
    } catch (e) { console.warn('ementa', e.name); } finally { URL.revokeObjectURL(url); }
  }
  if (!cuts.length) return null;
  const c = cuts.length === 1 ? cuts[0] : document.createElement('canvas');
  if (cuts.length > 1) {
    c.width = Math.max(...cuts.map(k => k.width)); c.height = cuts.reduce((n, k) => n + k.height, 0);
    const g = c.getContext('2d'); let y = 0;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    for (const k of cuts) { g.drawImage(k, 0, y); y += k.height; }
  }
  const blob = await canvasBlob(c, 0.9);
  for (const k of [c, ...cuts]) k.width = k.height = 0;
  return blob;
}

/** Roda a folha. deg: graus para a direita. -> {blob, w, h} */
export async function rotate(blob, deg) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    img.src = url; await img.decode();
    const side = Math.round(deg / 90) % 2 !== 0, W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = side ? H : W; c.height = side ? W : H;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(img, -W / 2, -H / 2);
    const out = { blob: await canvasBlob(c, 0.9), w: c.width, h: c.height };
    c.width = c.height = 0;
    return out;
  } finally { URL.revokeObjectURL(url); }
}

// ---- encontrar os dias
/** Diferem no máximo numa letra. */
const near = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
};
/** Nomes dos dias na folha: "Segunda-feira", "SEG", "2ª feira". -> [{d, x, y, w, h, conf}] */
export function labels(words) {
  const out = [];
  for (const w of words) {
    const k = key(w.text).replace(/feiras?$/, '');
    let d = k.length >= 5 ? WORDS.findIndex(x => k.startsWith(x) && k.length <= x.length + 10 || near(k, x)) : -1;
    if (d < 0 && /^(seg|ter|qua|qui|sex|sab|dom)$/.test(k) && w.conf > 40) d = WORDS.findIndex(x => x.startsWith(k));
    const n = d < 0 && w.text.match(/^([2-6])\s?[ªaº°.]/i);
    if (n && (/feira/i.test(w.text) || words.some(o => /^\W*feira/i.test(o.text) && Math.abs(o.y - w.y) < w.h && o.x > w.x && o.x - w.x < (o.w + w.w) / 2 + w.h * 1.5))) d = n[1] - 2;
    if (d >= 0) out.push({ d, x: w.x, y: w.y, w: w.w, h: w.h, conf: w.conf });
  }
  return out;
}
export const enough = words => new Set(labels(words).map(l => l.d)).size >= 3;

/** Segunda-feira da semana escrita na folha, pelas datas que lá estão, ou null. Só valem datas perto de hoje. */
export function weekOf(words, now) {
  const votes = new Map(), year = +now.slice(0, 4);
  const vote = (d, m) => {
    if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return;
    for (const y of [year - 1, year, year + 1]) {
      const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, n = diffDays(now, s);
      if (n >= -14 && n <= 28 && addDays(s, 0) === s) { const k = monday(s); votes.set(k, (votes.get(k) || 0) + 1); }
    }
  };
  words.forEach((w, i) => {
    for (const m of w.text.matchAll(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})(?:[/.-](?:20)?\d{2})?(?![\d/])/g)) vote(+m[1], +m[2]);
    const mo = MONTHS.indexOf(key(w.text));
    if (mo >= 0) for (const p of words.slice(Math.max(0, i - 2), i)) if (/^\d{1,2}$/.test(p.text)) vote(+p.text, mo + 1);
  });
  const next = nextMonday(now);
  return [...votes].sort((a, b) => b[1] - a[1] || (b[0] === next) - (a[0] === next) || b[0].localeCompare(a[0]))[0]?.[0] || null;
}

const clamp = (n, a, b) => Math.min(b, Math.max(a, n)), median = l => [...l].sort((a, b) => a - b)[l.length >> 1];
/** page: o que readPage devolve, já direito. -> {0..6: [x, y, w, h]} em frações; vazio se não se percebe a disposição da folha. */
export function findBoxes({ words, W, H, gray }) {
  const found = labels(words);
  if (new Set(found.map(l => l.d)).size < 3) return {};
  const u = median(found.map(l => l.h)), real = words.filter(w => w.conf > 50 && key(w.text).length > 1);
  const left = Math.max(0, Math.min(...real.map(w => w.x - w.w / 2)) - u), right = Math.min(W, Math.max(...real.map(w => w.x + w.w / 2)) + u), low = Math.min(H, Math.max(...real.map(w => w.y + w.h / 2)) + u);
  /** Quanto de um traço há em pos, entre a e b: por bocados, para aceitar uma linha um pouco torta. */
  const stroke = (pos, a, b, vertical) => {
    const n = 16, step = (b - a) / n; let hit = 0;
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let o = -4; o <= 4; o++) {
        const p = Math.round(pos) + o; let dark = 0, all = 0;
        if (p < 0 || p >= (vertical ? W : H)) continue;
        for (let q = Math.round(a + i * step); q < a + (i + 1) * step; q += 2) { all++; if (gray[vertical ? q * W + p : p * W + q] < 150) dark++; }
        if (all) best = Math.max(best, dark / all);
      }
      if (best > 0.7) hit++;
    }
    return hit / n;
  };
  /** O traço mais completo entre from e to; se houver vários iguais, o mais perto de want. Sem traço, want. */
  const snap = (from, to, a, b, vertical, want) => {
    let best = want, top = 0.6;
    for (let p = Math.ceil(from); p <= to; p += 3) {
      const s = stroke(p, a, b, vertical);
      if (s > top + 0.05 || (s > 0.6 && s >= top - 0.05 && Math.abs(p - want) < Math.abs(best - want))) { best = p; top = Math.max(s, top); }
    }
    return best;
  };
  /** Limites entre centros seguidos; nas pontas, à mesma distância. */
  const cuts = (c, a, b, vertical, max, mid = (p, q) => (p + q) / 2) => {
    const inner = c.slice(1).map((q, i) => snap(c[i] + u * 0.6, q - u * 0.6, a, b, vertical, mid(c[i], q))), gap = median(c.slice(1).map((q, i) => q - c[i])), n = c.length - 1;
    const e0 = inner[0] - gap, e1 = inner[n - 1] + gap;
    return [snap(Math.max(0, e0 - gap * 0.3), c[0] - u * 0.6, a, b, vertical, Math.max(0, e0)), ...inner, snap(c[n] + u * 0.6, Math.min(max, e1 + gap * 0.3), a, b, vertical, Math.min(max, e1))];
  };
  /** Dias que faltam pelo meio ou nas pontas, se os que há estão a distâncias regulares. */
  const fill = (list, ax, max) => {
    const m = new Map(list.map(l => [l.d, l]));
    if (m.size < 4 || list.some((l, i) => i && l.d <= list[i - 1].d)) return list;
    const steps = list.slice(1).map((l, i) => (l[ax] - list[i][ax]) / (l.d - list[i].d)), s = median(steps);
    if (steps.some(x => Math.abs(x - s) > s * 0.2)) return list;
    for (let d = 0; d < 7; d++) if (!m.has(d)) { const p = list.reduce((a, b) => Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a), at = p[ax] + (d - p.d) * s; if (at > s * 0.4 && at < max - s * 0.4) m.set(d, { ...p, d, [ax]: at }); }
    return [...m.values()].sort((a, b) => a[ax] - b[ax]);
  };
  const best = l => [...l.reduce((m, x) => (m.has(x.d) && m.get(x.d).conf >= x.conf ? m : m.set(x.d, x)), new Map()).values()];
  const rows = [];
  for (const l of [...found].sort((a, b) => a.y - b.y)) { const r = rows.find(q => Math.abs(median(q.map(x => x.y)) - l.y) < u * 1.6); r ? r.push(l) : rows.push([l]); }
  const lines = rows.map(best).filter(r => r.length > 1).map(r => r.sort((a, b) => a.x - b.x)), out = {};
  const put = (d, x0, y0, x1, y1) => {
    const o = out[d];
    if (o) { x0 = Math.min(x0, o[0]); y0 = Math.min(y0, o[1]); x1 = Math.max(x1, o[2]); y1 = Math.max(y1, o[3]); }
    out[d] = [x0, y0, x1, y1];
  };
  if (new Set(lines.flat().map(l => l.d)).size >= 3) { // os dias estão lado a lado: uma coluna por dia, com uma ou mais filas de dias
    const wide = Math.max(...lines.map(l => l.length));
    lines.forEach((l, i) => {
      const row = lines.length === 1 || l.length === wide && wide > 4 ? fill(l, 'x', W) : l, y = median(row.map(q => q.y)), next = lines[i + 1] && median(lines[i + 1].map(q => q.y));
      const end = next ? next - u : low, top = snap(Math.max(0, y - u * 3), y - u * 0.5, row[0].x, row[row.length - 1].x, false, Math.max(0, y - u * 1.2));
      const xs = cuts(row.map(q => q.x), y, Math.min(end, y + (end - y) * 0.6), true, W);
      // o fundo é o último traço que atravessa a tabela; o que vem depois (assinaturas, avisos) não é de nenhum dia
      let bottom = end;
      for (let p = end; p > y + u * 3; p -= 3) if (stroke(p, xs[0] + u, xs[xs.length - 1] - u, false) > 0.8) { bottom = p; break; }
      row.forEach((q, k) => put(q.d, xs[k], top, xs[k + 1], bottom));
    });
  } else { // um dia por baixo do outro
    const col = fill(best(found).sort((a, b) => a.y - b.y), 'y', H);
    if (col.some((l, i) => i && l.y - col[i - 1].y < u)) return {};
    const ys = cuts(col.map(l => l.y), left + u, right - u, false, H, (p, q) => q - Math.min(u * 1.2, (q - p) / 2));
    const x0 = snap(Math.max(0, left - u * 2), Math.max(1, Math.min(...col.map(l => l.x - l.w / 2))), ys[0], ys[ys.length - 1], true, left);
    const x1 = snap(right - u, Math.min(W, right + (right - left) * 0.15), ys[0], ys[ys.length - 1], true, right);
    col.forEach((l, k) => put(l.d, x0, ys[k], x1, ys[k + 1]));
  }
  const pad = u * 0.25;
  return Object.fromEntries(Object.entries(out).map(([d, [x0, y0, x1, y1]]) => {
    const a = clamp(x0 - pad, 0, W), b = clamp(y0 - pad, 0, H);
    return [d, [a / W, b / H, (clamp(x1 + pad, 0, W) - a) / W, (clamp(y1 + pad, 0, H) - b) / H]];
  }));
}

/** Endireita a folha e procura a semana e os dias. -> {blob?, w?, h? (só se foi preciso rodar), start ou null, boxes} */
export async function readSheet(blob, now, signal) {
  let page = await readPage(blob, enough, { signal }), fixed = null;
  const deg = page.turn + (Math.abs(page.tilt) > 0.008 && Math.abs(page.tilt) < 0.3 ? -page.tilt * 180 / Math.PI : 0);
  if (enough(page.words) && deg) { fixed = await rotate(blob, deg); page = await readPage(fixed.blob, () => true, { signal, turns: [0] }); }
  return { ...(fixed || {}), start: weekOf(page.words, now), boxes: findBoxes(page) };
}
