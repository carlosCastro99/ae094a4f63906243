// Exames e colheitas. Cada exame é um acontecimento de tipo 'exame', com o resultado em note e as fotografias
// do relatório em photoIds: por isso aparece também no Tempo, no resumo e nos backups sem mudar a base de dados.
import { all, get, put, update, del, uuid } from '../core/db.js';
import { resizeImage, confirmSheet, nowTime, releaseUrls } from '../core/util.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, guard, autosaver } from './common.js';

export const BLOOD = 'Colheita de sangue';
const COMMON = [BLOOD, 'Radiografia', 'Ecografia', 'TAC', 'Ressonância', 'Eletrocardiograma'];
export const examName = (e) => e.title || 'Exame';
export const byNewest = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));
export const allExams = async () => (await all('events')).filter((e) => e.type === 'exame').sort(byNewest);
export const examWhen = (e) => [e.date > today() ? 'Marcado' : null, fmtDate(e.date, 'medium'), e.time].filter(Boolean).join(', ');

/** Fotografia de relatório. São guardadas com mais resolução do que o normal: são para se ler. */
export const saveReport = async (file, date) => put('photos', { id: uuid(), date, time: nowTime(), kind: 'relatorio', ...await resizeImage(file, 2200, 0.88), backedUp: false, eyes: null });

export async function viewPhoto(id, onDelete) {
  const p = await get('photos', id);
  if (!p?.blob) { toast('A fotografia já não existe', 'warn'); return; }
  const url = URL.createObjectURL(p.blob);
  const img = h('img', { src: url, alt: `Fotografia de ${fmtDate(p.date, 'medium')}`, class: 'x-report-img' });
  img.addEventListener('click', () => img.classList.toggle('big'));
  sheet({ title: 'Fotografia', content: [h('p', { class: 'muted small' }, 'Toca na imagem para ampliar.'), h('div', { class: 'x-scroll' }, img)], onClose: () => URL.revokeObjectURL(url),
    actions: onDelete ? [{ label: 'Apagar a fotografia', kind: 'danger', onClick: onDelete }] : [] });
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
  e.note ? h('p', { class: 'x-pre' }, e.note) : e.date <= today() && h('p', { class: 'muted' }, 'Sem nota nem resultado.'),
  e.photoIds?.length > 0 && thumbs(e.photoIds, urls, (id) => viewPhoto(id)),
  btn('Alterar', () => edit(e, done, { onResults })));

/** preset: { date, time, title } de um registo novo. onResults(data): abre os valores das análises desse dia. */
export function editExam(e, done, { preset = {}, onResults } = {}) {
  const cur = { id: uuid(), date: today(), time: '', type: 'exame', title: '', note: '', ...preset, ...e, photoIds: [...(e?.photoIds || [])] };
  const urls = [];
  let removed = false, goOn = false, s = null;
  const has = () => cur.title.trim() || cur.note.trim() || cur.photoIds.length;
  const auto = autosaver(async () => {
    if (removed || (!e && !has())) return;
    await put('events', { ...cur, title: cur.title.trim(), note: cur.note.trim() });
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
    results.replaceChildren(onResults && cur.title.trim() === BLOOD ? btn('Escrever os valores das análises', () => { goOn = true; s.close(); }, 'block') : '');
  };
  // Os nomes que já escreveu ficam à mão, à frente dos habituais.
  allExams().then((l) => { names = [...new Set([BLOOD, ...[...new Set(l.map((x) => x.title).filter((t) => t && !COMMON.includes(t)))].slice(0, 3), ...COMMON])]; drawKinds(); }).catch((err) => console.error(err));
  const day = h('input', { type: 'date', value: cur.date, onInput: () => { if (day.value) { cur.date = day.value; auto.touch(); } } });
  const time = h('input', { type: 'time', value: cur.time || '', onInput: () => { cur.time = time.value; auto.touch(); } });
  const note = h('textarea', { rows: 5, value: cur.note, onInput: () => { cur.note = note.value; auto.touch(); } });
  const photos = h('div', { class: 'stack-s' });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onChange: async () => {
    const list = [...file.files]; file.value = '';
    if (!list.length) return;
    toast(list.length > 1 ? 'A guardar as fotografias' : 'A guardar a fotografia');
    for (const f of list) {
      try { cur.photoIds.push((await saveReport(f, cur.date)).id); auto.touch(); await auto.flush(); }
      catch (err) { toast(`A fotografia não foi guardada: ${err.message}`, 'danger'); }
    }
    drawPhotos();
  } });
  const drawPhotos = () => photos.replaceChildren(...[file,
    cur.photoIds.length > 0 && thumbs(cur.photoIds, urls, (id) => viewPhoto(id, async () => {
      if (!await confirmSheet({ title: 'Apagar esta fotografia?', text: 'O resto do registo fica guardado.', ok: 'Apagar', danger: true })) return false;
      cur.photoIds = cur.photoIds.filter((x) => x !== id); auto.touch(); await auto.flush(); await del('photos', id); drawPhotos();
    })),
    btn(cur.photoIds.length ? 'Juntar mais fotografias' : 'Juntar fotografia', () => file.click(), 'block')].filter(Boolean));
  drawKinds(); drawPhotos();
  if (!e && cur.title) auto.touch();
  s = sheet({
    title: e ? 'Alterar registo' : 'Novo registo', closeLabel: null,
    content: h('div', { class: 'stack' }, field('O que foi?', title), kinds, photos,
      h('div', { class: 'two' }, field('Dia', day), field('Hora (opcional)', time)),
      field('Resultado ou nota', note, 'Opcional. Podes escrever mais tarde, quando souberes.'), results),
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => { if (!has()) { toast('Escreve o que foi.', 'warn'); title.focus(); return false; } } },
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
