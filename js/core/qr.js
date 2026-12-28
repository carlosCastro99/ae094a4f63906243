// QR code de entrada: procura-o na imagem escolhida, recorta-o e reduz até caber no script do Google. Tudo no telemóvel.
const MAX = 27000; // caracteres que o script aceita
let lib;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const pixels = c => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
async function load(src) {
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { throw new Error('não foi possível abrir esta imagem'); }
  return img;
}
function draw(img, x, y, w, h, W, H) {
  const c = canvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}
/** Tons de cinzento. Se a imagem já for quase só preto e branco (captura de ecrã), fica mesmo a preto e branco, que ocupa muito menos. */
function gray(c) {
  const g = c.getContext('2d'), d = pixels(c), p = d.data;
  let mid = 0;
  for (let i = 0; i < p.length; i += 4) { const y = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114; p[i] = p[i + 1] = p[i + 2] = y; if (y > 70 && y < 185) mid++; }
  g.putImageData(d, 0, 0);
  if (mid > p.length / 4 * 0.15) return null;
  const b = canvas(c.width, c.height), e = new ImageData(new Uint8ClampedArray(p), c.width, c.height);
  for (let i = 0; i < p.length; i += 4) e.data[i] = e.data[i + 1] = e.data[i + 2] = p[i] < 128 ? 0 : 255;
  b.getContext('2d').putImageData(e, 0, 0);
  return b;
}
const decode = c => { const d = pixels(c); return lib(d.data, d.width, d.height); };
const same = async (url, text) => { const i = await load(url), r = decode(draw(i, 0, 0, i.naturalWidth, i.naturalHeight, i.naturalWidth, i.naturalHeight)); return !!r && r.data === text; };

/** -> {image: 'data:...', found}. found: a imagem guardada foi lida outra vez e diz o mesmo que a original. */
export async function readEntryCode(file) {
  lib = lib || (await import('../../vendor/qr/jsqr.esm.min.js')).default;
  const src = URL.createObjectURL(file);
  try {
    const img = await load(src), W = img.naturalWidth, H = img.naturalHeight;
    for (const max of [1400, 700]) {
      const k = Math.min(1, max / Math.max(W, H)), r = decode(draw(img, 0, 0, W, H, W * k, H * k));
      if (!r || !r.data) continue;
      const q = r.location, xs = [q.topLeftCorner, q.topRightCorner, q.bottomLeftCorner, q.bottomRightCorner].map(a => a.x / k), ys = [q.topLeftCorner, q.topRightCorner, q.bottomLeftCorner, q.bottomRightCorner].map(a => a.y / k);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), side = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0), m = side / (17 + 4 * r.version) * 2;
      for (const size of [480, 400, 320]) {
        const c = draw(img, x0 - m, y0 - m, side + 2 * m, side + 2 * m, size, size), bw = gray(c);
        for (const make of [bw && (() => bw.toDataURL('image/png')), () => c.toDataURL('image/jpeg', 0.65), () => c.toDataURL('image/jpeg', 0.45)]) {
          const image = make && make();
          if (image && image.length <= MAX && await same(image, r.data)) return { image, found: true };
        }
      }
    }
    // Sem QR code reconhecido: segue a imagem inteira, e quem a escolheu confirma se dá para ler.
    for (const [max, q] of [[900, 0.6], [700, 0.5], [560, 0.45], [420, 0.4], [320, 0.3]]) {
      const k = Math.min(1, max / Math.max(W, H)), c = draw(img, 0, 0, W, H, W * k, H * k);
      gray(c);
      const image = c.toDataURL('image/jpeg', q);
      if (image.length <= MAX) return { image, found: false };
    }
    throw new Error('esta imagem é demasiado pesada. Recorta-a à volta do código');
  } finally { URL.revokeObjectURL(src); }
}
