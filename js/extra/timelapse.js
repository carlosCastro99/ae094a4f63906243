import { all, get, update, mainPhotosByDate } from '../core/db.js';
import { plural } from '../core/util.js';
import { h, sheet, toast, fmtDate, btn, chip, onChange, settings, pref, setPref, dayLabels, shareFile, fmtSize, icon } from './common.js';
import { coverMatrix, alignMatrix, eyeTarget, orderEyes } from './lib/align.js';
import { exportVideo, FPS } from './lib/video.js';

const OUT = { w: 1080, h: 1440 };
const SPEEDS = [[2, 'Lenta'], [4, 'Média'], [8, 'Rápida'], [12, 'Muito rápida']]; // fotos por segundo; dividem 24
const PREFS = 'timelapse'; // {speed, caption, align, tried:{idFoto:'nao'|'manual'}}

/** Abre um Blob como imagem desenhável. close() liberta a memória descodificada. */
async function openImage(blob) {
  if (typeof createImageBitmap === 'function') {
    try { const b = await createImageBitmap(blob); return { src: b, w: b.width, h: b.height, close: () => b.close() }; } catch { /* usa <img> */ }
  }
  const url = URL.createObjectURL(blob), img = new Image();
  try { img.src = url; await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
  return { src: img, w: img.naturalWidth, h: img.naturalHeight, close: () => { URL.revokeObjectURL(url); img.src = ''; } };
}

export function drawFrame(ctx, im, eyes, target, lines, W, H) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#101616'; ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';
  if (im) {
    ctx.setTransform(...(target && orderEyes(eyes) ? alignMatrix(eyes, im.w, im.h, W, H, target) : coverMatrix(im.w, im.h, W, H)));
    ctx.drawImage(im.src, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  if (!lines?.length) return;
  const u = W / 1080, pad = 48 * u, size = 46 * u, lh = 60 * u;
  const top = H - pad - lines.length * lh;
  const g = ctx.createLinearGradient(0, top - 130 * u, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,.5)'); g.addColorStop(1, 'rgba(0,0,0,.72)');
  ctx.fillStyle = g; ctx.fillRect(0, top - 130 * u, W, H - top + 130 * u);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic';
  lines.forEach((l, i) => {
    ctx.font = `${i ? 500 : 650} ${i ? size * 0.88 : size}px -apple-system, "SF Pro Text", system-ui, sans-serif`;
    ctx.fillText(l, pad, top + lh * (i + 0.72), W - 2 * pad);
  });
}

export function render(root) {
  let alive = true, photos = [], cfg = { speed: 4, caption: true, align: true, before: true, tried: {} }, set = {}, events = [], target = null, early = 0;
  let playing = false, timer = 0, idx = 0, drawSeq = 0, exporting = null, result = null, videoUrl = null, saving = false;
  const canvas = h('canvas', { class: 'x-tl', width: OUT.w / 2, height: OUT.h / 2, role: 'img', 'aria-label': 'Pré-visualização do timelapse' });
  const ctx = canvas.getContext('2d');
  const status = h('p', { class: 'muted small', role: 'status' }), controls = h('div', { class: 'stack' }), exp = h('div', { class: 'stack-s' }), out = h('div', { class: 'stack-s' });

  const caption = (p) => {
    if (!cfg.caption) return [];
    const l = dayLabels(p.date, set, events);
    return [fmtDate(p.date, 'medium'), l.stay, l.treat].filter(Boolean);
  };
  const retarget = () => { target = cfg.align ? eyeTarget(photos, OUT.w, OUT.h) : null; };

  // Só metadados ficam em memória; o blob é lido da base quando é preciso.
  const load = async () => {
    const [list, p, s, ev] = await Promise.all([all('photos'), pref(PREFS), settings(), all('events')]);
    if (!alive) return;
    cfg = { ...cfg, ...p, tried: p.tried || {} }; set = s; events = ev;
    photos = [...mainPhotosByDate(list).values()].map(({ blob, ...m }) => m);
    const since = set.admissionDate ? photos.filter((p) => p.date >= set.admissionDate) : photos;
    early = photos.length - since.length;
    if (!cfg.before && since.length > 1) photos = since;
    idx = Math.min(idx, Math.max(0, photos.length - 1));
    retarget();
  };

  async function paint(c, i, W, H) {
    const m = photos[i];
    const rec = m && await get('photos', m.id);
    let im = null;
    try { if (rec?.blob) im = await openImage(rec.blob); } catch (e) { console.warn('foto ilegível', m.date, e); }
    const tgt = target && { x: target.x * W / OUT.w, y: target.y * W / OUT.w, d: target.d * W / OUT.w };
    try { drawFrame(c, im, m.eyes, tgt, caption(m), W, H); } finally { im?.close(); }
  }
  // Desenha fora do ecrã e copia, para a pré-visualização não piscar
  const back = h('canvas', { width: canvas.width, height: canvas.height }), bctx = back.getContext('2d');
  let paintQ = Promise.resolve();
  const show = () => {
    const my = ++drawSeq;
    paintQ = paintQ.then(async () => {
      if (!alive || my !== drawSeq || !photos.length) return;
      await paint(bctx, idx, canvas.width, canvas.height);
      if (alive && back.width) ctx.drawImage(back, 0, 0);
      const r = controls.querySelector('input[type=range]'); if (r) { r.value = idx; r.setAttribute('aria-valuetext', fmtDate(photos[idx].date, 'medium')); }
      canvas.setAttribute('aria-label', `Fotografia de ${fmtDate(photos[idx].date, 'medium')}`);
    }).catch((e) => console.error(e));
    return paintQ;
  };
  const stopPlay = () => { playing = false; clearTimeout(timer); const b = controls.querySelector('.x-play'); if (b) b.textContent = 'Ver'; };
  const step = async () => {
    const t0 = performance.now();
    await show();
    if (!playing || !alive) return;
    timer = setTimeout(() => { idx = (idx + 1) % photos.length; step(); }, Math.max(0, (idx === photos.length - 1 ? 1000 : 0) + 1000 / cfg.speed - (performance.now() - t0)));
  };
  const dropResult = () => { result = null; if (videoUrl) URL.revokeObjectURL(videoUrl); videoUrl = null; out.replaceChildren(); };
  const setCfg = async (patch) => {
    if (exporting) return;
    cfg = { ...cfg, ...patch }; retarget(); dropResult(); drawControls(); drawExport(); if (!playing) show();
    saving = true; try { await setPref(PREFS, patch); } finally { saving = false; }
  };

  function drawControls() {
    const n = photos.length, aligned = photos.filter((p) => orderEyes(p.eyes)).length;
    const play = btn(playing ? 'Parar' : 'Ver', () => { if (playing) { stopPlay(); return; } if (idx === n - 1) idx = 0; playing = true; play.textContent = 'Parar'; step(); }, '', { class: 'btn x-play' });
    controls.replaceChildren(...[
      h('div', { class: 'row' }, play, h('input', { type: 'range', class: 'grow x-range', min: 0, max: n - 1, step: 1, value: idx, 'aria-label': 'Escolher a fotografia', onInput: (e) => { stopPlay(); idx = Number(e.target.value); show(); } })),
      h('div', { class: 'field' }, h('span', null, 'Velocidade'), h('div', { class: 'x-grid2' }, SPEEDS.map(([v, l]) => chip(`${l} (${v}/s)`, cfg.speed === v, () => setCfg({ speed: v }))))),
      h('div', { class: 'x-grid2' }, chip('Legenda', cfg.caption, () => setCfg({ caption: !cfg.caption })), chip('Alinhar rosto', cfg.align, () => setCfg({ align: !cfg.align }))),
      early > 0 && (photos.length - early > 1 || !cfg.before) && chip('Incluir fotos de antes do internamento', cfg.before, async () => { stopPlay(); await setCfg({ before: !cfg.before }); await load(); drawControls(); drawExport(); show(); autoAlign(); }),
      cfg.align && h('p', { class: 'muted small' }, `${aligned} de ${plural(n, 'fotografia alinhada', 'fotografias alinhadas')}.${aligned < n ? ' As outras entram tal como foram tiradas; podes marcar os olhos à mão.' : ''}`),
      cfg.align && btn('Ajustar o alinhamento', openList, 'block')].filter(Boolean));
  }

  function openList() {
    stopPlay();
    const list = h('div', { class: 'list' });
    const fill = () => list.replaceChildren(...photos.map((p) => h('button', { type: 'button', onClick: async () => { if (await editEyes(p.id)) { await load(); fill(); drawControls(); dropResult(); show(); } } },
      h('span', { class: 'grow' }, fmtDate(p.date, 'medium')), h('span', { class: 'muted small' }, orderEyes(p.eyes) ? (cfg.tried[p.id] === 'manual' ? 'Marcada à mão' : 'Alinhada') : 'Sem alinhamento'))));
    fill();
    sheet({ title: 'Alinhamento', content: [h('p', { class: 'muted small' }, 'Escolhe uma fotografia para marcar onde estão os olhos.'), list] });
  }

  // ---- olhos: um registo de cada vez, sem tocar em mais nada na fotografia
  const saveEyes = (id, eyes) => update('photos', id, (r) => (r ? { ...r, eyes } : undefined));
  const markTried = (id, v) => { cfg.tried = { ...cfg.tried, [id]: v }; return update('settings', PREFS, (c) => ({ ...(c || {}), tried: { ...(c?.tried || {}), [id]: v } })); };

  async function autoAlign() {
    const todo = photos.filter((p) => !orderEyes(p.eyes) && !cfg.tried[p.id]);
    if (!todo.length) return;
    status.textContent = 'A preparar o alinhamento';
    let face;
    try { face = await import('./lib/face.js'); await face.loadFace(); } catch (e) {
      console.warn(e); if (alive) status.textContent = 'O alinhamento automático não abriu. Podes marcar os olhos à mão ou criar o vídeo assim.'; return;
    }
    let missed = 0;
    for (const [i, p] of todo.entries()) {
      while (alive && exporting) await new Promise((r) => setTimeout(r, 300));
      if (!alive) return;
      status.textContent = `A alinhar a fotografia ${i + 1} de ${todo.length}`;
      let im = null, eyes = null;
      try {
        const rec = await get('photos', p.id);
        if (!rec?.blob) continue;
        im = await openImage(rec.blob);
        eyes = await face.findEyes(im.src, im.w, im.h);
      } catch (e) { console.warn('alinhamento', p.date, e); } finally { im?.close(); }
      if (!alive) return;
      const now = photos.find((x) => x.id === p.id);
      if (now && !orderEyes(now.eyes) && cfg.tried[p.id] !== 'manual') { // pode ter sido marcada à mão entretanto
        saving = true;
        try { if (eyes) { await saveEyes(p.id, eyes); now.eyes = eyes; } else { missed++; await markTried(p.id, 'nao'); } } finally { saving = false; }
      }
      await new Promise((r) => setTimeout(r)); // deixa o ecrã responder
    }
    if (!alive) return;
    status.textContent = missed ? `${plural(missed, 'fotografia ficou', 'fotografias ficaram')} sem alinhamento automático.` : '';
    retarget(); dropResult(); drawControls(); drawExport(); if (!playing) show();
  }

  function editEyes(id) {
    return new Promise((resolve) => { (async () => {
      const rec = await get('photos', id);
      let im = null;
      try { im = await openImage(rec.blob); } catch { toast('Esta fotografia não abre', 'warn'); resolve(false); return; }
      const cw = 720, ch = Math.round((cw * im.h) / im.w);
      const c = h('canvas', { class: 'x-eyes', width: cw, height: ch, role: 'img', 'aria-label': 'Fotografia. Toca em cada olho.' }), g = c.getContext('2d');
      const loupe = h('canvas', { class: 'x-loupe', width: 240, height: 240, hidden: true, 'aria-hidden': 'true' }), lg = loupe.getContext('2d');
      const e0 = orderEyes(rec.eyes);
      let pts = e0 ? [e0.l, e0.r] : [], active = -1, changed = false;
      const tip = h('p', { role: 'status' });
      const ring = (x, y, r, k) => { k.lineWidth = 6; k.strokeStyle = 'rgba(0,0,0,.7)'; k.beginPath(); k.arc(x, y, r, 0, 7); k.stroke(); k.lineWidth = 3; k.strokeStyle = '#fff'; k.beginPath(); k.arc(x, y, r, 0, 7); k.stroke(); k.fillStyle = '#fff'; k.beginPath(); k.arc(x, y, 3, 0, 7); k.fill(); };
      const draw = () => {
        g.drawImage(im.src, 0, 0, cw, ch);
        pts.forEach((p) => ring(p.x * cw, p.y * ch, 20, g));
        tip.textContent = ['Toca no centro de um olho.', 'Agora toca no outro olho.', 'Arrasta um círculo se for preciso acertar.'][pts.length];
        if (s) s.buttons[0].disabled = pts.length < 2;
        loupe.hidden = active < 0;
        if (active >= 0) {
          const p = pts[active], z = im.w * 0.16;
          lg.fillStyle = '#101616'; lg.fillRect(0, 0, 240, 240);
          lg.drawImage(im.src, p.x * im.w - z / 2, p.y * im.h - z / 2, z, z, 0, 0, 240, 240);
          ring(120, 120, 16, lg);
          loupe.classList.toggle('right', p.x < 0.5);
        }
      };
      const at = (ev) => { const r = c.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }; };
      c.addEventListener('pointerdown', (ev) => {
        ev.preventDefault(); try { c.setPointerCapture(ev.pointerId); } catch { /* sem captura */ }
        const p = at(ev), d = (q) => Math.hypot((q.x - p.x) * cw, (q.y - p.y) * ch);
        if (pts.length < 2 && !pts.some((q) => d(q) < 40)) { pts.push(p); active = pts.length - 1; } else { active = pts.length > 1 && d(pts[1]) < d(pts[0]) ? 1 : 0; if (pts.length === 2 && d(pts[active]) > 40) pts[active] = p; }
        changed = true; draw();
      });
      c.addEventListener('pointermove', (ev) => { if (active >= 0) { pts[active] = at(ev); draw(); } });
      const up = () => { active = -1; draw(); };
      c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
      let saved = false;
      const s = sheet({
        title: fmtDate(rec.date, 'medium'), closeLabel: 'Fechar',
        content: [tip, h('div', { class: 'x-eyebox' }, c, loupe)],
        actions: [
          { label: 'Guardar', kind: 'primary', onClick: async () => { if (changed) { await saveEyes(id, orderEyes({ l: pts[0], r: pts[1] })); await markTried(id, 'manual'); saved = true; } } },
          { label: 'Marcar de novo', onClick: () => { pts = []; draw(); return false; } },
          { label: 'Usar sem alinhar', onClick: async () => { await saveEyes(id, null); await markTried(id, 'manual'); saved = true; } }],
        onClose: () => { im.close(); c.width = c.height = 0; resolve(saved); },
      });
      s.buttons[0].disabled = pts.length < 2;
      draw();
    })().catch((e) => { console.error(e); toast('Não foi possível abrir a fotografia', 'danger'); resolve(false); }); });
  }

  // ---- exportar
  const holds = () => photos.map((_, i) => FPS / cfg.speed + (i === photos.length - 1 ? FPS : 0)); // a última fica mais um segundo
  function drawExport() {
    if (exporting) return;
    const sec = holds().reduce((a, b) => a + b, 0) / FPS;
    exp.replaceChildren(btn('Criar vídeo', createVideo, 'primary btn-block'), h('p', { class: 'muted small' }, `${plural(photos.length, 'fotografia', 'fotografias')}, cerca de ${Math.max(1, Math.round(sec))} s de vídeo.`));
  }
  async function createVideo() {
    if (exporting) return;
    stopPlay(); dropResult();
    exporting = new AbortController();
    const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Progresso' });
    exp.replaceChildren(h('p', null, 'A criar o vídeo. Mantém a app aberta.'), bar, btn('Cancelar', () => exporting?.abort(), 'block'));
    controls.inert = true;
    const c = h('canvas', { width: OUT.w, height: OUT.h }), g = c.getContext('2d', { alpha: false });
    let lock = null;
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* opcional */ }
    try {
      const v = await exportVideo({ canvas: c, holds: holds(), signal: exporting.signal, draw: (i) => paint(g, i, OUT.w, OUT.h), onProgress: (x) => { bar.value = x; }, ...(globalThis.__tlTest || {}) });
      if (!alive) return;
      result = { ...v, file: new File([v.blob], `timelapse-${photos[0].date}-a-${photos.at(-1).date}.${v.ext}`, { type: v.mime }) };
      videoUrl = URL.createObjectURL(v.blob);
      out.replaceChildren(h('video', { src: videoUrl, controls: true, playsinline: true, muted: true, class: 'x-tl' }),
        btn([icon('share'), 'Guardar ou partilhar'], () => shareFile(result.file, 'Timelapse'), 'primary btn-block'),
        h('p', { class: 'muted small' }, v.ext === 'mp4' ? `Vídeo MP4, ${fmtSize(v.blob.size)}. Para ficar nas Fotografias, escolhe "Guardar vídeo".` : `Vídeo WebM, ${fmtSize(v.blob.size)}. Este formato não entra nas Fotografias do iPhone; podes guardá-lo em Ficheiros.`));
    } catch (e) {
      if (e.name !== 'AbortError') { console.error(e); toast('Não foi possível criar o vídeo. Tenta outra vez.', 'danger'); }
    } finally {
      lock?.release?.().catch(() => {}); c.width = c.height = 0; exporting = null; controls.inert = false;
      if (alive) { drawExport(); if (result) out.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }
  }

  const start = async () => {
    await load();
    if (!alive) return;
    if (photos.length < 2) {
      root.replaceChildren(h('div', { class: 'card empty stack' }, h('p', null, photos.length ? 'Há fotografia de 1 dia. Para o timelapse são precisos pelo menos 2 dias com fotografia.' : 'Ainda não há fotografias diárias. Para o timelapse são precisos pelo menos 2 dias com fotografia.'),
        h('a', { class: 'btn btn-primary', href: '#foto/camara' }, 'Tirar a fotografia de hoje')));
      return;
    }
    root.replaceChildren(h('div', { class: 'stack' }, canvas, status, controls, exp, out));
    drawControls(); drawExport(); await show(); autoAlign();
  };
  start().catch((e) => { console.error(e); root.replaceChildren(h('p', { class: 'card empty' }, 'Não foi possível ler as fotografias. Fecha e volta a abrir a app.')); });
  const off = onChange(['photos', 'events'], () => { if (!saving && !exporting && !photos.length) start(); });
  return () => {
    alive = false; stopPlay(); off(); exporting?.abort(); if (videoUrl) URL.revokeObjectURL(videoUrl);
    canvas.width = canvas.height = 0; back.width = back.height = 0;
  };
}
