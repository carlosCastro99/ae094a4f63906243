// Digitalizar um papel a partir de uma fotografia: encontra a folha, endireita-a e clareia o fundo. Tudo neste telemóvel.
// Cantos: [[x, y] × 4] em frações da imagem, por ordem: cima-esquerda, cima-direita, baixo-direita, baixo-esquerda.
export const WHOLE = [[0, 0], [1, 0], [1, 1], [0, 1]];
const lum = (d, i) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

/**
 * Os cantos da folha, ou null. Primeiro pela mancha clara, que chega numa mesa escura; se não der, pelas linhas das bordas,
 * que servem para uma folha branca numa mesa branca. Uma mancha do tamanho da fotografia não é uma folha encontrada.
 */
export function findPage(img) {
  const E = edges(img), px = (c) => c.map(([x, y]) => [x * (img.width - 1), y * (img.height - 1)]);
  const spot = brightPage(img);
  if (spot && polygon(spot) < 0.93) { const s = sides(E, px(spot)); if (s.every((v) => v > 0.4)) return spot; }
  const c = linePage(E);
  return c && c.map(([x, y]) => [Math.min(1, Math.max(0, x / (img.width - 1))), Math.min(1, Math.max(0, y / (img.height - 1)))]);
}

/** Bordas: força (0 a 1, já descontado o ruído) e direção em cada ponto. Uma borda fraca mas contínua vale quase tanto como uma forte. */
function edges({ data, width: W, height: H }) {
  const n = W * H; let g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) / 256;
  for (let k = 0; k < 2; k++) { // desfocar: 1 2 1 nas duas direções
    const a = new Float32Array(g), b = new Float32Array(g);
    for (let y = 0; y < H; y++) for (let x = 1; x < W - 1; x++) a[y * W + x] = (g[y * W + x - 1] + 2 * g[y * W + x] + g[y * W + x + 1]) / 4;
    b.set(a);
    for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x++) b[y * W + x] = (a[(y - 1) * W + x] + 2 * a[y * W + x] + a[(y + 1) * W + x]) / 4;
    g = b;
  }
  const m = new Float32Array(n), vx = new Float32Array(n), vy = new Float32Array(n), hist = new Uint32Array(2000);
  let cnt = 0;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, gx = (g[i + 1] - g[i - 1]) * 2 + g[i - W + 1] - g[i - W - 1] + g[i + W + 1] - g[i + W - 1], gy = (g[i + W] - g[i - W]) * 2 + g[i + W - 1] - g[i - W - 1] + g[i + W + 1] - g[i - W + 1];
    const v = Math.hypot(gx, gy) / 8; m[i] = v;
    if (v) { vx[i] = gx / v / 8; vy[i] = gy / v / 8; }
    hist[Math.min(1999, (v * 50) | 0)]++; cnt++;
  }
  let med = 0; for (let s = 0; med < 1999 && (s += hist[med]) < cnt / 2; med++);
  const low = Math.max(0.25, (med / 50) * 2), e = new Float32Array(n);
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { // só o cume de cada borda
    const i = y * W + x, d = Math.abs(vx[i]) > Math.abs(vy[i]) ? 1 : W;
    if (m[i] > low && m[i] >= m[i - d] && m[i] >= m[i + d]) e[i] = Math.min(1, 0.6 + 0.4 * (m[i] - low) / (3 * low));
  }
  return { e, vx, vy, W, H };
}
/** Que parte do segmento tem uma borda por baixo, com a mesma direção. */
const FLAT = [1, 1, 1], SHARP = [1, 0.8, 0.4]; // quanto vale uma borda a 0, 1 ou 2 pontos da linha
function support({ e, vx, vy, W, H }, [x0, y0], [x1, y1], near = FLAT) {
  const len = Math.hypot(x1 - x0, y1 - y0), N = Math.max(12, Math.min(90, Math.round(len / 3))), nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
  let s = 0;
  for (let k = 0; k < N; k++) {
    const t = (k + 0.5) / N, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    let b = 0;
    for (let o = -2; o <= 2; o++) {
      const X = Math.round(x + nx * o), Y = Math.round(y + ny * o);
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const i = Y * W + X;
      const v = e[i] * near[Math.abs(o)];
      if (v > b && Math.abs(vx[i] * nx + vy[i] * ny) > 0.85) b = v;
    }
    s += b;
  }
  return s / N;
}
const sides = (E, c) => c.map((p, i) => support(E, p, c[(i + 1) % 4]));

/** Quatro linhas compridas que fecham uma folha: transformada de Hough, e depois a melhor combinação. */
function linePage(E) {
  const { e, vx, vy, W, H } = E, R = Math.ceil(Math.hypot(W, H)), STEP = 1.5, LIM = 24, A = (2 * LIM) / STEP + 1;
  // Linha: cos·x + sin·y = r. base 0: bordas laterais; base 90: em cima e em baixo.
  const lines = (base) => {
    const acc = new Float32Array(A * (2 * R + 1)), trig = Array.from({ length: A }, (_, k) => { const a = ((base - LIM + k * STEP) * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; });
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      if (!e[i]) continue;
      for (let k = 0; k < A; k++) { const [c, s] = trig[k]; if (Math.abs(vx[i] * c + vy[i] * s) > 0.95) acc[k * (2 * R + 1) + Math.round(c * x + s * y) + R] += e[i]; }
    }
    const out = [], span = base ? W : H;
    while (out.length < 14) {
      let best = 0, at = -1;
      for (let i = 0; i < acc.length; i++) if (acc[i] > best) { best = acc[i]; at = i; }
      if (best < span * 0.12) break;
      const k = (at / (2 * R + 1)) | 0, r = at % (2 * R + 1);
      out.push([...trig[k], r - R]);
      for (let a = Math.max(0, k - 3); a <= Math.min(A - 1, k + 3); a++) for (let b = Math.max(0, r - 5); b <= Math.min(2 * R, r + 5); b++) acc[a * (2 * R + 1) + b] = 0;
    }
    return out;
  };
  const cross = ([a, b, r], [c, d, s]) => { const z = a * d - b * c; return [(r * d - b * s) / z, (a * s - r * c) / z]; };
  // Acertar cada borda, porque a transformada só vê passos de grau e meio.
  const fit = (c) => {
    const l = c.map((p, i) => {
      const q = c[(i + 1) % 4], len = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len;
      let top = -1, out = null;
      for (let a = -5; a <= 5; a++) for (let b = -5; b <= 5; b++) {
        const P = [p[0] + nx * a, p[1] + ny * a], Q = [q[0] + nx * b, q[1] + ny * b], s = support(E, P, Q, SHARP) - (Math.abs(a) + Math.abs(b)) * 1e-4;
        if (s > top) { top = s; out = [P, Q]; }
      }
      const [[a, b], [u, v]] = out, k = Math.hypot(u - a, v - b);
      return [(b - v) / k, (u - a) / k, (a * (b - v) + b * (u - a)) / k];
    }), r = l.map((x, i) => cross(l[(i + 3) % 4], x));
    return r.every(inside) && convex(r) ? r : c;
  };
  const V = lines(0), L = lines(90), inside = ([x, y]) => x > -W * 0.02 && y > -H * 0.02 && x < W * 1.02 && y < H * 1.02;
  let best = null;
  for (let i = 0; i < V.length; i++) for (let j = 0; j < V.length; j++) for (let k = 0; k < L.length; k++) for (let l = 0; l < L.length; l++) {
    if (i === j || k === l) continue;
    const c = [cross(V[i], L[k]), cross(V[j], L[k]), cross(V[j], L[l]), cross(V[i], L[l])]; // esquerda i, direita j, cima k, baixo l
    if (c[0][0] >= c[1][0] || c[0][1] >= c[3][1] || !c.every(inside) || !convex(c)) continue;
    const area = polygon(c) / (W * H);
    if (area < 0.18) continue;
    const s = sides(E, c), low = Math.min(...s), sum = s[0] + s[1] + s[2] + s[3];
    if (low < 0.5 || sum < 2.4) continue;
    const score = sum / 4 + low * 0.5 + area * 0.9; // entre duas possíveis, a de fora: uma tabela impressa também fecha um retângulo
    if (!best || score > best.score) best = { score, c };
  }
  if (!best) return null;
  // Um pouco para dentro: a borda mais forte é muitas vezes a da sombra, e não a do papel.
  const c = fit(best.c), mx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, my = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
  return c.map(([x, y]) => [mx + (x - mx) * 0.988, my + (y - my) * 0.988]);
}

/** A maior mancha clara, se tiver mesmo a forma de uma folha. */
function brightPage({ data, width: W, height: H }) {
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
export const polygon = (c) => Math.abs(c.reduce((s, [x, y], i) => { const [a, b] = c[(i + 1) % 4]; return s + x * b - a * y; }, 0)) / 2;
export const convex = (c) => c.every(([x, y], i) => { const [a, b] = c[(i + 1) % 4], [u, v] = c[(i + 2) % 4]; return (a - x) * (v - b) - (b - y) * (u - a) > 0; });

const A4 = Math.SQRT2;
const size = (W, H, corners) => {
  const c = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]), len = (a, b) => Math.hypot(c[a][0] - c[b][0], c[a][1] - c[b][1]);
  return [Math.max(len(0, 1), len(3, 2)), Math.max(len(0, 3), len(1, 2))];
};
/** O recorte tem proporções próximas de uma página A4, ao alto ou ao baixo? Um talão, por exemplo, não tem. */
export const looksA4 = (W, H, corners) => { const [w, h] = size(W, H, corners), r = Math.max(w, h) / Math.min(w, h); return r > 1.15 && r < 1.75; };

/** Endireita o que está entre os cantos. page: acerta o resultado para o formato A4. max: lado maior do resultado, em pixels. */
export function straighten({ data, width: W, height: H }, corners, page = false, max = 2200) {
  const c = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]);
  let [w, h] = size(W, H, corners);
  if (page) { if (h >= w) { w = Math.max(w, h / A4); h = w * A4; } else { h = Math.max(h, w / A4); w = h * A4; } }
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
