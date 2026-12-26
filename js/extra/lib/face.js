// Deteção dos olhos feita no próprio telemóvel. Carregado só quando o timelapse é aberto.
let ready;
async function load() {
  const base = new URL('../../../vendor/face/', import.meta.url).href;
  const api = await import(`${base}face-api.esm.js`);
  const { tf } = api;
  let ok = false;
  try { ok = await tf.setBackend('webgl'); } catch { /* sem WebGL */ }
  if (!ok) await tf.setBackend('cpu');
  await tf.ready();
  await api.nets.tinyFaceDetector.loadFromUri(base);
  await api.nets.faceLandmark68Net.loadFromUri(base);
  return api;
}
export function loadFace() {
  ready ??= load().catch((e) => { ready = undefined; throw e; });
  return ready;
}
const mean = (ps) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });

/** Maior rosto: {l,r} normalizado, ou null se não encontrar. source: imagem ou canvas com dimensões w x h. */
export const findEyes = async (source, w, h) => (await findFaces(source, w, h, 0.05))[0] ?? null;

/** Todos os rostos, do maior para o menor: [{l,r}] normalizados. min: distância mínima entre olhos, em fração da largura. */
export async function findFaces(source, w, h, min = 0.02) {
  const api = await loadFace();
  const canvas = document.createElement('canvas');
  try {
    // 2.ª tentativa com margem: rostos que enchem a foto escapam ao detetor
    for (const [margin, inputSize] of [[0, 416], [0.35, 416], [0, 608]]) {
      const k = Math.min(1, 720 / Math.max(w, h));
      const iw = Math.round(w * k), ih = Math.round(h * k);
      const mx = Math.round(iw * margin), my = Math.round(ih * margin);
      canvas.width = iw + 2 * mx; canvas.height = ih + 2 * my;
      const c = canvas.getContext('2d', { willReadFrequently: true });
      c.fillStyle = '#808080'; c.fillRect(0, 0, canvas.width, canvas.height);
      c.drawImage(source, mx, my, iw, ih);
      const found = await api.detectAllFaces(canvas, new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.4 })).withFaceLandmarks();
      if (!found.length) continue;
      const area = (f) => f.detection.box.width * f.detection.box.height;
      const norm = (p) => ({ x: (p.x - mx) / iw, y: (p.y - my) / ih });
      const good = found.sort((a, b) => area(b) - area(a)).map((f) => {
        const a = mean(f.landmarks.getLeftEye()), b = mean(f.landmarks.getRightEye());
        return a.x <= b.x ? { l: norm(a), r: norm(b) } : { l: norm(b), r: norm(a) };
      }).filter(({ l, r }) => [l, r].every((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1) && Math.hypot((r.x - l.x) * iw, (r.y - l.y) * ih) > iw * min);
      if (good.length) return good;
    }
    return [];
  } finally { canvas.width = canvas.height = 0; }
}
export const tensorCount = async () => (await loadFace()).tf.memory().numTensors;
