import { all, get, put, del, uuid, mainPhotosByDate } from '../core/db.js';
import { getSettings, START } from '../core/settings.js';
import { h, today, nowTime, addDays, fmtDate, fmtNum, isDate, toast, sheet, confirmSheet, plural, releaseUrls } from '../core/util.js';
import { titles, dayNotes, eventType, eventName, eventInfo, currentLeave, stamp } from '../core/days.js';
import { fmtMeasure } from '../core/sanity.js';
import { editExam } from '../extra/exams.js';
import { docsOf, docThumbs, eye } from '../extra/docs.js';
import { editorOf } from '../extra/altas.js';
import { moodLabel, dayMood } from '../core/mood.js';
import { painText } from '../core/dor.js';

export const EVENT_TYPES = [['inicio', 'Início do tratamento'], ['tratamento', 'Tratamento'], ['exame', 'Exame'], ['transfusao', 'Transfusão'], ['internamento', 'Internamento'], ['alta', 'Alta'], ['outro', 'Outro']];

export async function render(root) {
  let urls = [], gone = false;
  let s = await getSettings();
  const list = h('ul', { class: 'tl' });
  async function draw() {
    const [cfg, days, measures, photos, events, labs] = await Promise.all([getSettings(), ...['days', 'measures', 'photos', 'events', 'labs'].map(x => all(x))]);
    if (gone) return;
    s = cfg;
    releaseUrls(urls); urls = [];
    const group = a => { const m = new Map(); for (const x of a) { if (!m.has(x.date)) m.set(x.date, []); m.get(x.date).push(x); } return m; };
    const byId = new Map(days.map(d => [d.id, d])), mains = mainPhotosByDate(photos), mm = group(measures), ee = group(events), ll = group(labs);
    const set = new Set([today(), ...byId.keys(), ...mm.keys(), ...ee.keys(), ...ll.keys(), ...mains.keys()]);
    if (s.treatmentDate) set.add(s.treatmentDate);
    const leave = currentLeave(events), back = leave && leave.temp && leave.back >= today() ? leave.back : null;
    if (back) set.add(back);
    if (s.admissionDate) for (let d = s.admissionDate, i = 0; d <= today() && i < 4000; d = addDays(d, 1), i++) set.add(d);
    list.replaceChildren(...[...set].sort().reverse().map(d => {
      const t = titles(d, s, events), ph = mains.get(d), sum = summary(byId.get(d), mm.get(d) || [], s, ll.has(d)), future = d > today();
      let img = null;
      if (ph) { const u = URL.createObjectURL(ph.blob); urls.push(u); img = h('img', { src: u, alt: 'Foto deste dia', loading: 'lazy', decoding: 'async' }); }
      const named = t.n && !future;
      const body = [img, h('div', { class: 'grow' }, h('h3', null, named ? t.main : fmtDate(d)), named ? h('div', { class: 'small muted' }, fmtDate(d)) : null,
        t.paused && !future ? h('div', { class: 'small tl-out' }, t.paused) : null,
        t.tr && !future ? h('div', { class: 'small', style: { color: 'var(--accent)', fontWeight: 600 } }, `Dia ${t.tr} de tratamento`) : null,
        h('p', { class: 'small', style: { marginTop: '4px' } }, sum || h('span', { class: 'muted' }, future ? 'Previsto' : 'Sem registos')))];
      const marks = [];
      if (d === s.admissionDate) marks.push('Início do internamento');
      if (d === back) marks.push('Regresso previsto ao hospital' + (leave.backTime ? `, ${leave.backTime}` : ''));
      return h('li', { class: [(marks.length || d === s.treatmentDate) && 'key', t.away && 'away'].filter(Boolean).join(' '), dataset: { date: d } }, h('div', { class: 'card' },
        future ? h('div', { class: 'tl-top' }, body) : h('a', { class: 'tl-top', href: '#hoje/' + d }, body),
        marks.map(m => h('div', { class: 'tl-ev' }, h('b', null, m))),
        (ee.get(d) || []).sort((a, b) => (a.time || '').localeCompare(b.time || '')).map(e => h('div', { class: 'tl-ev' }, h('button', { type: 'button', class: 'tl-go', onClick: () => editorOf(e) ? editorOf(e)(e, draw) : e.type === 'exame' ? editExam(e, draw) : eventSheet(e) },
          h('span', { class: 'grow' }, h('b', null, eventName(e)), h('span', { class: 'small muted' }, [e.title ? eventType(e) : null, e.time, ...eventInfo(e)].filter(Boolean).join(', ')))), eye(e, eventName(e))))));
    }));
  }
  function eventSheet(e) {
    const date = h('input', { type: 'date', value: e ? e.date : today() }), time = h('input', { type: 'time', value: e ? e.time || '' : nowTime() });
    const type = h('select', { value: e ? e.type : 'tratamento' }, EVENT_TYPES.map(([v, l]) => h('option', { value: v }, l)));
    const title = h('input', { type: 'text', value: e ? e.title || '' : '', autocomplete: 'off', placeholder: 'Opcional' });
    const note = h('textarea', { value: e ? e.note || '' : '' });
    sheet({
      title: e ? 'Editar evento' : 'Novo evento',
      content: h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', null, 'Tipo'), type),
        h('label', { class: 'field' }, h('span', null, 'Título'), title),
        h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Dia'), date), h('label', { class: 'field' }, h('span', null, 'Hora'), time)),
        h('label', { class: 'field' }, h('span', null, 'Nota'), note), e?.photoIds?.length ? docThumbs(docsOf(e), urls) : null),
      actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
        if (!isDate(date.value)) { toast('Escolhe o dia.', 'warn'); return false; }
        const first = type.value === 'inicio', was = first && e?.id !== START && await get('events', START);
        if (was) { toast(`O início do tratamento já está registado a ${fmtDate(was.date)}. Toca nesse evento para o mudar.`, 'warn'); return false; }
        const id = first ? START : e && e.id !== START ? e.id : uuid();
        await put('events', stamp({ ...e, id, date: date.value, time: time.value, type: type.value, title: title.value.trim(), note: note.value.trim() }, e));
        if (e && e.id !== id) await del('events', e.id); // só o início do tratamento tem um id próprio
        await draw();
      } }, e && { label: 'Apagar', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este evento?', text: `${eventName(e)}, ${fmtDate(e.date)}.${e.photoIds?.length ? ' Os documentos juntos também são apagados.' : ''}`, ok: 'Apagar', danger: true })) return false;
        await del('events', e.id); for (const id of e.photoIds || []) await del('photos', id); await draw();
      } }].filter(Boolean)
    });
  }
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Tempo'), h('button', { type: 'button', class: 'btn', id: 'add-event', onClick: () => eventSheet() }, 'Juntar evento')), list);
  await draw();
  return () => { gone = true; releaseUrls(urls); };
}

function summary(d, measures, s, labs) {
  const out = [];
  if (d) {
    if (dayMood(d)) out.push(`mood ${moodLabel(dayMood(d)).toLowerCase()}`);
    if (d.badDay) out.push('dia mau');
    const sy = d.symptoms || {};
    if (painText(d)) out.push(`dor ${painText(d)}/10`);
    for (const [k, l] of [['nauseas', 'náuseas'], ['cansaco', 'cansaço']]) if (sy[k] != null) out.push(`${l} ${sy[k]}/10`);
    if (d.meals && d.meals.length) out.push(plural(d.meals.length, 'refeição', 'refeições'));
    if (d.fluidsMl != null) out.push(`${fmtNum(d.fluidsMl)} ml`);
  }
  const temps = measures.filter(m => m.type === 'temp'), w = measures.filter(m => m.type === 'peso').sort((a, b) => a.time.localeCompare(b.time)).pop();
  if (temps.length) { const m = temps.reduce((a, b) => b.value > a.value ? b : a); out.push(`${m.value >= s.feverLimit ? 'febre, ' : 'temperatura '}${fmtMeasure(m)}`); }
  if (w) out.push(fmtMeasure(w));
  if (labs) out.push('análises ao sangue');
  const notes = dayNotes(d).map(n => n.text.trim()), text = notes.join('; ');
  if (notes.length) out.push((notes.length > 1 ? `${notes.length} notas: ` : '') + (text.length > 90 ? text.slice(0, 90) + '…' : text));
  const t = out.join(' · ');
  return t && t[0].toUpperCase() + t.slice(1);
}
