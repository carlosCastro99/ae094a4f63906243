// Enquadra uma foto antiga na posição das guias da câmara: só roda, aumenta ou reduz por igual e recorta. O rosto nunca é deformado.
import { canvasBlob } from './util.js';
const W = 1200, H = 1600, EYES = { x: 0.5, y: 0.4, d: 0.21 }; // linha dos olhos das guias e tamanho do rosto na elipse

/** Abre o ficheiro com a orientação EXIF aplicada. close() liberta a memória. */
export async function openFile(file) {
  const url = URL.createObjectURL(file), img = new Image();
  const close = () => { URL.revokeObjectURL(url); img.src = ''; };
  try { img.src = url; await img.decode(); } catch { close(); throw new Error('não foi possível abrir esta imagem'); }
  return { img, w: img.naturalWidth, h: img.naturalHeight, close };
}
const px = (e, im) => ({ lx: e.l.x * im.w, ly: e.l.y * im.h, rx: e.r.x * im.w, ry: e.r.y * im.h });
const eyeDist = (e, im) => { const p = px(e, im); return Math.hypot(p.rx - p.lx, p.ry - p.ly); };

/** Recorte quadrado à volta de um rosto. */
function around(im, e, size, k = 4) {
  const p = px(e, im), s = eyeDist(e, im) * k, x = (p.lx + p.rx) / 2 - s / 2, y = (p.ly + p.ry) / 2 - s * 0.42;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, size, size); g.drawImage(im.img, -x * size / s, -y * size / s, im.w * size / s, im.h * size / s);
  return { c, x, y, s };
}
export function faceThumb(im, e) { const { c } = around(im, e, 128, 3.2); const u = c.toDataURL('image/jpeg', 0.8); c.width = c.height = 0; return u; }

/** Rostos encontrados; [] se nenhum. Num rosto pequeno volta a procurar os olhos no recorte, em resolução maior. */
export async function faces(im) {
  const { findFaces } = await import('../extra/lib/face.js');
  const list = (await findFaces(im.img, im.w, im.h)).slice(0, 6), out = [];
  for (const e of list) {
    let best = e;
    if (eyeDist(e, im) < Math.max(im.w, im.h) * 0.12) {
      const a = around(im, e, 640), f = (await findFaces(a.c, 640, 640, 0.1))[0];
      if (f) {
        const m = q => ({ x: (a.x + q.x * a.s) / im.w, y: (a.y + q.y * a.s) / im.h }), n = { l: m(f.l), r: m(f.r) }, o = px(e, im), p = px(n, im);
        if (Math.hypot((p.lx + p.rx - o.lx - o.rx) / 2, (p.ly + p.ry - o.ly - o.ry) / 2) < eyeDist(e, im) * 0.5) best = n; // o mesmo rosto
      }
      a.c.width = a.c.height = 0;
    }
    out.push(best);
  }
  return out;
}

/** -> {blob,w,h,eyes,soft,gap}. soft: rosto muito ampliado; gap: a foto não enche o quadro. */
export async function frame(im, e) {
  const { alignMatrix } = await import('../extra/lib/align.js');
  const t = { x: EYES.x * W, y: EYES.y * H, d: EYES.d * W };
  let m = alignMatrix(e, im.w, im.h, W, H, t);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  // Segunda passagem: com o rosto já direito e grande, os olhos leem-se melhor. Só corrige desvios pequenos.
  try {
    g.fillStyle = '#808080'; g.fillRect(0, 0, W, H); g.setTransform(...m); g.drawImage(im.img, 0, 0, im.w, im.h); g.setTransform(1, 0, 0, 1, 0, 0);
    const { findFaces } = await import('../extra/lib/face.js'), det = m[0] * m[3] - m[1] * m[2];
    const near = q => q && Math.hypot((q.l.x + q.r.x) / 2 - EYES.x, ((q.l.y + q.r.y) / 2 - EYES.y) * H / W) < 0.08;
    const f = (await findFaces(c, W, H, 0.1)).find(near);
    if (f) {
      const back = q => { const X = q.x * W - m[4], Y = q.y * H - m[5]; return { x: (m[3] * X - m[2] * Y) / det / im.w, y: (-m[1] * X + m[0] * Y) / det / im.h }; };
      m = alignMatrix({ l: back(f.l), r: back(f.r) }, im.w, im.h, W, H, t);
    }
  } catch (err) { console.warn('segunda passagem', err); }
  // Onde a foto não chega, fica uma mancha com as cores dela, em vez de preto.
  const s = document.createElement('canvas'); s.width = 6; s.height = 8; const sg = s.getContext('2d'), k = Math.max(6 / im.w, 8 / im.h);
  sg.drawImage(im.img, (6 - im.w * k) / 2, (8 - im.h * k) / 2, im.w * k, im.h * k);
  g.imageSmoothingQuality = 'high'; g.drawImage(s, 0, 0, W, H);
  g.setTransform(...m); g.drawImage(im.img, 0, 0, im.w, im.h); g.setTransform(1, 0, 0, 1, 0, 0);
  const det = m[0] * m[3] - m[1] * m[2], inside = (x, y) => { const X = x - m[4], Y = y - m[5], a = (m[3] * X - m[2] * Y) / det, b = (-m[1] * X + m[0] * Y) / det; return a >= -2 && b >= -2 && a <= im.w + 2 && b <= im.h + 2; };
  const gap = ![[0, 0], [W, 0], [0, H], [W, H]].every(p => inside(...p));
  const blob = await canvasBlob(c, 0.92); c.width = c.height = 0;
  return { blob, w: W, h: H, eyes: { l: { x: EYES.x - EYES.d / 2, y: EYES.y }, r: { x: EYES.x + EYES.d / 2, y: EYES.y } }, soft: Math.hypot(m[0], m[1]) > 2.5, gap };
}
