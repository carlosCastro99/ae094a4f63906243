// Exames e colheitas. Cada exame é um acontecimento de tipo 'exame', com o resultado em note e as fotografias
// do relatório em photoIds: por isso aparece também no Tempo, no resumo e nos backups sem mudar a base de dados.
import { all, get, put, update, del, uuid } from '../core/db.js';
import { resizeImage, confirmSheet, nowTime, releaseUrls, isDate } from '../core/util.js';
import { stamp, isPending, eventInfo } from '../core/days.js';
import { askButtons } from './marcar.js';
import { scanSheet } from './scan.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, guard, autosaver } from './common.js';

export const BLOOD = 'Colheita de sangue';
const COMMON = [BLOOD, 'Radiografia', 'Ecografia', 'TAC', 'Ressonância', 'Eletrocardiograma'];
export const examName = (e) => e.title || 'Exame';
export const byNewest = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));
export const allExams = async () => (await all('events')).filter((e) => e.type === 'exame').sort(byNewest);
export const examWhen = (e) => [e.date > today() ? 'Marcado' : null, fmtDate(e.date, 'medium'), e.time].filter(Boolean).join(', ');

/** Fotografia de relatório. São guardadas com mais resolução do que o normal: são para se ler. */
const saveImage = (img, date) => put('photos', { id: uuid(), date, time: nowTime(), kind: 'relatorio', ...img, backedUp: false, eyes: null });
const savePicture = async (file, date) => saveImage(await resizeImage(file, 2200, 0.88), date);
/** O mesmo, mas a folha é recortada e endireitada antes de guardar. -> null se a página for posta de lado. */
export async function scanReport(file, date, title) { const page = await scanSheet(file, title); return page && saveImage(page, date); }

/** more: outras ações, antes de apagar. */
export async function viewPhoto(id, onDelete, more = []) {
  const p = await get('photos', id);
  if (!p?.blob) { toast('A fotografia já não existe', 'warn'); return; }
  const url = URL.createObjectURL(p.blob);
  const img = h('img', { src: url, alt: `Fotografia de ${fmtDate(p.date, 'medium')}`, class: 'x-report-img' });
  img.addEventListener('click', () => img.classList.toggle('big'));
  sheet({ title: 'Fotografia', content: [h('p', { class: 'muted small' }, 'Toca na imagem para ampliar.'), h('div', { class: 'x-scroll' }, img)], onClose: () => URL.revokeObjectURL(url),
    actions: onDelete ? [...more, { label: 'Apagar a fotografia', kind: 'danger', onClick: onDelete }] : [] });
}

/** Miniaturas das fotografias de um exame. */
export function thumbs(ids, urls, onTap) {
  const box = h('div', { class: 'x-thumbs' });
  Promise.all(ids.map((id) => get('photos', id))).then((list) => list.forEach((p, i) => {
    if (!p?.blob) return;
    const u = URL.createObjectURL(p.blob); urls.push(u);
    box.append(h('button', { type: 'button', class: 'x-thumb', 'aria-label': `Abrir a fotografia ${i + 1}`, onClick: guard(() => onTap(p.id)) }, h('img', { src: u, alt: '' })));
  })).catch((e) => console.error(e));
  return box;
}

export const examCard = (e, urls, done, onResults, edit = editExam) => h('section', { class: 'card stack-s x-exam' }, h('h2', null, examName(e)),
  h('p', { class: 'muted' }, examWhen(e)),
  eventInfo(e).map((t) => h('p', { class: 'x-pre' }, t)), !e.note && !e.wait && !isPending(e) && h('p', { class: 'muted' }, 'Sem nota nem resultado.'),
  e.photoIds?.length > 0 && thumbs(e.photoIds, urls, (id) => viewPhoto(id)),
  askButtons(e, done), btn('Alterar', () => edit(e, done, { onResults })));

/** preset: { date, time, title } de um registo novo. plan: é para marcar, e o dia fica por escolher. onResults(data): abre os valores das análises desse dia. */
export function editExam(e, done, { preset = {}, onResults, plan = false } = {}) {
  const cur = { id: uuid(), date: today(), time: '', type: 'exame', title: '', note: '', ...preset, ...e, photoIds: [...(e?.photoIds || [])] };
  const urls = [];
  let removed = false, goOn = false, s = null;
  const later = () => (cur.date ? cur.date > today() : plan);
  const has = () => cur.title.trim() || cur.note.trim() || cur.photoIds.length;
  const auto = autosaver(async () => {
    if (removed || !isDate(cur.date) || (!e && !has())) return;
    await put('events', stamp({ ...cur, title: cur.title.trim(), note: cur.note.trim() }, e, plan));
  });
  const wipe = async () => {
    await auto.flush(); removed = true;
    await del('events', cur.id);
    for (const id of cur.photoIds) await del('photos', id);
  };
  const kinds = h('div', { class: 'seg x-kinds' });
  const title = h('input', { type: 'text', value: cur.title, autocomplete: 'off', placeholder: 'Escreve ou escolhe em baixo', onInput: () => { cur.title = title.value; auto.touch(); drawKinds(); } });
  let names = COMMON;
  const results = h('div');
  const drawKinds = () => {
    kinds.replaceChildren(...names.map((k) => chip(k, cur.title.trim() === k, () => { title.value = cur.title = k; auto.touch(); drawKinds(); })));
    results.replaceChildren(onResults && cur.title.trim() === BLOOD && !later() ? btn('Escrever os valores das análises', () => { goOn = true; s.close(); }, 'block') : '');
  };
  // Os nomes que já escreveu ficam à mão, à frente dos habituais.
  allExams().then((l) => { names = [...new Set([BLOOD, ...[...new Set(l.map((x) => x.title).filter((t) => t && !COMMON.includes(t)))].slice(0, 3), ...COMMON])]; drawKinds(); }).catch((err) => console.error(err));
  const day = h('input', { type: 'date', value: cur.date, onInput: () => { if (day.value) { cur.date = day.value; auto.touch(); drawLater(); } } });
  const time = h('input', { type: 'time', value: cur.time || '', onInput: () => { cur.time = time.value; auto.touch(); } });
  const note = h('textarea', { rows: 5, value: cur.note, onInput: () => { cur.note = note.value; auto.touch(); } });
  const prep = h('textarea', { rows: 2, value: cur.prep || '', onInput: () => { cur.prep = prep.value; auto.touch(); } });
  const photos = h('div', { class: 'stack-s' });
  let scan = false; // o último botão tocado: digitalizar um documento, ou juntar uma fotografia tal como está
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onChange: async () => {
    const list = [...file.files]; file.value = '';
    if (!list.length) return;
    const doc = scan;
    if (!doc) toast(list.length > 1 ? 'A guardar as fotografias' : 'A guardar a fotografia');
    for (const [i, f] of list.entries()) {
      try {
        const p = doc ? await scanReport(f, cur.date, list.length > 1 ? `Página ${i + 1} de ${list.length}` : undefined) : await savePicture(f, cur.date);
        if (p) { cur.photoIds.push(p.id); auto.touch(); await auto.flush(); }
      }
      catch (err) { toast(`A fotografia não foi guardada: ${err.message}`, 'danger'); }
    }
    drawPhotos();
  } });
  const pick = (doc) => () => { if (!isDate(cur.date)) { toast('Escolhe primeiro o dia.', 'warn'); return; } scan = doc; file.click(); };
  const drawPhotos = () => photos.replaceChildren(...[file,
    cur.photoIds.length > 0 && thumbs(cur.photoIds, urls, (id) => viewPhoto(id, async () => {
      if (!await confirmSheet({ title: 'Apagar esta fotografia?', text: 'O resto do registo fica guardado.', ok: 'Apagar', danger: true })) return false;
      cur.photoIds = cur.photoIds.filter((x) => x !== id); auto.touch(); await auto.flush(); await del('photos', id); drawPhotos();
    }, [{ label: 'Recortar como documento', onClick: async () => {
      const old = await get('photos', id), p = await scanReport(old.blob, cur.date);
      if (!p) return false;
      cur.photoIds = cur.photoIds.map((x) => (x === id ? p.id : x)); auto.touch(); await auto.flush(); await del('photos', id); drawPhotos();
    } }])),
    btn('Digitalizar documento', pick(true), 'block'), btn(cur.photoIds.length ? 'Juntar mais fotografias' : 'Juntar fotografia', pick(false), 'block')].filter(Boolean));
  const prepBox = field('Preparação (opcional)', prep), noteBox = field('Resultado ou nota', note, 'Opcional. Podes escrever mais tarde, quando souberes.');
  const ask = h('p', { class: 'hint small muted' }, 'Fica no ecrã Hoje até acontecer. No dia, a app pede para confirmares, adiares ou juntares os resultados.');
  // Antes do dia mostra-se a preparação; a partir do dia, o resultado.
  const drawLater = () => {
    const l = later(), show = (x, v) => { x.style.display = v ? '' : 'none'; };
    show(prepBox, l || cur.prep); show(noteBox, !l || cur.note); show(ask, l); drawKinds();
  };
  drawLater(); drawPhotos();
  if (!e && cur.title) auto.touch();
  s = sheet({
    title: e ? 'Alterar registo' : plan ? 'Marcar exame ou colheita' : 'Novo registo', closeLabel: null,
    content: h('div', { class: 'stack' }, field(plan || later() ? 'O que é?' : 'O que foi?', title), kinds, plan ? null : photos,
      h('div', { class: 'two' }, field('Dia', day), field('Hora (opcional)', time)), ask, prepBox, plan ? photos : null, noteBox, results),
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => { if (!has()) { toast('Escreve o que foi.', 'warn'); title.focus(); return false; } if (!isDate(cur.date)) { toast('Escolhe o dia.', 'warn'); return false; } } },
      e && { label: 'Apagar este registo', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este registo?', text: `${examName(cur)}, ${fmtDate(cur.date, 'medium')}: a nota e as fotografias são apagadas.`, ok: 'Apagar', danger: true })) return false;
        await wipe();
      } },
      !e && { label: 'Cancelar', onClick: async () => {
        if ((cur.note.trim() || cur.photoIds.length || cur.title.trim() !== (preset.title || '')) && !await confirmSheet({ title: 'Deitar fora este registo?', text: 'O que escreveste e as fotografias não ficam guardados.', ok: 'Deitar fora', danger: true })) return false;
        await wipe();
      } }].filter(Boolean),
    onClose: async () => {
      await auto.stop();
      // As fotografias seguem o dia do exame, para entrarem no resumo do período certo.
      if (!removed) for (const id of cur.photoIds) if ((await get('photos', id))?.date !== cur.date) await update('photos', id, (p) => p && { ...p, date: cur.date });
      releaseUrls(urls); done?.();
      if (goOn) onResults(cur.date);
    },
  });
}
