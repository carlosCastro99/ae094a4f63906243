// Geometria do alinhamento. Só semelhança (rotação, escala igual nos dois eixos, translação): o rosto nunca é deformado.

/** Garante l = olho que aparece à esquerda na imagem. */
export function orderEyes(eyes) {
  if (!eyes?.l || !eyes?.r) return null;
  const { l, r } = eyes;
  if (![l.x, l.y, r.x, r.y].every(Number.isFinite)) return null;
  return l.x <= r.x ? { l, r } : { l: r, r: l };
}

/** Enquadramento sem alinhar: cobre o quadro, centrado. Matriz canvas [a,b,c,d,e,f]. */
export function coverMatrix(w, h, W, H) {
  const k = Math.max(W / w, H / h);
  return [k, 0, 0, k, (W - w * k) / 2, (H - h * k) / 2];
}
const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

const median = (a) => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Posição-alvo dos olhos: a mediana da posição natural em todas as fotos, para cortar o menos possível. */
export function eyeTarget(photos, W, H) {
  const xs = [], ys = [], ds = [];
  for (const p of photos) {
    const eyes = orderEyes(p.eyes);
    if (!eyes) continue;
    const m = coverMatrix(p.w, p.h, W, H);
    const [lx, ly] = apply(m, eyes.l.x * p.w, eyes.l.y * p.h);
    const [rx, ry] = apply(m, eyes.r.x * p.w, eyes.r.y * p.h);
    xs.push((lx + rx) / 2); ys.push((ly + ry) / 2); ds.push(Math.hypot(rx - lx, ry - ly));
  }
  if (!xs.length) return null;
  return { x: median(xs), y: median(ys), d: median(ds) };
}

/** Matriz que leva os olhos da foto (w x h) à posição-alvo, na horizontal. */
export function alignMatrix(eyesIn, w, h, W, H, target) {
  const eyes = orderEyes(eyesIn);
  if (!eyes || !target) return coverMatrix(w, h, W, H);
  const lx = eyes.l.x * w, ly = eyes.l.y * h, rx = eyes.r.x * w, ry = eyes.r.y * h;
  const dist = Math.hypot(rx - lx, ry - ly);
  if (dist < 2) return coverMatrix(w, h, W, H);
  const k = target.d / dist, ang = -Math.atan2(ry - ly, rx - lx);
  const a = k * Math.cos(ang), b = k * Math.sin(ang);
  const mx = (lx + rx) / 2, my = (ly + ry) / 2;
  return [a, b, -b, a, target.x - (a * mx - b * my), target.y - (b * mx + a * my)];
}
