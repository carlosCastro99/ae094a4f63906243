// Digitalizar um papel a partir de uma fotografia: encontra a folha, endireita-a e clareia o fundo. Tudo neste telemóvel.
// Cantos: [[x, y] × 4] em frações da imagem, por ordem: cima-esquerda, cima-direita, baixo-direita, baixo-esquerda.
export const WHOLE = [[0, 0], [1, 0], [1, 1], [0, 1]];
const lum = (d, i) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

/** Os cantos da folha: a maior mancha clara, se tiver mesmo a forma de uma folha. Senão, null. */
export function findPage({ data, width: W, height: H }) {
  const n = W * H, g = new Uint8Array(n), hist = new Uint32Array(256);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // média 3×3, contra o ruído
    let s = 0, c = 0;
    for (let b = Math.max(0, y - 1); b <= Math.min(H - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(W - 1, x + 1); a++) { s += lum(data, (b * W + a) * 4); c++; }
    hist[g[y * W + x] = (s / c) | 0]++;
  }
  // Limiar de Otsu: separa o claro do escuro.
  let sum = 0, w0 = 0, s0 = 0, best = -1, cut = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  for (let i = 0; i < 256; i++) {
    w0 += hist[i]; s0 += i * hist[i];
    if (!w0 || w0 === n) continue;
    const d = s0 / w0 - (sum - s0) / (n - w0), v = w0 * (n - w0) * d * d;
    if (v > best) { best = v; cut = i; }
  }
  const seen = new Uint8Array(n), stack = new Int32Array(n);
  let top = null;
  for (let i = 0; i < n; i++) {
    if (seen[i] || g[i] <= cut) continue;
    let sp = 0, size = 0; stack[sp++] = i; seen[i] = 1;
    const q = [[1e9], [-1e9], [-1e9], [1e9]]; // extremos de x+y e x−y: os quatro cantos
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p / W) | 0, a = x + y, b = x - y;
      size++;
      if (a < q[0][0]) q[0] = [a, x, y];
      if (b > q[1][0]) q[1] = [b, x, y];
      if (a > q[2][0]) q[2] = [a, x, y];
      if (b < q[3][0]) q[3] = [b, x, y];
      if (x && !seen[p - 1] && g[p - 1] > cut) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < W - 1 && !seen[p + 1] && g[p + 1] > cut) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y && !seen[p - W] && g[p - W] > cut) { seen[p - W] = 1; stack[sp++] = p - W; }
      if (y < H - 1 && !seen[p + W] && g[p + W] > cut) { seen[p + W] = 1; stack[sp++] = p + W; }
    }
    if (!top || size > top.size) top = { size, q };
  }
  if (!top) return null;
  const c = top.q.map(([, x, y]) => [x, y]), area = polygon(c);
  // Pequena demais, ou a mancha não enche o quadrilátero nem cabe nele: não é uma folha.
  if (area < n * 0.15 || top.size < area * 0.72 || top.size > area * 1.12 || !convex(c)) return null;
  return c.map(([x, y]) => [x / (W - 1), y / (H - 1)]);
}
const polygon = (c) => Math.abs(c.reduce((s, [x, y], i) => { const [a, b] = c[(i + 1) % 4]; return s + x * b - a * y; }, 0)) / 2;
export const convex = (c) => c.every(([x, y], i) => { const [a, b] = c[(i + 1) % 4], [u, v] = c[(i + 2) % 4]; return (a - x) * (v - b) - (b - y) * (u - a) > 0; });

/** Endireita o que está entre os cantos. max: lado maior do resultado, em pixels. */
export function straighten({ data, width: W, height: H }, corners, max = 2200) {
  const c = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]), len = (a, b) => Math.hypot(c[a][0] - c[b][0], c[a][1] - c[b][1]);
  let w = Math.max(len(0, 1), len(3, 2)), h = Math.max(len(0, 3), len(1, 2));
  const k = Math.min(1, max / Math.max(w, h));
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  // Do quadrado unitário para o quadrilátero (Heckbert).
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, det = dx1 * dy2 - dx2 * dy1;
  const G = (sx * dy2 - dx2 * sy) / det, K = (dx1 * sy - sx * dy1) / det;
  const A = x1 - x0 + G * x1, B = x3 - x0 + K * x3, D = y1 - y0 + G * y1, E = y3 - y0 + K * y3;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
    const u = w > 1 ? x / (w - 1) : 0, v = h > 1 ? y / (h - 1) : 0, z = G * u + K * v + 1;
    const X = Math.min(W - 1, Math.max(0, (A * u + B * v + x0) / z)), Y = Math.min(H - 1, Math.max(0, (D * u + E * v + y0) / z));
    const xi = Math.min(W - 2, X | 0), yi = Math.min(H - 2, Y | 0), fx = X - xi, fy = Y - yi, i = (yi * W + xi) * 4, j = i + W * 4;
    for (let q = 0; q < 3; q++) out[o + q] = (data[i + q] * (1 - fx) + data[i + 4 + q] * fx) * (1 - fy) + (data[j + q] * (1 - fx) + data[j + 4 + q] * fx) * fy;
    out[o + 3] = 255;
  }
  return new ImageData(out, w, h);
}

/** Tira as sombras: o papel fica branco e a tinta mantém a cor. Altera a própria imagem. */
export function whiten(img) {
  const { data, width: W, height: H } = img, S = Math.max(8, Math.round(Math.max(W, H) / 48)), w = Math.ceil(W / S), h = Math.ceil(H / S);
  let bg = new Float32Array(w * h * 3);
  for (let by = 0; by < h; by++) for (let bx = 0; bx < w; bx++) {
    const xe = Math.min(W, (bx + 1) * S), ye = Math.min(H, (by + 1) * S), hist = new Uint16Array(256);
    let cnt = 0;
    for (let y = by * S; y < ye; y += 2) for (let x = bx * S; x < xe; x += 2) { hist[lum(data, (y * W + x) * 4)]++; cnt++; }
    let t = 255, acc = 0; // o papel é o quinto mais claro de cada quadrado
    while (t > 0 && (acc += hist[t]) < cnt * 0.2) t--;
    let r = 0, g = 0, b = 0, m = 0;
    for (let y = by * S; y < ye; y += 2) for (let x = bx * S; x < xe; x += 2) { const i = (y * W + x) * 4; if (lum(data, i) >= t) { r += data[i]; g += data[i + 1]; b += data[i + 2]; m++; } }
    bg.set([r / m, g / m, b / m], (by * w + bx) * 3);
  }
  // Um quadrado todo tapado por tinta usa o papel dos vizinhos; depois suaviza-se.
  for (const mode of ['max', 'mean']) {
    const nx = new Float32Array(bg.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let q = 0; q < 3; q++) {
      let v = 0, c = 0;
      for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) { const z = bg[(b * w + a) * 3 + q]; v = mode === 'max' ? Math.max(v, z) : v + z; c++; }
      nx[(y * w + x) * 3 + q] = mode === 'max' ? v : v / c;
    }
    bg = nx;
  }
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / S - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / S - 0.5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0, i = (y * W + x) * 4;
      for (let q = 0; q < 3; q++) {
        const p = (bg[(y0 * w + x0) * 3 + q] * (1 - tx) + bg[(y0 * w + x1) * 3 + q] * tx) * (1 - ty) + (bg[(y1 * w + x0) * 3 + q] * (1 - tx) + bg[(y1 * w + x1) * 3 + q] * tx) * ty;
        const v = data[i + q] * Math.min(3, 255 / Math.max(1, p));
        data[i + q] = 255 - (255 - v) * 1.2 + 6; // um pouco mais de contraste; o Uint8Clamped corta o excesso
      }
    }
  }
  return img;
}
