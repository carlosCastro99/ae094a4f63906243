// Folha semanal da ementa. A folha é uma foto de kind 'ementa', com menu: {start, boxes, cut, text}:
//  start: a segunda-feira dessa semana; boxes: {0..6: [x, y, w, h]}, o retângulo de cada dia (0 = segunda), em frações da foto.
//  cut: a que largura da foto acaba o almoço e começa o jantar, se estiverem lado a lado (ou null);
//  text: {0..6: {a, j}}, o que está escolhido ao almoço e ao jantar, em texto. É uma ajuda: mostra-se sempre com o recorte.
// A foto grava-se uma vez; os retângulos mudam-se com update. Tudo se faz neste telemóvel: a folha nunca sai dele.
import { all } from './db.js';
import { addDays, diffDays, canvasBlob } from './util.js';
import { readPage, readStrips, isPen, key } from './ocr.js';

export const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const WORDS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'], MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monday = d => addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const nextMonday = d => addDays(monday(d), 7);

export const sheets = async () => (await all('photos')).filter(p => p.kind === 'ementa' && p.menu).sort((a, b) => b.menu.start.localeCompare(a.menu.start) || (a.time || '').localeCompare(b.time || ''));
/** O que está escolhido nesse dia, em texto: {a, j}. */
export const dayText = (date, list) => list.map(p => p.menu.text?.[diffDays(p.menu.start, date)]).find(t => t && (t.a || t.j)) || null;
const boxOf = (p, date) => p.menu.boxes?.[diffDays(p.menu.start, date)];

/** O retângulo de um dia, recortado da folha. Se houver mais do que uma folha com esse dia, ficam umas por baixo das outras.
 * tall: também põe o jantar por baixo do almoço, para se ler bem num ecrã estreito. -> Blob ou null */
export async function dayMenu(date, list, tall = false) {
  const parts = (list || await sheets()).filter(p => p.blob && boxOf(p, date)), cuts = [];
  for (const p of parts) {
    const url = URL.createObjectURL(p.blob), img = new Image();
    try {
      img.src = url; await img.decode();
      const [x, y, w, h] = boxOf(p, date), W = img.naturalWidth, H = img.naturalHeight, { cut } = p.menu;
      for (const [x0, x1] of tall && cut > x + w * 0.25 && cut < x + w * 0.75 ? [[x, cut], [cut, x + w]] : [[x, x + w]]) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round((x1 - x0) * W)); c.height = Math.max(1, Math.round(h * H));
        c.getContext('2d').drawImage(img, -Math.round(x0 * W), -Math.round(y * H)); cuts.push(c);
      }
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

// ---- folha com uma ficha por refeição: almoços numa coluna, jantares noutra, um dia por linha
/** Uma ficha por refeição, a partir das palavras "Almoço" e "Jantar" e da data que está na mesma linha. -> [{d, m: 'a'|'j', x, y, ...}] ou null */
export function findCards(words, start) {
  const u = median(words.filter(w => w.conf > 80 && key(w.text).length > 3).map(w => w.h)) || 14, days = labels(words), out = [];
  const pitches = [];
  for (const [m, name] of [['a', 'almoco'], ['j', 'jantar']]) {
    const l = words.filter(w => near(key(w.text), name)).sort((a, b) => a.y - b.y).map(w => {
      const row = o => o.x < w.x && Math.abs(o.y - w.y) < u * 1.8, by = (a, b) => b.x - a.x;
      const date = words.filter(o => row(o) && /^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(o.text)).sort(by)[0], lab = days.filter(row).sort(by)[0];
      const said = [];
      if (date && start) for (let i = 0; i < 7; i++) if (addDays(start, i).slice(5) === date.text.split(/[/.-]/).slice(0, 2).reverse().map(x => x.padStart(2, '0')).join('-')) said.push(i);
      if (lab && w.x - lab.x < u * 25) said.push(lab.d);
      return { x: w.x, y: w.y, said };
    });
    if (l.length < 4) return null;
    const p = median(l.slice(1).map((c, i) => c.y - l[i].y)); // a maioria das fichas seguidas está à mesma distância
    if (p < u * 5) return null;
    // Uma data mal lida não pode trocar os dias: vale a ordem das fichas, acertada pelo que a maioria diz.
    const rows = l.map(c => Math.round((c.y - l[0].y) / p)), votes = new Map();
    l.forEach((c, i) => { for (const d of c.said) votes.set(d - rows[i], (votes.get(d - rows[i]) || 0) + 1); });
    const [first, n] = [...votes].sort((a, b) => b[1] - a[1])[0] || [];
    if (!(n >= 3)) return null;
    pitches.push(p);
    for (let d = 0; d < 7; d++) { // a que faltar fica à distância das outras
      const i = rows.indexOf(d - first), near = rows.map((r, k) => k).sort((a, b) => Math.abs(rows[a] - d + first) - Math.abs(rows[b] - d + first))[0];
      out.push({ d, m, x: l[i < 0 ? near : i].x, y: i < 0 ? l[near].y + (d - first - rows[near]) * p : l[i].y });
    }
  }
  const p = median(pitches);
  return out.some(c => out.some(o => o !== c && o.m === c.m && Math.abs(o.y - c.y) < p * 0.6)) ? null : { cards: out, p, u };
}

/** Palavras que o leitor troca muitas vezes nestas folhas. */
const FIX = { came: 'carne', cames: 'carnes', fomo: 'forno', amoz: 'arroz', lea: 'Leg.', cania: 'Canja', cicarne: 'c/carne', cicame: 'c/carne', ccarne: 'c/carne', ccame: 'c/carne', greihada: 'grelhada', c: 'c/' };
const tidy = ws => ws.map(w => FIX[key(w.text)] && !(key(w.text) === 'c' && /\./.test(w.text)) ? FIX[key(w.text)] : w.text).join(' ').replace(/[|\[\]{}_—“”"‘’=~*]+/g, '').replace(/\bc\/ (?=\p{L})/gu, 'c/ ').replace(/\s+([,.])/g, '$1').replace(/\s+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}.)]+$/gu, '').trim();
const isSlash = w => /^[bdf-hj-np-z]$/i.test(w.text) || key(w.text).replace(/[li1]/g, '') === '' && w.text.length <= 2;

/** "Legumes/" -> "Legumes" e "/". "c/carne" fica inteiro. */
const unglue = w => {
  const bits = w.text.replace(/[|\]]$/, '/').split(/(?<!^c)(\/)/i).filter(Boolean), n = bits.join('').length; let done = 0;
  return bits.map(text => { const x = w.x - w.w / 2 + w.w * (done + text.length / 2) / n; done += text.length; return { ...w, text, x, w: w.w * text.length / n }; });
};
/** O que está marcado em cada ficha: cruz no quadradinho antes do prato, ou círculo à volta de uma opção ou de uma sopa. canvas: a folha direita, de W por H; img: a mesma, no tamanho original. -> {0..6: {a, j}} */
export async function findChoices(canvas, img, { words, W, H }, { cards, p, u }, signal) {
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H), pen = new Uint8Array(W * H);
  let total = 0;
  for (let i = 0; i < pen.length; i++) if (isPen(data, i * 4)) { pen[i] = 1; total++; }
  const dark = i => (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  const col = m => cards.filter(c => c.m === m), split = (Math.max(...col('a').map(c => c.x)) + Math.min(...col('j').map(c => c.x))) / 2;
  const rel = c => ({ line: (c.lines ||= {}), all: words.filter(w => Math.abs(w.y - c.y - p * 0.38) < p * 0.55 && w.x < c.x + u * 5 && (c.m === 'a' || w.x > c.left0)) });
  // o lado esquerdo das fichas do jantar fica entre as duas colunas: vê-se pelas palavras "Opção" e "Sopa"
  const heads = words.filter(w => /^.{0,2}(pcao|sopa|opa)/.test(key(w.text)));
  for (const m of ['a', 'j']) {
    const xs = heads.filter(w => { const c = col(m)[0]; return w.x < c.x && (m === 'a' ? w.x < split * 0.6 : w.x > Math.min(...col('a').map(q => q.x))); }).map(w => w.x - w.w / 2);
    const left = xs.length ? median(xs) : m === 'a' ? 0 : Math.max(...col('a').map(c => c.x)) + u * 3;
    for (const c of col(m)) c.left0 = left - u * 1.5;
  }
  const at = (list, re, from, to, c) => list.filter(w => re.test(key(w.text)) && w.x - c.left0 < u * 6 && w.y > c.y + p * from && w.y < c.y + p * to)[0];
  const off = { opt: [], soup: [] };
  for (const c of cards) {
    const { all: list } = rel(c); c.words = list;
    c.opt = at(list, /^.{0,2}pcao/, 0.4, 0.75, c)?.y; c.soup = at(list, /^.?opa|^sopa/, 0.6, 0.98, c)?.y;
    if (c.opt) off.opt.push(c.opt - c.y); if (c.soup) off.soup.push(c.soup - c.y);
  }
  const dOpt = off.opt.length ? median(off.opt) : p * 0.58, dSoup = off.soup.length ? median(off.soup) : p * 0.8;
  for (const c of cards) { c.opt ??= c.y + dOpt; c.soup ??= c.y + dSoup; }
  const step = (dSoup - dOpt) / 2.2; // distância entre as duas linhas das opções
  const strips = [], want = [];
  const strip = (c, y, tag, x0 = c.left0) => { strips.push({ x: Math.max(0, x0), y: Math.max(0, y - u * 0.95), w: Math.min(W, c.x + u * 3.5) - Math.max(0, x0), h: u * 1.9 }); want.push({ c, tag, y }); };

  // ---- pratos: as linhas entre o nome e as opções
  for (const c of cards) {
    const rows = [];
    for (const w of c.words.filter(w => w.conf > 60 && /[a-z]{2}/.test(key(w.text)) && w.x < c.x - u * 3 && w.y > c.y + dOpt * 0.36 && w.y < c.opt - u * 0.9).sort((a, b) => a.y - b.y)) {
      const r = rows.find(q => Math.abs(q.y - w.y) < u * 0.75);
      if (r) { r.w.push(w); r.y = median(r.w.map(x => x.y)); } else rows.push({ y: w.y, w: [w] });
    }
    c.rows = rows.filter(r => r.w.length > 1).map(r => ({ y: r.y, left: Math.min(...r.w.filter(w => key(w.text).length > 2 || w.conf > 85).map(w => w.x - w.w / 2)) }));
    const left = median(c.rows.map(r => r.left));
    c.rows.forEach(r => {
      let blue = 0, black = 0, n = 0;
      const x0 = Math.max(0, Math.round(left - u * 2.9)), x1 = Math.round(left - u * 0.45);
      for (let y = Math.max(0, Math.round(r.y - u * 0.8)); y < Math.min(H, r.y + u * 0.8); y++) for (let x = x0; x < x1; x++) { const i = y * W + x; n++; blue += pen[i]; if (dark(i) < 110) black++; }
      r.blue = blue / n; r.black = black / n;
    });
    const pick = (k, min, times) => { const s = [...c.rows].sort((a, b) => b[k] - a[k]); return s.length > 1 && s[0][k] > min && s[0][k] > times * s[1][k] ? s[0] : null; };
    c.dish = pick('blue', 0.02, 2.5) || (total < W * H * 0.0004 ? pick('black', 0.2, 1.45) : null); // sem caneta azul, vale o quadradinho mais escuro
    c.dishLeft = left - u * 0.45;
    if (c.dish) strip(c, c.dish.y, 'dish', c.dishLeft);
  }

  // ---- opções e sopas: o texto é igual em todas as fichas; lê-se nas menos riscadas e usa-se o sítio de cada palavra
  const blueIn = (c, y) => { let n = 0; for (let j = Math.round(y - u); j < y + u; j++) for (let x = Math.max(0, Math.round(c.left0)); x < c.x + u * 3; x++) n += pen[j * W + x] || 0; return n; };
  const TAGS = [['opt1', c => c.opt], ['opt2', c => c.opt + step], ['soup', c => c.soup]];
  for (const [tag, y] of TAGS) for (const m of ['a', 'j']) for (const c of [...col(m)].sort((a, b) => blueIn(a, y(a)) - blueIn(b, y(b))).slice(0, 2)) strip(c, y(c), tag);
  const read = await readStrips(img, img.naturalWidth / W, strips, clamp(40 / u, 1.5, 3.5), { signal });
  const got = tag => want.map((q, i) => ({ ...q, words: read[i] })).filter(q => q.tag === tag);
  const quality = q => q.words.reduce((n, w) => n + (w.conf > 60 ? w.conf * key(w.text).length : 0), 0);
  /** O mesmo sítio, lido em todas as fichas: fica o texto com mais certeza somada. */
  const vote = (w, tag, m) => {
    const n = new Map(), y = TAGS.find(q => q[0] === tag)[1];
    const add = (o, c) => { const s = o.text.replace(/^[^\p{L}(]+|[^\p{L}).:]+$/gu, ''); if (s && Math.abs(o.x - c.left0 - w.x) < u * 0.8 && Math.abs(o.w - w.w) < u) n.set(s, (n.get(s) || 0) + o.conf); };
    if (isSlash(w)) return w.text;
    for (const c of col(m)) for (const o of c.words) if (Math.abs(o.y - y(c)) < u * 0.8) add(o, c);
    for (const q of got(tag)) if (q.c.m === m) for (const o of q.words) add(o, q.c);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || w.text;
  };
  const line = (tag, m) => { const q = got(tag).sort((a, b) => (b.c.m === m) - (a.c.m === m) || quality(b) - quality(a))[0]; return q ? q.words.map(w => ({ ...w, tag, x: w.x - q.c.left0 })).flatMap(unglue).map(w => ({ ...w, text: vote(w, tag, m) })) : []; };
  const items = m => {
    const split = ws => { const o = [[]]; for (const w of ws) { if (isSlash(w)) o.push([]); else o[o.length - 1].push(w); } return o.filter(x => x.some(w => key(w.text).length > 2)); };
    const l1 = line('opt1', m), l2 = line('opt2', m), stop = l2.findIndex(w => /^[({]|^.?sempre/.test(w.text));
    const first = ws => { const i = ws.findIndex(w => /:/.test(w.text)); return i >= 0 && i < 2 ? ws.slice(i + 1) : ws.filter(w => !/^.{0,2}(pcao|opa)$/.test(key(w.text))); };
    const o1 = split(first(l1)), last = o1[o1.length - 1], rest = l2.slice(0, stop < 0 ? 1 : stop).filter(w => key(w.text).length > 3);
    if (last) { while (last.length > 1 && key(last[last.length - 1].text).length < 4) last.pop(); last.push(...rest); } // a última opção acaba na linha de baixo
    return { opt: o1, soup: split(first(line('soup', m))) };
  };
  const lists = { a: items('a'), j: items('j') };

  // ---- círculos: manchas de tinta que passam à volta de uma palavra
  // O traço de um círculo é fino e claro: procura-se com duas exigências de cor, porque a mais larga pode juntá-lo a outros traços.
  const blobs = [], stack = [];
  for (const min of [18, 28]) {
    const fat = new Uint8Array(W * H);
    for (let i = 0; i < fat.length; i++) if (isPen(data, i * 4, min)) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const q = i + y * W + x; if (q >= 0 && q < fat.length) fat[q] = 1; }
    for (let s = 0; s < fat.length; s++) {
      if (fat[s] !== 1) continue;
      let x0 = W, x1 = 0, y0 = H, y1 = 0; stack.push(s); fat[s] = 2;
      while (stack.length) {
        const i = stack.pop(), x = i % W, y = (i - x) / W;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const q of [x && i - 1, x < W - 1 && i + 1, i - W, i + W]) if (q && fat[q] === 1) { fat[q] = 2; stack.push(q); }
      }
      if (x1 - x0 > u * 1.8 && y1 - y0 > u * 1.6) blobs.push({ x0, x1, y0, y1 });
    }
  }
  const ringed = (c, list, ys) => {
    let best = null, top = 0.55;
    for (const it of list) {
      // cada linha da opção conta por si: "Bife de frango" / "panado" pode ter dois círculos ou um só
      for (const tag of new Set(it.map(w => w.tag))) {
        const ws = it.filter(w => w.tag === tag), a = c.left0 + Math.min(...ws.map(w => w.x - w.w / 2)), b = c.left0 + Math.max(...ws.map(w => w.x + w.w / 2)), y = ys[tag];
        for (const r of blobs) {
          const cy = (r.y0 + r.y1) / 2, wide = r.x1 - r.x0;
          if (Math.abs(cy - y) > u * 1.3 || r.y1 - r.y0 > u * 5 || wide < (r.y1 - r.y0) * 0.9 || r.x0 < a - u * 2.2 || r.x1 > b + u * 2.2) continue; // um traço que vai muito além da palavra não é o círculo dela
          const share = Math.max(0, Math.min(b, r.x1) - Math.max(a, r.x0)) / (b - a), fit = share * Math.min(1, (b - a) / wide + 0.35);
          if (fit > top) { top = fit; best = it; }
        }
      }
    }
    if (best) return tidy(best);
    // As barras entre opções podem ter sido mal lidas: valem as palavras que estão mesmo dentro do círculo.
    for (const r of blobs) {
      const tag = Object.keys(ys).find(k => Math.abs((r.y0 + r.y1) / 2 - ys[k]) < u * 1.1), wide = r.x1 - r.x0;
      if (!tag || r.y1 - r.y0 > u * 5 || wide < (r.y1 - r.y0) * 0.9 || wide > u * 14) continue;
      const ws = list.flat().filter(w => w.tag === tag && c.left0 + w.x > r.x0 && c.left0 + w.x < r.x1 && !isSlash(w));
      if (ws.some(w => key(w.text).length > 4) && r.x0 > c.left0) return tidy(ws);
    }
    return '';
  };
  // Palavras bem lidas noutros sítios da folha corrigem as que diferem numa letra.
  const seen = new Map();
  for (const w of words) if (w.conf > 88 && /^\p{L}{4,}$/u.test(w.text.replace(/[,.]$/, ''))) { const s = w.text.replace(/[,.]$/, ''); seen.set(s, (seen.get(s) || 0) + 1); }
  const known = w => {
    const s = w.text.replace(/[,.]$/, ''), tail = w.text.slice(s.length);
    if (/\p{L}\d|\d\p{L}/u.test(s)) { // um número no meio de uma palavra é uma letra mal lida
      const o = [...seen.keys()].find(t => t.length === s.length && [...t].filter((c, i) => c === s[i]).length >= s.length * 0.65);
      if (o) return { ...w, text: o + tail };
    }
    if (key(s).length < 5 || seen.has(s) && w.conf > 80) return w;
    const o = [...seen].filter(([t, n]) => n > 1 && t !== s && near(key(t), key(s))).sort((a, b) => b[1] - a[1])[0];
    return o ? { ...w, text: o[0] + tail } : w;
  };
  /** Junta a leitura ampliada à da folha inteira: em cada sítio fica a palavra mais certa. */
  const dishText = (c, strip) => {
    const row = c.words.filter(w => Math.abs(w.y - c.dish.y) < u * 0.7 && w.conf > 50 && w.x > c.dishLeft), over = (a, b) => Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2) > Math.min(a.w, b.w) * 0.5;
    const ws = strip.filter(w => Math.abs(w.y - c.dish.y) < u * 0.9).map(w => { const o = row.filter(o => over(o, w)); return o.length === 1 && o[0].conf > Math.min(w.conf, 88) && Math.abs(o[0].w - w.w) < u ? { ...o[0] } : w; }).filter((w, k) => w.conf > 30 || k < 2 && key(w.text).length > 4);
    for (const o of row) if (!ws.some(w => over(o, w))) ws.push(o);
    ws.sort((a, b) => a.x - b.x);
    let end = ws.findIndex((w, i) => i && w.x - w.w / 2 - ws[i - 1].x - ws[i - 1].w / 2 > u * 1.6); if (end < 0) end = ws.length; // depois de um espaço grande já é a nota à mão
    while (end > 1 && !/\p{L}{3}/u.test(ws[end - 1].text)) end--;
    const s = tidy(ws.slice(0, end).filter(w => /\p{L}/u.test(w.text)).map(known)).replace(/ [éÉ] /g, ' e ').replace(/(?<= )(\p{L}+) (?=\1 )/gu, '');
    const sure = ws.slice(0, end), long = s.split(' ').filter(x => x.length > 3).length;
    if (long < 2 || sure.reduce((n, w) => n + w.conf, 0) / sure.length < 60) return `${c.rows.indexOf(c.dish) + 1}.º prato da lista`; // a cruz vê-se, o nome não se lê bem
    return s[0].toUpperCase() + s.slice(1);
  };
  const out = {};
  for (const c of cards) {
    const i = want.findIndex(q => q.c === c && q.tag === 'dish'), dish = i < 0 ? '' : dishText(c, read[i]);
    const opt = ringed(c, lists[c.m].opt, { opt1: c.opt, opt2: c.opt + step }), soup = ringed(c, lists[c.m].soup, { soup: c.soup });
    const text = [[dish, opt].filter(Boolean).join(' + '), soup && `Sopa: ${soup}`].filter(Boolean).join('. ');
    if (text) (out[c.d] ||= {})[c.m] = text;
  }
  return out;
}

/** Retângulo de cada dia, a toda a largura: a ficha do almoço e a do jantar. */
function cardBoxes({ words, W, H }, { cards, p, u }) {
  const real = words.filter(w => w.conf > 60 && key(w.text).length > 2 && w.y > Math.min(...cards.map(c => c.y)) - u * 2), left = Math.min(...real.map(w => w.x - w.w / 2)), right = Math.max(...cards.map(c => c.x)) + u * 6.5, out = {};
  for (let d = 0; d < 7; d++) {
    const ys = cards.filter(c => c.d === d).map(c => c.y), a = clamp(left - u, 0, W), b = clamp(Math.min(...ys) - p * 0.2, 0, H);
    out[d] = [a / W, b / H, (clamp(right, 0, W) - a) / W, (clamp(Math.max(...ys) + p * 0.82, 0, H) - b) / H];
  }
  return out;
}

/** Endireita a folha e procura a semana, os dias e o que está escolhido. -> {blob?, w?, h? (só se foi preciso rodar), start ou null, boxes, text, cut? (só numa folha com uma ficha por refeição)} */
export async function readSheet(blob, now, signal) {
  let page = await readPage(blob, enough, { signal }), fixed = null;
  const deg = page.turn + (Math.abs(page.tilt) > 0.008 && Math.abs(page.tilt) < 0.3 ? -page.tilt * 180 / Math.PI : 0);
  let start = weekOf(page.words, now), cards = null;
  if (enough(page.words)) {
    if (deg) {
      fixed = await rotate(blob, deg);
      const c = Math.cos(page.tilt), s = Math.sin(page.tilt), X = page.W / 2, Y = page.H / 2; // as palavras rodam com a folha, sem a ler outra vez
      if (deg !== page.turn) page.words = page.words.map(w => ({ ...w, x: X + (w.x - X) * c + (w.y - Y) * s, y: Y - (w.x - X) * s + (w.y - Y) * c }));
    }
    cards = findCards(page.words, start);
    if (!cards && deg) { page = await readPage(fixed.blob, () => true, { signal, turns: [0] }); start = weekOf(page.words, now) || start; cards = findCards(page.words, start); }
  }
  const out = { ...(fixed || {}), start };
  if (!cards) return { ...out, boxes: findBoxes(page), text: {} };
  const url = URL.createObjectURL(fixed?.blob || blob), img = new Image(), c = document.createElement('canvas');
  let text = {};
  try {
    img.src = url; await img.decode();
    c.width = page.W; c.height = page.H; c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, page.W, page.H);
    text = await findChoices(c, img, page, cards, signal);
  } catch (e) { if (signal?.aborted) throw e; console.warn('ementa: escolhas', e); } // os recortes não dependem disto
  finally { c.width = c.height = 0; URL.revokeObjectURL(url); }
  return { ...out, boxes: cardBoxes(page, cards), text, cut: (cards.cards.find(c => c.m === 'j').left0 || 0) / page.W || null };
}
