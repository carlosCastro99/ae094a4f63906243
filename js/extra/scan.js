// Painel de digitalização: uma fotografia de um papel entra, uma página direita e legível sai.
import { canvasBlob } from '../core/util.js';
import { findPage, straighten, whiten, convex, WHOLE } from '../core/scan.js';
import { h, sheet, toast, btn, chip } from './common.js';

const canvas = (w, hh) => Object.assign(document.createElement('canvas'), { width: w, height: hh });
const pixels = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
const free = (c) => { if (c) c.width = c.height = 0; }; // o iOS só liberta a memória assim

async function load(file, max = 3000) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    try { await img.decode(); } catch { throw new Error('não foi possível abrir esta imagem'); }
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = canvas(Math.max(2, Math.round(img.naturalWidth * k)), Math.max(2, Math.round(img.naturalHeight * k)));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
function detect(src) {
  const k = 360 / Math.max(src.width, src.height), s = canvas(Math.round(src.width * k), Math.round(src.height * k));
  s.getContext('2d').drawImage(src, 0, 0, s.width, s.height);
  const c = findPage(pixels(s)); free(s);
  return c;
}

/** Abre a fotografia para recortar. -> {blob, w, h}, ou null se a página for posta de lado. */
export async function scanSheet(file, title = 'Digitalizar') {
  let src = await load(file), out = null, clean = true, adjusting, blob = null, result = null;
  const found = detect(src);
  let quad = structuredClone(found || WHOLE);
  adjusting = !found;
  const box = h('div', { class: 'stack' });

  const make = () => {
    const img = straighten(pixels(src), quad);
    if (clean) whiten(img);
    free(out); out = canvas(img.width, img.height);
    out.getContext('2d').putImageData(img, 0, 0);
    out.className = 'x-scan-out'; out.setAttribute('role', 'img'); out.setAttribute('aria-label', 'Página digitalizada');
  };
  const turn = () => {
    const c = canvas(src.height, src.width), x = c.getContext('2d');
    x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0);
    free(src); src = c;
    const q = quad.map(([a, b]) => [1 - b, a]);
    quad = [q[3], q[0], q[1], q[2]];
    draw();
  };
  const color = (v) => () => { clean = v; draw(); };

  function corners() {
    const view = canvas(...(() => { const k = Math.min(1, 1100 / Math.max(src.width, src.height)); return [Math.round(src.width * k), Math.round(src.height * k)]; })());
    view.getContext('2d').drawImage(src, 0, 0, view.width, view.height);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), poly = document.createElementNS(line.namespaceURI, 'polygon');
    line.setAttribute('viewBox', '0 0 1 1'); line.setAttribute('preserveAspectRatio', 'none'); line.append(poly);
    const wrap = h('div', { class: 'x-scan-edit' }, view, line);
    const grips = quad.map((_, i) => {
      const g = h('i', { class: 'x-scan-grip', dataset: { corner: i } });
      let drag = null;
      g.addEventListener('pointerdown', (e) => { e.preventDefault(); g.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, p: [...quad[i]], r: view.getBoundingClientRect() }; });
      g.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const lim = (n) => Math.min(1, Math.max(0, n));
        quad[i] = [lim(drag.p[0] + (e.clientX - drag.x) / drag.r.width), lim(drag.p[1] + (e.clientY - drag.y) / drag.r.height)];
        place();
      });
      for (const t of ['pointerup', 'pointercancel']) g.addEventListener(t, () => { drag = null; });
      return g;
    });
    const place = () => { poly.setAttribute('points', quad.map((p) => p.join(',')).join(' ')); grips.forEach((g, i) => Object.assign(g.style, { left: quad[i][0] * 100 + '%', top: quad[i][1] * 100 + '%' })); };
    wrap.append(...grips); place();
    return wrap;
  }

  const draw = () => {
    if (!adjusting) make();
    box.replaceChildren(...(adjusting ? [
      h('p', { class: 'small muted' }, found ? 'Puxa os quatro cantos até aos cantos da folha.' : 'Não encontrei a folha sozinho. Puxa os quatro cantos até aos cantos da folha, ou continua com a fotografia toda.'),
      corners(),
      h('div', { class: 'x-actions' }, btn('Rodar', turn), btn('Foto toda', () => { quad = structuredClone(WHOLE); draw(); }))] : [
      out,
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Aspeto' }, chip('Papel branco', clean, color(true)), chip('Como na foto', !clean, color(false))),
      h('div', { class: 'x-actions' }, btn('Rodar', turn), btn('Ajustar cantos', () => { adjusting = true; draw(); }))]));
    if (s) s.buttons[0].textContent = adjusting ? 'Recortar' : 'Guardar página';
  };
  let s = null;
  draw();
  return new Promise((resolve) => {
    s = sheet({
      title, closeLabel: null, content: box,
      actions: [{ label: adjusting ? 'Recortar' : 'Guardar página', kind: 'primary', onClick: async () => {
        if (adjusting) {
          if (!convex(quad)) { toast('Os cantos estão trocados. Põe cada um no seu lugar.', 'warn'); return false; }
          adjusting = false; draw(); return false;
        }
        blob = await canvasBlob(out, 0.86); result = { blob, w: out.width, h: out.height };
      } }, { label: 'Não guardar esta página' }],
      onClose: () => { free(src); free(out); resolve(result); },
    });
  });
}
