// Lê folhas de análises em fotografias ou capturas de ecrã, neste telemóvel. Cada linha com números é lida duas vezes: a folha toda e depois a linha ampliada. Se não coincidem, há uma terceira.
import { readPage, readStrips } from '../core/ocr.js';
import { rotate } from '../core/ementa.js';
import { level, toRows } from '../core/labpdf.js';
import { autoPage } from './scan.js';

const legible = (w) => w.filter((x) => x.conf > 60 && x.text.length > 3).length > 12;
const corner = ({ text, conf, x, y, w, h }, run) => ({ text, conf, x: x - w / 2, y, w, h, run });
const WIDE = 2000; // todas as páginas ficam com esta largura, para as colunas de umas servirem às outras

async function once(blob, signal, whole) {
  let image = await autoPage(blob, { whole, max: 2600 });
  const r = await readPage(image.blob, legible, { signal }), part = image.part;
  if (r.turn) image = { ...(await rotate(image.blob, r.turn)), part };
  const { words, slope } = level(r.words.filter((w) => w.conf > 20 || /\d/.test(w.text)).map(corner), r.tilt), rows = toRows(words), at = [], rects = [];
  if (r.words.filter((w) => w.conf > 60 && /\p{L}{4}/u.test(w.text)).length < 2) return { words: [], again: new Map(), image, part: 0, slope: () => 0, wide: r.W }; // não é uma folha escrita
  rows.forEach((row, i) => {
    if (!row.words.some((w) => /\d/.test(w.text) || w.gap)) return;
    const hs = row.words.map((w) => w.h).sort((a, b) => a - b), tall = Math.max(10, hs[hs.length >> 1]);
    at.push(i); rects.push({ x: 0, y: row.y - tall, w: r.W, h: tall * 2, s: slope(row.y) || 1e-9, zoom: Math.min(4, Math.max(1, 40 / tall)) });
  });
  const url = URL.createObjectURL(image.blob), img = new Image(), k = WIDE / r.W, fit = (w) => ({ ...w, x: w.x * k, y: w.y * k, w: w.w * k, h: w.h * k });
  try {
    img.src = url; await img.decode();
    const ratio = img.naturalWidth / r.W, lines = (await readStrips(img, ratio, rects, 2, { signal })).map((l) => [l]);
    const nums = (l) => l.map((w) => w.text.replace(/[^\d.,<>]/g, '')).filter((t) => /\d/.test(t)).join(' '), odd = at.map((_, n) => n).filter((n) => nums(rows[at[n]].words) !== nums(lines[n][0]));
    (await readStrips(img, ratio, odd.map((n) => ({ ...rects[n], y: rects[n].y - rects[n].h * 0.1, h: rects[n].h * 1.2, zoom: rects[n].zoom * 1.35 })), 2, { signal })).forEach((l, i) => lines[odd[i]].push(l));
    return { words: words.map(fit), again: new Map(at.map((i, n) => [i, lines[n].map((l) => l.map(corner).map(fit))])), image: { blob: image.blob, w: image.w, h: image.h }, part, slope: (y) => slope(y / k), wide: r.W };
  } finally { URL.revokeObjectURL(url); }
}

const rich = (p) => [...p.again.values()].filter((l) => l[0].some((w) => /\d/.test(w.text) && w.conf > 60)).length;
/**
 * Uma imagem -> { words, again, image, part, wide, slope(y) }, com as medidas de uma página de largura WIDE. again: as outras leituras, linha a linha.
 * Se a folha encontrada é só uma parte da imagem, pode ser um quadro dentro dela: lê-se também a imagem toda e fica a que tem mais.
 */
export async function readPhoto(blob, { signal } = {}) {
  const p = await once(blob, signal, false);
  if (!p.part || (p.part >= 0.5 && rich(p) >= 3)) return p;
  const q = await once(blob, signal, true);
  return rich(q) > rich(p) ? q : p;
}
