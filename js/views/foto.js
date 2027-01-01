import { put, del, update, all, byDate, uuid, mainPhoto, mainPhotosByDate, setMainPhoto, readBytes } from '../core/db.js';
import { getSettings } from '../core/settings.js';
import { h, today, nowTime, fmtDate, isDate, toast, sheet, confirmSheet, resizeImage, canvasBlob, errorText, plural, releaseUrls } from '../core/util.js';
import { zoom } from '../core/zoom.js';
import { titles } from '../core/days.js';
import { readExif, nameDate, withDate } from '../core/exif.js';
import { openFile, faces, faceThumb, frame } from '../core/frame.js';
import { shareFile } from '../core/backup.js';
import { icons } from '../core/icons.js';

const PK = 'diario-pwa.foto.';
const pref = { get: (k, d) => { try { return localStorage.getItem(PK + k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(PK + k, v); } catch { /* só preferência */ } } };
const ico = n => h('span', { html: icons[n], style: { display: 'contents' } });

export function render(root, params = []) { return params[0] === 'galeria' ? gallery(root) : params[0] === 'outras' ? gallery(root, null, true) : isDate(params[0]) && params[0] <= today() ? gallery(root, params[0]) : params[0] === 'camara' ? camera(root) : menu(root); }

/** Entrada: a câmara só abre quando se pede. */
async function menu(root) {
  const photos = await all('photos'), n = photos.filter(p => p.kind === 'diaria' && p.date === today()).length, others = photos.filter(p => p.kind === 'outra').length;
  const opt = (id, href, icon, title, sub) => h('a', { class: 'card opt', id, href }, ico(icon), h('div', null, h('b', null, title), h('span', { class: 'small muted' }, sub)));
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Foto')), h('div', { class: 'stack' },
    opt('go-camera', '#foto/camara', 'camera', 'Tirar foto', n ? `Hoje já tens ${plural(n, 'foto', 'fotos')}` : 'Ainda não tiraste a de hoje'),
    opt('go-gallery', '#foto/galeria', 'images', 'Ver galeria', 'As fotos diárias: ver, importar e escolher a melhor'),
    opt('go-others', '#foto/outras', 'plus', 'Outras fotos', others ? `Já tens ${plural(others, 'foto', 'fotos')}` : 'Momentos, pessoas ou o que quiseres guardar')));
}

const jpeg = async (blob, date, time) => new File([await withDate(blob, date, time)], `foto-${date}-${time.replace(':', '')}.jpg`, { type: 'image/jpeg' });
const canSave = () => { try { return !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], 'a.jpg', { type: 'image/jpeg' })] }); } catch { return false; } };

/** Escolha feita pela pessoa: uma foto nova desse dia já não a substitui. */
async function choose(p) { await setMainPhoto(p.id, p.date); await update('photos', p.id, c => c && ({ ...c, picked: true })); }
const hasChoice = async date => (await byDate('photos', date)).some(p => p.kind === 'diaria' && p.main && p.picked);

/** Grava uma foto diária. Com makeMain passa a principal do dia; as outras ficam. */
async function saveDaily({ blob, w, h: hh, eyes = null }, date, time, makeMain = true) {
  const p = await put('photos', { id: uuid(), date, time, kind: 'diaria', blob, w, h: hh, backedUp: false, eyes, main: makeMain });
  if (makeMain) await setMainPhoto(p.id, date);
  return p;
}

/** Outras fotos (kind 'outra'): só guardadas, com legenda. Não contam como foto do dia nem entram no timelapse. */
const saveOther = ({ blob, w, h: hh }, date, time, caption) => put('photos', { id: uuid(), date, time, kind: 'outra', blob, w, h: hh, caption, backedUp: false, eyes: null });
const captionInput = (value = '') => h('input', { type: 'text', maxlength: 200, value, placeholder: 'Opcional', autocomplete: 'off' });

// CONVENÇÃO: o ficheiro é guardado tal como os outros te veem (não espelhado), igual às fotos da câmara do iPhone.
// Vídeo e sobreposição ficam no mesmo contentor .mirror, por isso a foto anterior aparece espelhada como o vídeo.
async function camera(root) {
  const urls = [], url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  let stream = null, gone = false, starting = false, timer = Number(pref.get('timer', 3)), counting = null, flash = pref.get('flash', '0') === '1', flashing = null, shot = null;
  const adm = (await getSettings()).admissionDate || '';
  const mains = [...mainPhotosByDate(await all('photos'))].filter(([d]) => d < today()).map(([, p]) => p);
  const refs = { anterior: mains[mains.length - 1], primeira: mains.find(p => p.date >= adm) || mains[0] };
  let which = pref.get('ref', 'anterior');

  const video = h('video', { playsinline: true, autoplay: true, muted: true });
  const ghost = h('img', { class: 'ghost', alt: '', hidden: true });
  const count = h('div', { class: 'count', hidden: true, 'aria-live': 'assertive' });
  const msg = h('div', { class: 'msg' }, 'A abrir a câmara');
  const lines = '<path d="M60 160H240M150 60V250M40 330H260"/><ellipse cx="150" cy="168" rx="72" ry="98"/>';
  const guides = h('div', { style: { display: 'contents' }, html:
    `<svg class="guides" viewBox="0 0 300 400" fill="none" aria-hidden="true">
      <g stroke="#000" stroke-opacity=".4" stroke-width="3.5">${lines}</g>
      <g stroke="#fff" stroke-width="1.5" stroke-dasharray="7 6">${lines}</g>
      <g fill="#fff" stroke="#000" stroke-opacity=".6" stroke-width="3" paint-order="stroke" font-size="12" font-weight="600" font-family="system-ui"><text x="22" y="164">olhos</text><text x="14" y="322">ombros</text></g></svg>` });
  const frame = h('div', { class: 'cam' }, h('div', { class: 'mirror' }, video, ghost), guides, msg, count);
  const shutter = h('button', { type: 'button', class: 'shutter', id: 'shutter', 'aria-label': 'Tirar foto', disabled: true, onClick: () => snap() });
  const timerBtn = h('button', { type: 'button', class: 'chip', id: 'timer', onClick: () => { timer = timer === 0 ? 3 : timer === 3 ? 10 : 0; pref.set('timer', timer); drawTimer(); } });
  const drawTimer = () => { timerBtn.textContent = timer ? `Espera ${timer} s` : 'Sem espera'; timerBtn.setAttribute('aria-label', 'Temporizador: ' + timerBtn.textContent); };
  // A câmara da frente não tem luz: o ecrã todo branco ilumina o rosto. Uma app web não consegue mudar o brilho do iPhone,
  // mas um vídeo HDR branco é mostrado acima do brilho escolhido, e o ecrã volta ao normal quando ele sai.
  // Sem HDR (modo de poupança de energia, ecrãs antigos) fica o branco normal.
  const lamp = h('video', { playsinline: true, muted: true, loop: true, 'aria-hidden': 'true' });
  const light = h('div', { class: 'flash', id: 'flash-light', hidden: true, onClick: () => endCount() }, lamp, h('span', null, 'Olha para a câmara'));
  let lampLoad = null;
  // Como blob: o iOS só lê vídeo por partes, e o service worker entrega o ficheiro inteiro.
  const loadLamp = () => { lampLoad ??= fetch('./media/flash.mp4').then(r => { if (!r.ok) throw new Error('luz ' + r.status); return r.arrayBuffer(); })
    .then(b => { if (!gone) { lamp.src = url(new Blob([b], { type: 'video/mp4' })); lamp.load(); } }).catch(e => { lampLoad = null; console.warn(e); }); };
  /** warm: um ponto de 2 px durante a espera, para o ecrã já ir em HDR quando a luz abrir. */
  const showLight = warm => { light.classList.toggle('warm', warm); light.hidden = false; if (lamp.src) lamp.play().catch(e => console.warn('luz HDR', e)); };
  const flashBtn = h('button', { type: 'button', class: 'chip', id: 'flash', onClick: () => { flash = !flash; pref.set('flash', flash ? '1' : '0'); drawFlash(); } });
  const flashTip = h('div', { class: 'stack-s', id: 'flash-tip' },
    h('p', { class: 'small muted' }, 'O ecrã fica branco 2 segundos, com mais brilho se o iPhone deixar. O modo de poupança de energia enfraquece a luz.'),
    h('button', { type: 'button', class: 'btn btn-block', id: 'native-cam', onClick: () => native() }, ico('camera'), 'Usar a câmara do iPhone'));
  const drawFlash = () => { flashBtn.textContent = flash ? 'Com flash' : 'Sem flash'; flashBtn.setAttribute('aria-pressed', String(flash)); flashBtn.setAttribute('aria-label', 'Flash frontal'); flashTip.hidden = !flash; if (flash) loadLamp(); };
  const range = h('input', { type: 'range', min: 0, max: 80, step: 5, 'aria-label': 'Opacidade da foto sobreposta', onInput: () => { ghost.style.opacity = range.value / 100; pref.set('opacity', range.value); } });
  range.value = pref.get('opacity', 40);
  const refBox = h('div');

  const drawRef = () => {
    const p = refs[which];
    ghost.hidden = !p;
    if (p) { ghost.src = p.__u || (p.__u = url(p.blob)); ghost.style.opacity = range.value / 100; }
    refBox.replaceChildren(!mains.length ? h('p', { class: 'small muted' }, 'A partir da segunda foto, a do dia anterior aparece aqui sobreposta, para ficares na mesma posição.')
      : h('div', { class: 'stack-s' },
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Foto sobreposta' }, [['anterior', 'Anterior'], ['primeira', 'Primeira'], ['nenhuma', 'Nenhuma']].map(([k, l]) =>
          h('button', { type: 'button', class: 'chip', 'aria-pressed': String(which === k), onClick: () => { which = k; pref.set('ref', k); drawRef(); } }, l))),
        p ? range : null));
  };

  const live = h('div', { class: 'stack' }), review = h('div', { class: 'stack', hidden: true });
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'user', hidden: true, id: 'capture-file', onChange: async () => {
    const f = file.files[0];
    if (!f) return;
    try { showReview(await resizeImage(f, 1600, 0.9)); } catch (e) { toast(errorText(e), 'danger'); }
    file.value = '';
  } });
  file.addEventListener('cancel', () => start());

  const endCount = () => { clearInterval(counting); clearTimeout(flashing); counting = flashing = null; count.hidden = light.hidden = true; lamp.pause(); shutter.setAttribute('aria-label', 'Tirar foto'); };
  function stop() {
    endCount();
    if (stream) stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
    stream = null; video.srcObject = null; shutter.disabled = true;
  }
  async function start() {
    if (stream || starting || gone || shot) return;
    starting = true; msg.hidden = false; msg.replaceChildren('A abrir a câmara');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('sem câmara');
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1440 } } });
      if (gone || document.hidden || shot) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s; video.srcObject = s;
      s.getVideoTracks()[0].onended = () => { stop(); fail(); };
      await video.play();
      msg.hidden = true; shutter.disabled = false;
    } catch (e) { console.warn('câmara', e); stop(); if (!gone) fail(); }
    finally { starting = false; }
  }
  function fail() {
    msg.hidden = false;
    msg.replaceChildren(h('div', { class: 'stack' }, h('p', null, 'A câmara não abriu dentro da app. Podes usar a câmara do iPhone.'),
      h('button', { type: 'button', class: 'btn', id: 'cam-file', onClick: () => file.click() }, 'Usar a câmara do iPhone'),
      h('button', { type: 'button', class: 'btn', onClick: start }, 'Tentar outra vez')));
  }
  /** Câmara do próprio iPhone: tem o flash frontal do sistema, mas não as guias nem a foto anterior. */
  function native() {
    stop(); msg.hidden = false;
    msg.replaceChildren(h('button', { type: 'button', class: 'btn', id: 'cam-back', onClick: start }, 'Voltar à câmara da app'));
    file.click();
  }
  function snap() {
    if (counting || flashing) return endCount(); // segundo toque cancela
    if (!timer) return fire();
    if (flash) showLight(true);
    let n = timer; count.hidden = false; count.textContent = n; shutter.setAttribute('aria-label', 'Cancelar');
    counting = setInterval(() => {
      if (--n > 0) { count.textContent = n; return; }
      endCount(); fire();
    }, 1000);
  }
  function fire() {
    if (!flash) return capture();
    showLight(false); shutter.setAttribute('aria-label', 'Cancelar');
    // A espera dá tempo ao ecrã para chegar ao máximo e à câmara para acertar a exposição e a cor com a luz nova. A imagem é lida antes de a luz se apagar.
    flashing = setTimeout(() => { capture(); endCount(); }, lamp.readyState >= 2 && !lamp.error ? 2000 : 1000);
  }
  async function capture() {
    try {
      const W = video.videoWidth, H = video.videoHeight;
      if (!W || !H) return toast('A câmara ainda não está pronta.', 'warn');
      // Mesmo recorte 3:4 que se vê no ecrã (object-fit: cover, centrado).
      const w = Math.min(W, H * 3 / 4), hh = w * 4 / 3, k = Math.min(1, 1600 / hh);
      const c = h('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k);
      c.getContext('2d').drawImage(video, (W - w) / 2, (H - hh) / 2, w, hh, 0, 0, c.width, c.height);
      const out = { blob: await canvasBlob(c, 0.92), w: c.width, h: c.height };
      c.width = c.height = 0;
      showReview(out);
    } catch (e) { toast(errorText(e), 'danger'); }
  }
  function showReview(s) {
    shot = s; stop();
    const date = today(), time = nowTime();
    live.hidden = true; review.hidden = false; document.body.classList.add('busy');
    const finish = () => { shot = null; review.hidden = true; live.hidden = false; document.body.classList.remove('busy'); };
    // Uma app web não pode escrever nas Fotografias: só abrir a janela do iPhone, e apenas dentro do toque.
    // Por isso o ficheiro é preparado antes, e a foto fica guardada na app aconteça o que acontecer nessa janela.
    let file = null;
    const share = canSave(), also = h('input', { type: 'checkbox', id: 'also-photos', checked: pref.get('fototeca', '1') === '1', style: { width: '24px', height: '24px', flex: 'none', accentColor: 'var(--accent)' }, onChange: () => pref.set('fototeca', also.checked ? '1' : '0') });
    if (share) jpeg(s.blob, date, time).then(f => { file = f; }).catch(e => console.warn('ficheiro para as Fotografias', e));
    const saveBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'save-photo', onClick: async () => {
      saveBtn.disabled = true;
      if (share && also.checked) shareFile(file || new File([s.blob], `foto-${date}.jpg`, { type: 'image/jpeg' }))
        .then(r => { if (r === 'cancelled') toast('Ficou na app, mas não nas Fotografias.', 'warn'); })
        .catch(e => { console.warn(e); toast('A janela para guardar nas Fotografias não abriu. Podes fazê-lo em Galeria, Opções, Partilhar.', 'warn'); });
      try { const kept = await hasChoice(date); await saveDaily(s, date, time, !kept); finish(); location.hash = '#hoje'; toast(kept ? 'Foto guardada. A principal do dia mantém-se.' : 'Foto guardada', 'ok'); }
      catch (e) { toast(errorText(e), 'danger'); saveBtn.disabled = false; } // a foto continua no ecrã
    } }, 'Guardar');
    review.replaceChildren(...[
      h('div', { class: 'cam' }, h('img', { class: 'shot', id: 'shot', src: url(s.blob), alt: 'Foto acabada de tirar' })),
      h('p', { class: 'small muted', style: { textAlign: 'center' } }, 'A foto fica como os outros te veem, sem o efeito de espelho.'),
      share ? h('label', { style: { display: 'flex', alignItems: 'center', gap: '12px', minHeight: '48px' } }, also, h('span', null, h('b', null, 'Guardar também nas Fotografias'), h('span', { class: 'small muted', style: { display: 'block' } }, 'Na janela que abre, toca em "Guardar imagem".'))) : null,
      saveBtn, h('button', { type: 'button', class: 'btn btn-block', id: 'retake', onClick: () => { finish(); start(); } }, 'Repetir')].filter(Boolean));
    scrollTo(0, 0);
  }
  const vis = () => { document.hidden ? stop() : start(); };
  const onPageHide = () => stop();
  document.addEventListener('visibilitychange', vis);
  window.addEventListener('pagehide', onPageHide);

  drawTimer(); drawFlash(); drawRef();
  live.append(frame,
    h('div', { class: 'shoot' }, h('div', { class: 'stack-s' }, timerBtn, flashBtn), shutter, h('a', { class: 'btn', href: '#foto/galeria', id: 'to-gallery' }, 'Galeria')),
    flashTip, refBox, file, light);
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#foto', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Tirar foto')), live, review);
  start();
  return () => {
    gone = true; stop(); document.body.classList.remove('busy');
    document.removeEventListener('visibilitychange', vis); window.removeEventListener('pagehide', onPageHide);
    releaseUrls(urls);
  };
}

// ---------------------------------------------------------------- galeria
/** Com day, mostra e recebe só as fotos desse dia. Com other, as outras fotos em vez das diárias. */
async function gallery(root, day = null, other = false) {
  const kind = other ? 'outra' : 'diaria';
  const settings = await getSettings(), events = await all('events');
  let urls = [], gone = false;
  const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const box = h('div', { class: 'stack' });
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, id: 'import', onChange: () => { const f = [...input.files]; if (f.length) importer(f, draw, { day, other }).finally(() => { input.value = ''; }); } });
  const cam = other ? h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, id: 'other-cam', onChange: () => { const f = [...cam.files]; if (f.length) importer(f, draw, { other, fresh: true }).finally(() => { cam.value = ''; }); } }) : null;
  async function draw() {
    const photos = (await all('photos')).filter(p => p.kind === kind && (!day || p.date === day));
    if (gone) return;
    releaseUrls(urls); urls = [];
    const days = [...new Set(photos.map(p => p.date))].sort().reverse();
    box.replaceChildren(...(days.length ? days.map(d => {
      const list = photos.filter(p => p.date === d).sort((a, b) => a.time.localeCompare(b.time)), main = other ? null : mainPhoto([...list]);
      const t = titles(d, settings, events);
      return h('section', { class: 'stack-s', dataset: { day: d } },
        h('div', null, h('h3', null, fmtDate(d)), h('div', { class: 'small muted' }, [t.n ? t.main : null, t.tr ? t.sub : null].filter(Boolean).join(', '))),
        !other && list.length > 1 ? h('p', { class: 'small muted' }, 'Toca na estrela da melhor foto. É essa que entra no timelapse.') : null,
        h('div', { class: 'grid' }, list.map(p => h('div', { class: 'ph-w' }, h('button', { type: 'button', class: 'ph', dataset: { id: p.id }, 'aria-label': `Foto das ${p.time}${p.id === main?.id ? ', principal' : ''}${p.caption ? ': ' + p.caption : ''}`, onClick: () => big(p, p.id === main?.id, list.length) },
          h('img', { src: url(p.blob), alt: '', loading: 'lazy', decoding: 'async' }),
          !other && list.length > 1 && p.id === main.id ? h('span', { class: 'tag' }, 'Principal') : null),
        !other && list.length > 1 ? h('button', { type: 'button', class: 'star', 'aria-pressed': String(p.id === main.id), 'aria-label': `Usar a foto das ${p.time} como principal`, html: icons.star, onClick: async () => { try { await choose(p); await draw(); } catch (e) { toast(errorText(e), 'danger'); } } }) : null))));
    }) : [h('div', { class: 'card empty' }, other ? 'Ainda não há outras fotos. Tira uma ou escolhe das que já tens.' : day ? 'Ainda não há foto deste dia.' : 'Ainda não há fotos. Tira a de hoje ou importa as que já tens.')]));
  }
  async function big(p, isMain, n) {
    if (!await readBytes('photos', p.id)) return sheet({ title: 'Esta foto não abriu', content: h('div', { class: 'stack-s' },
      h('p', null, 'Fecha a app por completo e volta a abri-la. A foto pode voltar a aparecer.'),
      h('p', null, p.backedUp ? 'Esta foto está num backup. Se continuar sem abrir, vai a Mais, Backup, Restaurar e escolhe os ficheiros desse dia.' : 'Esta foto ainda não está em nenhum backup.'),
      h('p', { class: 'note warn' }, 'Não a apagues.')) });
    if (gone) return;
    const u = URL.createObjectURL(p.blob);
    zoom({ src: u, title: `${fmtDate(p.date, 'short')}, ${p.time}`, alt: p.caption || `Foto de ${fmtDate(p.date)} às ${p.time}`, options: (i, close) => { close(); viewer(p, isMain, n); }, onClose: () => releaseUrls([u]) });
  }
  function viewer(p, isMain, n) {
    let file = null;
    jpeg(p.blob, p.date, p.time).then(f => { file = f; }).catch(e => console.warn(e));
    const u = URL.createObjectURL(p.blob);
    const s = sheet({
      title: fmtDate(p.date), onClose: () => URL.revokeObjectURL(u),
      content: h('div', { class: 'stack-s' }, h('img', { class: 'view-img', src: u, alt: `Foto de ${fmtDate(p.date)} às ${p.time}` }),
        p.caption ? h('p', { id: 'caption' }, p.caption) : null,
        h('p', { class: 'small muted' }, `${p.time}. ${p.backedUp ? 'Já está num backup.' : 'Ainda não está em nenhum backup.'}`)),
      actions: [
        !other && n > 1 && !isMain && { label: 'Usar como principal deste dia', kind: 'primary', onClick: async () => { await choose(p); await draw(); } },
        { label: other ? 'Mudar a legenda ou a data' : 'Mudar a data', onClick: () => { s.close(); editDate(p); } },
        { label: 'Partilhar ou guardar nas Fotografias', onClick: () => { shareFile(file || new File([p.blob], `foto-${p.date}.jpg`, { type: 'image/jpeg' })).catch(e => toast('Não foi possível partilhar: ' + e.message, 'danger')); return false; } },
        { label: 'Apagar', kind: 'danger', onClick: async () => {
          if (!await confirmSheet({ title: 'Apagar esta foto?', text: p.backedUp ? 'Sai deste telemóvel. Continua nos backups que já fizeste.' : 'Esta foto não está em nenhum backup. Se a apagares, não há forma de a recuperar.', ok: 'Apagar a foto', danger: true })) return false;
          await del('photos', p.id); await draw();
        } }].filter(Boolean)
    });
  }
  function editDate(p) {
    const d = h('input', { type: 'date', value: p.date, max: today() }), t = h('input', { type: 'time', value: p.time }), cap = other ? captionInput(p.caption) : null;
    const when = h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Dia'), d), h('label', { class: 'field' }, h('span', null, 'Hora'), t));
    sheet({
      title: other ? 'Legenda e data' : 'Data da foto', content: other ? h('div', { class: 'stack-s' }, h('label', { class: 'field' }, h('span', null, 'Legenda'), cap), when) : when,
      actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
        if (!isDate(d.value) || d.value > today()) { toast('Escolhe uma data até hoje.', 'warn'); return false; }
        if (other) await update('photos', p.id, c => c && ({ ...c, date: d.value, time: t.value || c.time, caption: cap.value.trim() }));
        else {
          const others = (await byDate('photos', d.value)).some(x => x.kind === 'diaria' && x.id !== p.id);
          await update('photos', p.id, c => c && ({ ...c, date: d.value, time: t.value || c.time, main: d.value === c.date ? c.main : !others }));
        }
        await draw();
      } }]
    });
  }
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: day ? (day === today() ? '#hoje' : '#hoje/' + day) : '#foto', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, other ? 'Outras fotos' : day ? 'Fotos de ' + (day === today() ? 'hoje' : fmtDate(day, 'short')) : 'Galeria')),
    h('div', { class: 'stack' }, day === today() ? h('a', { class: 'btn btn-primary btn-block', href: '#foto/camara' }, ico('camera'), 'Tirar outra foto') : null, other ? h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'btn-other-cam', onClick: () => cam.click() }, ico('camera'), 'Tirar foto') : null, h('button', { type: 'button', class: 'btn btn-block', id: 'btn-import', onClick: () => input.click() }, ico('images'), other ? 'Escolher fotos' : day ? 'Adicionar foto a este dia' : 'Importar várias fotos'),
      h('p', { class: 'small muted' }, other ? 'Podes escolher várias de uma vez. Ficam só aqui e no backup: não contam como foto do dia nem entram no timelapse.' : day ? 'Se escolheres várias, cada uma vai para o dia em que foi tirada. A app tenta pôr o rosto na posição das outras fotos.' : 'Escolhe várias de uma vez, também de antes do internamento. A data é lida de cada foto. A app tenta pôr o rosto na posição das outras fotos.'), input, cam, box));
  await draw();
  return () => { gone = true; releaseUrls(urls); };
}

// ---------------------------------------------------------------- importação
/** Escolhe a versão enquadrada, se houver rosto. O utilizador pode trocar de rosto ou ficar com a foto original. */
async function framing(file, it, pic, opts, urls) {
  const original = it.img; let list = [], sel = -1, cur = null, busy = false, bad = false;
  const show = () => { const u = URL.createObjectURL(it.img.blob); urls.push(u); pic.src = u; };
  const use = async (i, im) => {
    if (i < 0) { it.img = original; sel = -1; return; }
    const own = !im; if (own) im = await openFile(file);
    try { cur = await frame(im, list[i].eyes); it.img = cur; sel = i; } finally { if (own) im.close(); }
  };
  const pick = i => async () => {
    if (busy || i === sel) return;
    busy = true; try { await use(i); show(); draw(); } catch (e) { toast(errorText(e), 'danger'); } finally { busy = false; }
  };
  const draw = () => opts.replaceChildren(...(!list.length ? [h('p', { class: 'small note' }, bad ? 'Não foi possível ajustar esta foto. Entra tal como está.' : 'Não encontrei um rosto. A foto entra tal como está. Podes marcar os olhos no Timelapse, em "Ajustar o alinhamento".')] : [
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Posição da foto' },
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sel >= 0), onClick: pick(Math.max(sel, 0)) }, 'Ajustada'),
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sel < 0), onClick: pick(-1) }, 'Original')),
    list.length > 1 ? h('div', { class: 'stack-s' }, h('p', { class: 'small' }, 'Há mais do que um rosto. Toca no teu.'), h('div', { class: 'faces' }, list.map((x, i) =>
      h('button', { type: 'button', 'aria-label': `Rosto ${i + 1}`, 'aria-pressed': String(sel === i), onClick: pick(i) }, h('img', { src: x.thumb, alt: '' }))))) : null,
    sel >= 0 && cur.soft ? h('p', { class: 'small muted' }, 'O rosto é pequeno nesta foto e pode ficar pouco nítido.') : null,
    sel >= 0 && cur.gap ? h('p', { class: 'small muted' }, 'A foto não chega às margens. Esse espaço fica com uma cor de fundo.') : null].filter(Boolean)));
  let im = null;
  try {
    im = await openFile(file);
    list = (await faces(im)).map(eyes => ({ eyes, thumb: faceThumb(im, eyes) }));
    if (list.length) await use(0, im);
  } catch (e) { console.warn('enquadramento', e); list = []; it.img = original; bad = true; }
  finally { im?.close(); }
  show(); draw();
  return list.length;
}

/** Cada foto vai para o dia em que foi tirada. Só abrem para rever as que têm alguma dúvida. Com day e uma só foto, fica nesse dia.
 *  Com other, entram como outras fotos: sem ajuste ao rosto e com legenda. fresh: acabada de tirar. */
async function importer(files, done, { day = null, other = false, fresh = false } = {}) {
  const single = files.length === 1;
  const items = [], list = h('div', { class: 'stack' }), info = h('p', { role: 'status' }, 'A ler as fotos');
  const urls = [];
  let reading = true, aborted = false;
  const s = sheet({
    title: other ? 'Adicionar fotos' : 'Importar fotos', closeLabel: 'Cancelar', onClose: () => { aborted = true; releaseUrls(urls); },
    content: h('div', { class: 'stack' }, info, list),
    actions: [{ label: 'Guardar fotos', kind: 'primary', onClick: async () => {
      if (reading) return false;
      const bad = items.filter(x => !x.skip && !isDate(x.date.value) || !x.skip && x.date.value > today());
      if (bad.length) { bad[0].row.scrollIntoView({ block: 'center' }); bad[0].more.open = true; toast('Escolhe a data das fotos assinaladas, até hoje.', 'warn'); return false; }
      let n = 0, lastErr = null;
      for (const x of items.filter(x => !x.skip)) {
        try {
          if (other) await saveOther(x.img, x.date.value, x.time.value || '12:00', x.caption.value.trim());
          else {
            const has = (await byDate('photos', x.date.value)).some(p => p.kind === 'diaria');
            await saveDaily(x.img, x.date.value, x.time.value || '12:00', !has); // não troca a principal já escolhida
          }
          n++; items.splice(items.indexOf(x), 1); x.row.remove();
        } catch (e) { lastErr = e; if (e.name === 'QuotaExceededError') break; }
      }
      await done();
      if (lastErr) { info.textContent = `Guardadas: ${n}. Por guardar: ${items.filter(x => !x.skip).length}. ${errorText(lastErr)}`; info.className = 'note danger'; return false; }
      toast(plural(n, 'foto guardada', 'fotos guardadas'), 'ok');
    } }]
  });
  const btn = s.buttons[0]; btn.disabled = true;
  const ready = () => {
    const n = items.filter(x => !x.skip).length;
    btn.disabled = reading || !n; btn.textContent = n ? `Guardar ${plural(n, 'foto', 'fotos')}` : 'Guardar fotos';
  };
  let failed = 0, doubts = 0, i = 0;
  for (const f of files) {
    if (aborted) return;
    info.textContent = `A ler as fotos: ${++i} de ${files.length}`;
    try {
      const ex = await readExif(f), img = await resizeImage(f, 1600, 0.9);
      const known = ex.date && ex.date <= today(), named = known ? null : nameDate(f.name), guess = isDate(named) && named <= today() ? named : null;
      const moved = day && single && known && ex.date !== day;
      const start = day && single ? day : known ? ex.date : fresh ? today() : guess || day || '';
      const date = h('input', { type: 'date', max: today(), value: start }), time = h('input', { type: 'time', value: known ? ex.time : fresh ? nowTime() : '12:00' });
      // Nas outras fotos há várias no mesmo minuto: repetida é a que dá exatamente a mesma imagem.
      const dup = other ? (await all('photos')).some(p => p.kind === 'outra' && p.w === img.w && p.h === img.h && p.blob.size === img.blob.size)
        : known && !moved && (await byDate('photos', ex.date)).some(p => p.kind === 'diaria' && p.time === ex.time);
      const it = { img, date, time, skip: dup, caption: other ? captionInput() : null }, pic = h('img', { alt: '' }), opts = h('div', { class: 'stack-s' });
      let n = 0;
      if (other) { const u = URL.createObjectURL(img.blob); urls.push(u); pic.src = u; } else n = await framing(f, it, pic, opts, urls);
      if (aborted) return;
      const doubt = !known && !fresh || dup || moved || n > 1; // com data certa e um só rosto não há nada a decidir
      if (doubt) doubts++;
      const when = h('b'), drawWhen = () => { when.textContent = isDate(date.value) ? `${fmtDate(date.value, 'short')}, ${time.value || '12:00'}` : 'Sem data'; };
      date.addEventListener('change', drawWhen); time.addEventListener('change', drawWhen); drawWhen();
      const hint = h('p', { class: 'small' + (doubt && !(n > 1 && known) ? ' note warn' : ' muted') }, dup ? (other ? 'Esta foto já está nas outras fotos. Não vai ser importada.' : 'Já existe uma foto deste dia e hora. Não vai ser importada.')
        : moved ? `Esta foto foi tirada a ${fmtDate(ex.date, 'short')}. Se guardares assim, fica em ${fmtDate(day, 'short')}.`
        : other && (known || fresh) ? (known ? 'Data lida da foto.' : 'Tirada agora.')
        : known ? (n > 1 ? 'Data lida da foto. Confirma qual é o teu rosto.' : n ? 'Data lida da foto.' : 'Data lida da foto. Não encontrei um rosto, entra sem ajuste.')
        : day && single ? 'Esta foto não traz data. Fica no dia que escolheste.' : guess ? 'A foto não traz data. Usei a do nome do ficheiro: confirma.' : day ? 'Esta foto não traz data. Fica no dia que tinhas aberto: confirma.' : 'Esta foto não traz data. Escolhe o dia.');
      const drop = h('button', { type: 'button', class: 'btn-text', style: { alignSelf: 'flex-start' }, onClick: () => { it.skip = !it.skip; drawDrop(); ready(); } });
      const drawDrop = () => { drop.textContent = it.skip ? 'Importar esta' : 'Não importar esta'; it.row.style.opacity = it.skip ? '.55' : ''; };
      it.more = h('details', null, h('summary', { style: { minHeight: '44px', lineHeight: '44px', color: 'var(--accent)', fontWeight: '600' } }, 'Alterar'), h('div', { class: 'stack-s' }, opts,
        h('label', { class: 'field' }, h('span', null, 'Dia'), date), h('label', { class: 'field' }, h('span', null, 'Hora'), time)));
      it.more.open = doubt && !dup;
      it.row = h('div', { class: 'imp', dataset: { imp: f.name }, style: { order: doubt ? '0' : '1' } },
        h('button', { type: 'button', class: 'imp-pic', 'aria-label': 'Ver a foto em grande', onClick: () => zoom({ src: pic.src, title: when.textContent, alt: 'Foto a importar' }) }, pic), h('div', { class: 'stack-s' }, when, hint, other ? h('label', { class: 'field' }, h('span', null, 'Legenda'), it.caption) : null, it.more, drop));
      drawDrop(); items.push(it); list.append(it.row);
    } catch (e) { failed++; console.warn(e); list.append(h('p', { class: 'note danger' }, `Não foi possível abrir "${f.name}". Não será importada.`)); }
  }
  reading = false; ready();
  info.textContent = `${doubts ? `${plural(doubts, 'foto precisa', 'fotos precisam')} da tua atenção: ${doubts === 1 ? 'está' : 'estão'} no início.` : fresh ? 'Podes guardar.' : 'Datas lidas das fotos. Podes guardar.'}${failed ? ` ${plural(failed, 'ficheiro não abriu', 'ficheiros não abriram')}.` : ''}`;
}
