// Leitura das etiquetas de medicamentos no próprio telemóvel (Tesseract, em vendor/ocr). A foto nunca sai daqui e funciona sem rede.
// As etiquetas aparecem em qualquer direção: a foto é lida rodada em todas as direções, e cada palavra guarda o sítio onde está.
// É pelo sítio que se conta: o mesmo nome em cinco sítios são cinco etiquetas; o mesmo nome lido duas vezes no mesmo sítio é uma.
const DIR = new URL('../../vendor/ocr/', import.meta.url).href;
// 1.ª volta: a foto toda, em todas as direções, só para descobrir onde há texto e para que lado está virado.
// 2.ª volta: cada sítio, já direito e ampliado, lido de várias maneiras. mode: 'max' é o canal mais claro (tira a cor do papel);
// com flat, desconta-se o fundo, para plástico colorido, sombras e papel amarrotado.
const SCAN = { zoom: 1, step: 10, mode: 'gray', flat: true, threshold: '0' };
const CLOSE = [
  { mode: 'max', flat: false, threshold: '0', tilt: 0 }, { mode: 'max', flat: true, threshold: '2', tilt: 0 },
  { mode: 'gray', flat: true, threshold: '0', tilt: 3 }, { mode: 'max', flat: false, threshold: '2', tilt: -3 }
];

const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Só letras e números, com as trocas habituais do leitor desfeitas. */
export const key = s => plain(s).replace(/[!|]/g, 'l').replace(/[^a-z0-9+]/g, '');
/** Trocas habituais do leitor nas unidades: 'mo' por 'mg', 'mi' por 'ml', 't' por '+' entre duas dosagens. */
const units = s => s.replace(/(\d\s?)m[oq9](?![a-z\d])/gi, '$1mg').replace(/(\d\s?)mi(?![a-z])/g, '$1ml').replace(/(\d\s?mg)t(?=\s?\d)/gi, '$1+').replace(/(\/\s?\d+\s?)m(?![a-z\d])/g, '$1ml');
const DOSE = /(?<![\d.,/])\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|g|ml|ui|%)(?![a-z])(?:\s?[+/]\s?\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|g|ml|ui|%)(?![a-z]))*/gi;
/** Dosagem dupla, como "80 mg+16 mg", mesmo com o "mg" e o "+" mal lidos. Só conta se várias leituras derem os mesmos números. */
const COMBO = /(?<![\d.,])(\d{1,4}(?:[.,]\d+)?)\s?(?:m[gqa9o]{1,2}|n9?g)\s?[t+]{1,2}\s?(\d{1,4}(?:[.,]\d+)?)(?!\d)/gi;
const NOT = /^(comp|capsul|soluc|injet|validad|lote|laborat|farmac|hospital|revestid|libertac|gastr|oral|uso|manter|crianc|embalag|medicament|generic|unidad|ampol|saquet|xarop|suspens)/;

/** Linhas lidas -> nomes e dosagens possíveis. line: {words: [{text, conf, x, y, w, h, a}]}; a é o ângulo da leitura, em radianos. */
export function pieces(lines) {
  const names = [], doses = [], nums = [], combos = [];
  const box = ws => { // centro e tamanho de várias palavras seguidas, no referencial da própria linha
    const a = ws[0].a, c = Math.cos(a), s = Math.sin(a), u = ws.map(w => w.x * c - w.y * s), v = ws.map(w => w.x * s + w.y * c);
    const l = Math.min(...ws.map((w, i) => u[i] - w.w / 2)), r = Math.max(...ws.map((w, i) => u[i] + w.w / 2)), m = v.reduce((x, y) => x + y) / v.length;
    return { x: (l + r) / 2 * c + m * s, y: -(l + r) / 2 * s + m * c, w: r - l, h: Math.max(...ws.map(w => w.h)), a, conf: Math.min(...ws.map(w => w.conf)) };
  };
  for (const { words } of lines) {
    const add = ws => {
      const text = ws.map(w => w.text).join('').replace(/[!|]/g, 'l').replace(/^[^\p{L}]+|[^\p{L}\p{N}]+$/gu, ''), k = key(text), b = box(ws);
      if (b.conf >= 15 && /[a-z]{5}/.test(k) && !/\d{2}/.test(k) && !NOT.test(k)) names.push({ ...b, text });
    };
    words.forEach(w => add([w]));
    // "A + B" é um só nome, mesmo que o leitor o tenha partido
    const glue = (p, q) => /[a-z]{2}/.test(plain(p.text)) && /[a-z]{2}/.test(plain(q.text)) && (/\+$/.test(p.text) || /^\+/.test(q.text) || Math.hypot(q.x - p.x, q.y - p.y) - (p.w + q.w) / 2 < 0.35 * Math.max(p.h, q.h));
    for (let i = 0; i < words.length; i++) {
      const ws = [words[i]];
      while (i + 1 < words.length && glue(words[i], words[i + 1])) ws.push(words[++i]);
      if (ws.length > 1 && /[a-z]{3}\+[a-z]{3}/.test(key(ws.map(w => w.text).join('')))) add(ws);
    }
    let str = ''; const at = [];
    for (const w of words) { at.push([str.length, w]); str += w.text + ' '; }
    const under = m => at.filter(([p, w]) => p < m.index + m[0].length && p + w.text.length > m.index).map(x => x[1]);
    for (const w of words) { const n = w.text.match(/^\d+(?:[.,]\d+)?/)?.[0]; if (n && w.conf >= 45) nums.push({ ...w, n: n.replace(',', '.') }); }
    for (const m of str.matchAll(COMBO)) combos.push({ ...box(under(m)), text: `${m[1]} mg+${m[2]} mg` });
    for (const m of units(str).matchAll(DOSE)) {
      const ws = under(m), b = box(ws);
      if (b.conf >= 40) doses.push({ ...b, first: ws[0], text: m[0].replace(/\s+/g, '').replace(/(\d)(?=[a-zµ%])/gi, '$1 ').replace(/\s?([+/])\s?/g, '$1') });
    }
  }
  return { names, doses, nums, combos };
}
/** Diferença de posição vista na direção em que a letra de n se lê: u para a direita, v para baixo. */
export const seen = (n, o) => { const dx = o.x - n.x, dy = o.y - n.y, c = Math.cos(n.a), s = Math.sin(n.a); return { u: dx * c - dy * s, v: dx * s + dy * c }; };

const near = (n, o, u, v) => { const d = seen(n, o); return Math.abs(d.u) < u && Math.abs(d.v) < v; };
/** Um nome por sítio, o mais bem lido, com as outras leituras desse sítio em alts, e uma dosagem por sítio. -> {names, doses} */
export function labels(lines) {
  const { names, doses, nums, combos } = pieces(lines), good = n => n.conf * Math.min(key(n.text).length, 24) ** 0.75, kept = [], spots = [];
  for (const n of names.sort((a, b) => good(b) - good(a))) {
    const same = kept.find(k => near(k, n, k.w * 0.6, k.h * 0.9)), alt = { text: n.text, conf: n.conf, sum: n.conf };
    if (!same) kept.push({ ...n, alts: [alt] });
    else { const x = same.alts.find(q => key(q.text) === key(n.text)); if (!x) same.alts.push(alt); else x.sum += n.conf; }
  }
  for (const d of doses.sort((a, b) => b.conf * b.text.length ** 2 - a.conf * a.text.length ** 2)) {
    const same = spots.find(k => near(k, d, Math.max(k.w, d.w) * 0.6, k.h * 0.9));
    if (same) { same.sum += d.conf; same.votes.set(d.text, (same.votes.get(d.text) || 0) + d.conf * d.text.length); } else spots.push({ ...d, sum: d.conf, votes: new Map([[d.text, d.conf * d.text.length]]) });
  }
  const pairs = [];
  for (const c of combos) { const same = pairs.find(k => near(k, c, Math.max(k.w, c.w) * 0.6, k.h)); if (same) same.all.push(c.text); else pairs.push({ ...c, all: [c.text] }); }
  const sure = pairs.flatMap(({ all, ...p }) => { const [first, second] = tally(all.map(t => [t, 1])); return first[1] >= 3 && first[1] >= 2 * (second?.[1] || 0) ? [{ ...p, text: first[0], conf: 90, sum: 90 * first[1] }] : []; });
  // O número de cada dosagem é o que mais leituras confirmam. Se estiver renhido, fica por ler: um número errado é pior do que nenhum.
  const single = spots.flatMap(({ votes, first, ...d }) => {
    if (sure.some(p => near(p, d, (p.w + d.w) / 2, p.h))) return [];
    // "10 ml" sozinho é um bocado de "... mg/10 ml"
    const text = tally([...votes].filter(([t]) => ![...votes.keys()].some(o => o.endsWith('/' + t))))[0][0], said = nums.filter(n => Math.abs(Math.sin((n.a - first.a) / 2)) < 0.15 && near(first, n, Math.max(first.w, n.w) * 0.6, first.h * 0.8)), [top, next] = tally(said.map(n => [n.n, n.conf]));
    if (!top || top[1] < (d.conf < 55 ? 130 : 85) || top[1] < 2 * (next?.[1] || 0)) return [];
    return [{ ...d, text: top[0] === text.match(/^[\d.,]+/)[0].replace(',', '.') ? text : text.replace(/^[\d.,]+/, top[0].replace('.', ',')) }];
  });
  return { names: kept.filter(k => k.alts.some(x => x.conf >= 60 || x.sum >= 90)) /* bem lido, ou lido igual várias vezes */, doses: [...sure, ...single] };
}
/** Soma os votos de cada texto, do mais votado para o menos. */
const tally = list => { const m = new Map(); for (const [t, n] of list) m.set(t, (m.get(t) || 0) + n); return [...m].sort((a, b) => b[1] - a[1]); };
/** Só volume, como "10 ml": é o tamanho da embalagem, não a dosagem. */
const VOLUME = /^[\d.,]+ ml$/i;
/** Dá a cada nome a dosagem que está junto dele. Um volume só serve para lá chegar à dosagem completa ("... mg/10 ml") da mesma etiqueta. left: dosagens bem lidas, longe de qualquer nome: são de etiquetas por reconhecer. */
export function match(names, doses) {
  const got = names.map(() => ''), from = names.map(() => null), dist = names.map(() => Infinity); let left = 0;
  for (const d of doses) {
    let best = -1, min = Infinity;
    names.forEach((n, i) => {
      if (/[a-z]{3}\+[a-z]{3}/.test(key(n.name || n.text)) && !d.text.includes('+')) return; // "A + B" com uma só dosagem lida: está incompleta
      const { u, v } = seen(n, d);
      if (v > -n.h && v < n.h * 3.5 && Math.abs(u) < (n.w + d.w) / 2 + n.h * 2 && Math.abs(Math.sin((d.a - n.a) / 2)) < 0.3 && Math.hypot(u, v) < min) { best = i; min = Math.hypot(u, v); }
    });
    if (best < 0) { if (!VOLUME.test(d.text) && d.conf >= 75 && d.sum >= 150 && !names.some(n => Math.hypot(n.x - d.x, n.y - d.y) < Math.max(n.w, n.h * 5))) left++; } else if (min < dist[best]) { dist[best] = min; got[best] = d.text; from[best] = d; }
  }
  got.forEach((t, i) => {
    if (!VOLUME.test(t)) return;
    const d = from[i], full = doses.filter(o => o.text.endsWith('/' + t) && !from.includes(o) && Math.abs(Math.sin((o.a - d.a) / 2)) < 0.3 && Math.hypot(o.x - d.x, o.y - d.y) < Math.max(o.h, d.h) * 8);
    got[i] = new Set(full.map(o => o.text)).size === 1 ? full[0].text : '';
  });
  return { doses: got, left };
}

const abort = signal => { if (signal?.aborted) throw new DOMException('cancelado', 'AbortError'); };
const gray = (d, i, mode) => mode === 'max' ? Math.max(d[i], d[i + 1], d[i + 2]) : (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
/** A foto em tons de cinzento, já preparada para uma leitura. */
function prepare(img, W, H, mode, flat) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  const im = g.getImageData(0, 0, W, H), d = im.data;
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = gray(d, i, mode);
  g.putImageData(im, 0, 0);
  if (flat) {
    const s = document.createElement('canvas'), k = Math.max(W, H) / 60; s.width = Math.ceil(W / k); s.height = Math.ceil(H / k); // fundo: a foto muito reduzida e outra vez ampliada
    const q = s.getContext('2d'); q.imageSmoothingQuality = 'high'; q.drawImage(c, 0, 0, s.width, s.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(s, 0, 0, W, H);
    const back = g.getImageData(0, 0, W, H).data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - Math.min(255, Math.max(0, back[i] - d[i]) * 4);
    g.putImageData(im, 0, 0);
    s.width = s.height = 0;
  }
  return c;
}
/** Janela da foto preparada, à volta de (x, y), rodada e ampliada, em PGM: o leitor abre-a sem descodificar nada. w e h já são os da janela rodada. */
function turned(src, { x, y, w, h, zoom, a }, canvas) {
  const W = canvas.width = Math.ceil(w * zoom), H = canvas.height = Math.ceil(h * zoom), g = canvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#dcdcdc'; g.fillRect(0, 0, W, H);
  g.imageSmoothingQuality = 'high'; g.translate(W / 2, H / 2); g.rotate(a); g.scale(zoom, zoom); g.drawImage(src, -x, -y);
  const { data } = g.getImageData(0, 0, W, H), head = new TextEncoder().encode(`P5\n${W} ${H}\n255\n`), out = new Uint8Array(head.length + W * H);
  out.set(head);
  for (let i = 0, o = head.length; i < data.length; i += 4) out[o++] = data[i];
  return { bytes: out, W, H };
}

/** Sítios com texto, a partir da 1.ª volta: centro, altura da letra e ângulo em que se lê melhor. */
export function spots(lines, max = 40) {
  const w = lines.flatMap(l => l.words).filter(x => /[a-z]{4}/.test(plain(x.text)) && x.conf > 15 && x.h > 5 && x.w > x.h), out = [];
  const score = x => Math.max(x.conf, 20) * Math.sqrt(Math.min(key(x.text).length, 16));
  for (const x of w.sort((a, b) => score(b) - score(a))) {
    if (out.length < max && !out.some(o => { const d = seen(o, x); return Math.abs(d.u) < o.w * 0.6 && Math.abs(d.v) < o.h * 1.5; })) out.push(x);
  }
  return out;
}

/** Leitor pronto a usar. Junta-se a list logo que existe, para quem chama o fechar no fim. */
async function newWorker(list) {
  const { default: T } = await import('../../vendor/ocr/tesseract.esm.min.js');
  const w = await T.createWorker('por', 1, { workerPath: DIR + 'worker.min.js', workerBlobURL: false, corePath: DIR + 'tesseract-core-simd-lstm.js', langPath: DIR.replace(/\/$/, ''), gzip: true, cacheMethod: 'none' });
  list.push(w);
  await w.setParameters({ tessedit_pageseg_mode: '11', debug_file: '/dev/null' }); // texto solto, sem ordem
  return w;
}

/** Lê a foto toda. -> {names, doses, W, H, reads}: nomes e dosagens com o texto e o sítio, numa foto de W por H. onProgress recebe de 0 a 1. */
export async function readLabels(blob, { signal, onProgress = () => {} } = {}) {
  const url = URL.createObjectURL(blob), img = new Image(), canvas = document.createElement('canvas'), workers = [], ready = new Map();
  try {
    img.src = url; await img.decode();
    const start = () => newWorker(workers);
    await Promise.all([start(), start()]);
    const fit = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight)), W = Math.round(img.naturalWidth * fit), H = Math.round(img.naturalHeight * fit);
    const source = (mode, flat) => { const k = mode + flat; if (!ready.has(k)) ready.set(k, prepare(img, W, H, mode, flat)); return ready.get(k); };
    /** jobs: {x, y, w, h, zoom, a, mode, flat, threshold} */
    const run = async (jobs, from, to) => {
      const lines = [], n = jobs.length; let done = 0;
      await Promise.all(workers.map(async w => {
        for (let j; (j = jobs.shift());) {
          abort(signal);
          await w.setParameters({ thresholding_method: j.threshold });
          const { zoom, a } = j, t = turned(source(j.mode, j.flat), j, canvas), c = Math.cos(a), s = Math.sin(a);
          const { data } = await w.recognize(t.bytes, {}, { blocks: true, text: false });
          for (const l of (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines)) {
            lines.push({ words: l.words.map(({ text, confidence, bbox: b }) => {
              const dx = (b.x0 + b.x1 - t.W) / 2, dy = (b.y0 + b.y1 - t.H) / 2;
              return { text, conf: confidence, a, w: (b.x1 - b.x0) / zoom, h: (b.y1 - b.y0) / zoom, x: (dx * c + dy * s) / zoom + j.x, y: (-dx * s + dy * c) / zoom + j.y };
            }) });
          }
          onProgress(from + (to - from) * ++done / n);
        }
      }));
      return lines;
    };
    const scan = [];
    for (let d = 0; d < 360; d += SCAN.step) {
      const a = d * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      scan.push({ ...SCAN, a, x: W / 2, y: H / 2, w: W * c + H * s, h: W * s + H * c });
    }
    const first = await run(scan, 0, 0.6);
    const places = spots(first), close = places.flatMap(o => {
      const w = Math.max(o.w * 3, o.h * 26), h = o.h * 14, zoom = Math.min(4, Math.max(1, 38 / o.h), 2000 / w);
      return CLOSE.map(c => ({ ...c, x: o.x, y: o.y, w, h, zoom, a: o.a + c.tilt * Math.PI / 180 }));
    });
    const second = await run(close, 0.6, 0.93);
    let lines = [...first, ...second], got = labels(lines);
    // 3.ª volta: onde se leu uma dosagem mas o nome ao lado ficou mal lido, lê-se outra vez essa etiqueta, com mais ampliação.
    const weak = got.doses.filter(d => /\d (mg|mcg|µg|g)/i.test(d.text) && !got.names.some(n => n.conf >= 85 && match([n], [d]).doses[0])).slice(0, 8);
    // E onde se leu bem um nome comprido sem dosagem certa.
    const bare = got.names.filter((n, i, all) => n.conf >= 60 && key(n.text).length >= 7 && !match(all, got.doses).doses[i] && !weak.some(d => near(n, d, n.w, n.h * 4))).slice(0, 4).map(n => ({ ...n, h: Math.min(n.h, n.w / 5) }));
    weak.push(...bare);
    if (weak.length) {
      const again = await run(weak.flatMap(o => [...CLOSE, { mode: 'gray', flat: false, threshold: '0', tilt: 1.5 }].map(c => { const w = Math.max(o.h * 26, o.w * 1.8); return { ...c, x: o.x, y: o.y, w, h: o.h * 12, zoom: Math.min(5, 52 / o.h, 2000 / w), a: o.a + c.tilt * Math.PI / 180 }; })), 0.93, 1);
      lines = [...lines, ...again]; got = labels(lines);
    }
    return { ...got, W, H, reads: { scan: first.length, spots: places.length, again: weak.length } };
  } finally {
    for (const c of [canvas, ...ready.values()]) c.width = c.height = 0;
    URL.revokeObjectURL(url);
    await Promise.allSettled(workers.map(w => w.terminate()));
  }
}

/** Cópia da folha sem os traços compridos das tabelas, que baralham o leitor. As letras são mais curtas e ficam. */
function unlined(bytes, W, H, long = Math.max(45, Math.round(Math.max(W, H) / 45))) {
  const out = bytes.slice(), base = bytes.length - W * H;
  const wipe = (i, step, n, side) => { for (let k = 0; k < n; k++) for (let o = -2; o <= 2; o++) { const q = i + k * step + o * side; if (q >= 0 && q < W * H) out[base + q] = 255; } };
  const scan = (lines, len, step, side) => {
    for (let l = 0; l < lines; l++) for (let k = 0, run = 0; k <= len; k++) {
      if (k < len && bytes[base + l * side + k * step] < 170) run++;
      else { if (run >= long) wipe(l * side + (k - run) * step, step, run, side); run = 0; }
    }
  };
  scan(H, W, 1, W); scan(W, H, W, 1);
  return out;
}
/**
 * Lê uma folha inteira, já direita ou deitada. good(words) diz se o lado está certo; sem nenhum lado bom, fica como está.
 * -> {turn: graus a rodar para a direita, tilt: inclinação das linhas em radianos, words: [{text, conf, x, y, w, h}] com o centro, W, H, gray}
 * gray: a folha a cinzento com o fundo descontado, um byte por ponto, já no lado escolhido.
 */
export async function readPage(blob, good, { signal, turns = [0, 90, 270, 180] } = {}) {
  const url = URL.createObjectURL(blob), img = new Image(), canvas = document.createElement('canvas'), workers = []; let src = null;
  try {
    img.src = url; await img.decode();
    const fit = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * fit), h = Math.round(img.naturalHeight * fit);
    src = prepare(img, w, h, 'gray', true);
    const reader = await newWorker(workers);
    let first = null;
    for (const turn of turns) {
      abort(signal);
      const side = turn % 180 !== 0, t = turned(src, { x: w / 2, y: h / 2, w: side ? h : w, h: side ? w : h, zoom: 1, a: turn * Math.PI / 180 }, canvas);
      const { data } = await reader.recognize(unlined(t.bytes, t.W, t.H), {}, { blocks: true, text: false }), slopes = [];
      const words = (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).flatMap(l => {
        const ws = l.words.map(({ text, confidence, bbox: b }) => ({ text, conf: confidence, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0 })), p = ws[0], q = ws[ws.length - 1];
        if (l.baseline && l.bbox.x1 - l.bbox.x0 > t.W * 0.06 && l.words.every(x => x.confidence > 50)) slopes.push(Math.atan2(l.baseline.y1 - l.baseline.y0, l.baseline.x1 - l.baseline.x0));
        else if (p && q.x - p.x > t.W * 0.15) slopes.push(Math.atan2(q.y - p.y, q.x - p.x));
        return ws;
      });
      slopes.sort((a, b) => a - b);
      const out = { turn, tilt: slopes[slopes.length >> 1] || 0, words, W: t.W, H: t.H, gray: t.bytes.subarray(t.bytes.length - t.W * t.H) };
      if (good(words)) return out;
      first ||= out;
    }
    return first;
  } finally {
    canvas.width = canvas.height = 0; if (src) src.width = src.height = 0;
    URL.revokeObjectURL(url);
    await Promise.allSettled(workers.map(w => w.terminate()));
  }
}

/** Lê bocados de uma folha já direita, ampliados e sem a tinta azul da caneta. src: a folha, k vezes maior do que a página dos rects [{x, y, w, h, s}]; s: inclinação da linha, e y é então a altura em que ela cruza a margem esquerda. -> palavras de cada bocado, da esquerda para a direita */
export async function readStrips(src, k, rects, big, { signal } = {}) {
  const workers = [], out = [], c = document.createElement('canvas');
  try {
    const reader = await newWorker(workers);
    await reader.setParameters({ tessedit_pageseg_mode: '7' }); // uma só linha
    const zoomOf = (r) => r.zoom || big;
    for (const r of rects) {
      abort(signal);
      const zoom = zoomOf(r), W = c.width = Math.ceil(r.w * zoom), H = c.height = Math.ceil(r.h * zoom), g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.imageSmoothingQuality = 'high';
      if (r.s) { const q = zoomOf(r) / k; g.setTransform(q, -r.s * q, 0, q, -r.x * q * k, -r.y * q * k); g.drawImage(src, 0, 0); g.resetTransform(); } else g.drawImage(src, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, W, H);
      const { data: d } = g.getImageData(0, 0, W, H), n = W * H, v = new Uint8Array(n), hist = new Uint32Array(256);
      for (let i = 0; i < n; i++) hist[v[i] = gray(d, i * 4, 'gray')]++;
      let paper = 255; for (let s = 0; paper > 0 && s < n * 0.4; paper--) s += hist[paper]; // tom do papel
      for (let i = 0; i < n; i++) if (isPen(d, i * 4, 20)) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const q = i + y * W + x; if (q >= 0 && q < n) v[q] = paper; }
      const head = new TextEncoder().encode(`P5\n${W} ${H}\n255\n`), bytes = new Uint8Array(head.length + n);
      bytes.set(head); bytes.set(v, head.length);
      const { data } = await reader.recognize(unlined(bytes, W, H, Math.round(45 * zoom)), {}, { blocks: true, text: false });
      out.push((data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).flatMap(l => l.words).map(({ text, confidence, bbox: b }) => ({ text, conf: confidence, x: r.x + (b.x0 + b.x1) / 2 / zoom, y: r.y + (b.y0 + b.y1) / 2 / zoom, w: (b.x1 - b.x0) / zoom, h: (b.y1 - b.y0) / zoom })).sort((a, b) => a.x - b.x));
    }
    return out;
  } finally { c.width = c.height = 0; await Promise.allSettled(workers.map(w => w.terminate())); }
}
/** Tinta azul de caneta, em RGBA. O papel à sombra também é azulado, mas claro. */
export const isPen = (d, i, min = 34) => d[i + 2] - d[i] > min && d[i + 2] >= d[i + 1] && d[i] < 165;
