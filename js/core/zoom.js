// Imagens em ecrã inteiro: dois dedos ampliam, um dedo arrasta; sem ampliação, o dedo muda de página.
import { h } from './util.js';
import { icons } from './icons.js';

const MAX = 6, GAP = 24;
/** src: uma imagem ou uma lista de páginas. options(i, close): botão Opções para a página i; é ela que fecha, se quiser. save: botão Descarregar. */
export function zoom({ src, title, alt = '', options, save, onClose }) {
  const srcs = [src].flat(), n = srcs.length;
  let at = 0, s = 1, x = 0, y = 0, slide = 0; // ampliação e posição da página à vista; slide: quanto o dedo já puxou para outra página
  const imgs = srcs.map((u, i) => h('img', { src: u, alt: n > 1 ? `Página ${i + 1}` : alt, draggable: false, decoding: 'async' }));
  const track = h('div', { class: 'zoom-track' }, imgs.map((im, i) => h('div', { class: 'zoom-page', style: { left: `calc(${i * 100}% + ${i * GAP}px)` } }, im)));
  const stage = h('div', { class: 'zoom-stage' }, track), count = h('span', { role: 'status' });
  const act = (ico, label, onClick) => h('button', { type: 'button', class: 'zoom-btn', 'aria-label': label, html: icons[ico], onClick });
  const back = act('left', 'Página anterior', () => go(-1)), fwd = act('right', 'Página seguinte', () => go(1));
  const close = () => { if (!dlg.isConnected) return; watch.disconnect(); dlg.close(); dlg.remove(); onClose && onClose(); };
  const dlg = h('dialog', { class: 'zoom', 'aria-label': title }, 
    h('div', { class: 'zoom-bar' }, act('close', 'Fechar', close), h('b', null, title), h('span', { class: 'zoom-acts' }, save && act('download', 'Descarregar', save), options && act('dots', 'Opções', () => options(at, close)))),
    stage, n > 1 && h('div', { class: 'zoom-foot' }, h('div', { class: 'zoom-pager' }, back, count, fwd)));

  const W = () => stage.clientWidth, H = () => stage.clientHeight;
  const draw = (smooth) => {
    stage.classList.toggle('smooth', !!smooth);
    track.style.transform = `translateX(${slide - at * (W() + GAP)}px)`;
    imgs.forEach((im, i) => { im.style.transform = i === at && (s !== 1 || x || y) ? `translate(${x}px,${y}px) scale(${s})` : ''; });
  };
  /** A imagem ampliada não sai do ecrã; num lado em que caiba, fica ao centro. */
  const clamp = () => {
    const im = imgs[at], w = im.naturalWidth || 1, t = im.naturalHeight || 1, k = Math.min(W() / w, H() / t) * s;
    const mx = Math.max(0, (w * k - W()) / 2), my = Math.max(0, (t * k - H()) / 2);
    x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
  };
  const label = () => { count.textContent = `${at + 1} de ${n}`; back.disabled = at === 0; fwd.disabled = at === n - 1; };
  const reset = () => { s = 1; x = y = slide = 0; };
  const go = (d) => { const to = Math.min(n - 1, Math.max(0, at + d)); if (to !== at) reset(); at = to; slide = 0; label(); draw(true); };

  // start: como estava quando o número de dedos mudou pela última vez
  const fingers = new Map();
  let start = null;
  const now = () => {
    const l = [...fingers.values()].slice(0, 2), r = stage.getBoundingClientRect(), [a, b = a] = l;
    return { two: l.length > 1, x: (a[0] + b[0]) / 2 - r.left - r.width / 2, y: (a[1] + b[1]) / 2 - r.top - r.height / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  };
  const begin = (time) => { start = { ...now(), s, ix: x, iy: y, slide, time }; };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault(); stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [e.clientX, e.clientY]); begin(e.timeStamp);
    if (start.two) { slide = start.slide = 0; draw(); } // o segundo dedo é para ampliar: a página volta ao lugar
  });
  stage.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const c = now();
    if (c.two) { // o ponto entre os dedos fica sempre debaixo deles
      s = Math.min(MAX, Math.max(0.8, start.s * c.d / (start.d || 1)));
      x = c.x - (start.x - start.ix) * s / start.s; y = c.y - (start.y - start.iy) * s / start.s;
      if (s > 1) clamp();
    } else if (s > 1) { x = start.ix + c.x - start.x; y = start.iy + c.y - start.y; clamp(); }
    else if (n > 1) { const d = start.slide + c.x - start.x; slide = (at === 0 && d > 0) || (at === n - 1 && d < 0) ? d / 3 : d; }
    draw();
  });
  const up = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) { begin(0); return; } // ficou um dedo: continua a arrastar
    if (s < 1.05) { s = 1; x = y = 0; }
    const far = Math.abs(slide), quick = e.timeStamp - start.time < 300 && far > 30;
    go(e.type === 'pointerup' && (far > W() / 4 || quick) ? -Math.sign(slide) : 0);
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  for (const t of ['gesturestart', 'gesturechange']) dlg.addEventListener(t, (e) => e.preventDefault()); // no iPhone, a app em si não amplia
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  const watch = new ResizeObserver(() => { clamp(); draw(); }); // rodar o telemóvel
  document.body.append(dlg);
  dlg.showModal(); label(); draw(); watch.observe(stage);
  return { el: dlg, close };
}
