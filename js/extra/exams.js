// Exames e colheitas. Cada exame é um acontecimento de tipo 'exame', com o resultado em note e as fotografias
// do relatório em photoIds: por isso aparece também no Tempo, no resumo e nos backups sem mudar a base de dados.
import { all, get, put, update, del, uuid } from '../core/db.js';
import { confirmSheet, releaseUrls, isDate } from '../core/util.js';
import { stamp, isPending, eventInfo } from '../core/days.js';
import { askButtons } from './marcar.js';
import { docsField, docsOf, docThumbs } from './docs.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, autosaver } from './common.js';

export const BLOOD = 'Colheita de sangue';
const COMMON = [BLOOD, 'Radiografia', 'Ecografia', 'TAC', 'Ressonância', 'Eletrocardiograma'];
export const examName = (e) => e.title || 'Exame';
export const byNewest = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));
export const allExams = async () => (await all('events')).filter((e) => e.type === 'exame').sort(byNewest);
export const examWhen = (e) => [e.date > today() ? 'Marcado' : null, fmtDate(e.date, 'medium'), e.time].filter(Boolean).join(', ');

export const examCard = (e, urls, done, onResults, edit = editExam) => h('section', { class: 'card stack-s x-exam' }, h('h2', null, examName(e)),
  h('p', { class: 'muted' }, examWhen(e)),
  eventInfo(e).map((t) => h('p', { class: 'x-pre' }, t)), !e.note && !e.wait && !isPending(e) && h('p', { class: 'muted' }, 'Sem nota nem resultado.'),
  e.photoIds?.length > 0 && docThumbs(docsOf(e), urls),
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
  const photos = docsField({ cur, touch: auto.touch, flush: auto.flush, urls, kind: () => 'relatorio', photo: true, groups: [{ scan: 'Digitalizar documento' }] });
  const prepBox = field('Preparação (opcional)', prep), noteBox = field('Resultado ou nota', note, 'Opcional. Podes escrever mais tarde, quando souberes.');
  const ask = h('p', { class: 'hint small muted' }, 'Fica no ecrã Hoje até acontecer. No dia, a app pede para confirmares, adiares ou juntares os resultados.');
  // Antes do dia mostra-se a preparação; a partir do dia, o resultado.
  const drawLater = () => {
    const l = later(), show = (x, v) => { x.style.display = v ? '' : 'none'; };
    show(prepBox, l || cur.prep); show(noteBox, !l || cur.note); show(ask, l); drawKinds();
  };
  drawLater();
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
