import { all, get, put, del, uuid } from '../core/db.js';
import { parseNum, confirmSheet, nowTime, releaseUrls } from '../core/util.js';
import { painsOf } from '../core/dor.js';
import { h, sheet, toast, fmtDate, today, addDays, btn, field, chip, autosaver, onChange, LAB_FIELDS, SYMPTOMS, settings, pref, setPref } from './common.js';
import { lineChart, fmtNum } from './lib/chart.js';
import { isPlan, isPending, eventInfo } from '../core/days.js';
import { editPlan } from './altas.js';
import { BLOOD, allExams, examCard, examName, editExam } from './exams.js';
import { unitKey } from '../core/labpdf.js';
import { readButton } from './labimport.js';
import { docsField, docsOf, docThumbs, eye } from './docs.js';

const REFS = 'labRefs';
const TABS = [['valores', 'Análises'], ['exames', 'Exames'], ['graficos', 'Gráficos']];
let tab = 'valores', span = 30;

// Valores que não estão em LAB_FIELDS: labs.others = [{ name, unit, value }], com value número ou texto ("negativo").
const plain = (t) => t.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
const otherKey = (o) => `${plain(o.name)}|${unitKey(o.unit)}`;
/** Nomes e unidades já usados, sem repetir. */
const knownOthers = (labs) => [...new Map(labs.flatMap((l) => l.others || []).map((o) => [otherKey(o), { name: o.name, unit: o.unit }])).values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
const labValues = (l) => [...LAB_FIELDS.filter((f) => l.values?.[f.key] != null).map((f) => ({ name: f.short || f.label, unit: f.unit, value: l.values[f.key] })), ...(l.others || [])];
/** As páginas do relatório. Antes havia só uma, em photoId, que continua a ser a primeira. */
export const labPages = (l) => l.photoIds || (l.photoId ? [l.photoId] : []);
export const showValue = (v) => (typeof v === 'number' ? fmtNum(v) : v);

/** Os valores lado a lado: uma linha por análise, um dia por coluna, do mais recente para o mais antigo. */
function compare(labs) {
  const cols = labs.filter((l) => labValues(l).length).slice(0, 12);
  if (cols.length < 2) return null;
  const rows = [...LAB_FIELDS.map((f) => ({ name: f.short || f.label, unit: f.unit, of: (l) => l.values?.[f.key] })),
    ...knownOthers(cols).map((o) => ({ ...o, of: (l) => l.others?.find((x) => otherKey(x) === otherKey(o))?.value }))].filter((r) => cols.some((l) => r.of(l) != null));
  return h('section', { class: 'card x-sec', id: 'lab-compare' }, h('h2', null, 'Comparar'), h('div', { class: `x-scroll ${cols.length > 2 ? 'x-wide' : ''}` }, h('table', { class: 'x-table x-cmp' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Análise'), cols.map((l) => h('th', { scope: 'col', class: 'x-num' }, fmtDate(l.date, 'short').slice(0, 5))))),
    h('tbody', null, rows.map((r) => h('tr', null, h('th', { scope: 'row' }, r.name, h('span', { class: 'x-u' }, r.unit)), cols.map((l) => h('td', { class: 'x-num' }, showValue(r.of(l) ?? null) || '–'))))))));
}

export function render(root, [param] = []) {
  if (TABS.some(([k]) => k === param)) tab = param;
  let alive = true, seq = 0, urls = [];
  const draw = async () => {
    const my = ++seq;
    const [labs, s, refs, exams] = await Promise.all([all('labs'), settings(), pref(REFS), allExams()]);
    if (!alive || my !== seq) return;
    labs.sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || 0) - (a.updatedAt || 0));
    const pick = (t) => () => { tab = t; draw(); };
    const body = tab === 'valores' ? values(labs) : tab === 'exames' ? null : await charts(labs, s, refs);
    if (!alive || my !== seq) return;
    releaseUrls(urls); urls = [];
    root.replaceChildren(h('div', { class: 'stack' },
      h('div', { class: 'seg' }, TABS.map(([k, l]) => chip(l, tab === k, pick(k)))), body || examList(exams)));
  };

  const examList = (exams) => h('div', { class: 'stack' },
    btn('Adicionar exame', () => editExam(null, draw), 'primary btn-block'), btn('Marcar para outro dia', () => editExam(null, draw, { preset: { date: '' }, plan: true }), 'block'),
    !exams.length && h('p', { class: 'card empty' }, 'Ainda não há exames registados.'),
    exams.map((e) => examCard(e, urls, draw, openLab(draw), e.out ? editPlan : undefined)));

  const values = (labs) => h('div', { class: 'stack' },
    readButton('Juntar análises de imagens ou PDF', { done: draw, kind: 'primary btn-block' }),
    btn('Escrever análises à mão', () => editLab(null, draw), 'block'),
    !labs.length && h('p', { class: 'card empty' }, 'Ainda não há análises registadas.'),
    compare(labs),
    labs.map((l) => {
      const filled = labValues(l);
      return h('section', { class: 'card stack-s' }, h('h2', null, fmtDate(l.date, 'medium')),
        filled.length ? h('dl', { class: 'x-dl' }, filled.map((f) => h('div', null, h('dt', null, f.name), h('dd', null, showValue(f.value), h('span', { class: 'muted small' }, ` ${f.unit}`)))))
          : h('p', { class: 'muted' }, 'Sem valores escritos.'),
        l.note && h('p', null, l.note),
        h('div', { class: 'x-actions' }, btn('Alterar', () => editLab(l, draw))),
        labPages(l).length > 0 && docThumbs(docsOf({ ...l, photoIds: labPages(l) }), urls));
    }),
    btn('Intervalos de referência', () => editRefs(draw)));

  const charts = async (labs, s, refs) => {
    const [measures, days] = await Promise.all([all('measures'), all('days')]);
    const labPts = (k) => labs.filter((l) => l.values?.[k] != null).map((l) => ({ date: l.date, value: l.values[k] })).reverse();
    const otherPts = (k) => labs.flatMap((l) => (l.others || []).filter((o) => otherKey(o) === k && typeof o.value === 'number').map((o) => ({ date: l.date, value: o.value }))).reverse();
    const mPts = (t) => measures.filter((m) => m.type === t).map((m) => ({ date: m.date, time: m.time, value: m.value }));
    const sPts = (k) => k === 'dor' ? days.flatMap((d) => painsOf(d).map((m) => ({ date: d.id, time: m.time, value: m.v }))) : days.filter((d) => d.symptoms?.[k] != null).map((d) => ({ date: d.id, value: d.symptoms[k] }));
    const sets = {
      labs: [...LAB_FIELDS.map((f) => ({ title: f.short || f.label, unit: f.unit, points: labPts(f.key), ref: refs[f.key] })),
        ...knownOthers(labs).map((o) => ({ title: o.name, unit: o.unit, points: otherPts(otherKey(o)) }))],
      med: [{ title: 'Temperatura', unit: '°C', points: mPts('temp') }, { title: 'Peso', unit: 'kg', points: mPts('peso') }],
      sym: SYMPTOMS.map(([k, label, ten]) => ({ title: label, unit: `0 a 10, ${ten}`, points: sPts(k), min: 0, max: 10 })),
    };
    const every = Object.values(sets).flat().flatMap((c) => c.points.map((p) => p.date)).sort();
    const to = [today(), every.at(-1) || ''].sort().at(-1);
    let from = span ? addDays(to, 1 - span) : every[0] || to;
    if (every[0] && every[0] > from) from = every[0]; // sem dias vazios antes do primeiro registo
    if (from > addDays(to, -6)) from = addDays(to, -6);
    const draw1 = (list) => {
      const has = list.filter((c) => c.points.length);
      const none = list.filter((c) => !c.points.length).map((c) => c.title);
      return [has.map((c) => h('div', { class: 'card' }, lineChart({ ...c, from, to, mark: s.treatmentDate }))),
        none.length > 0 && h('p', { class: 'muted small' }, `Sem valores: ${none.join(', ')}.`)];
    };
    return h('div', { class: 'stack' },
      h('div', { class: 'seg' }, [[14, '14 dias'], [30, '30 dias'], [0, 'Tudo']].map(([n, l]) => chip(l, span === n, () => { span = n; draw(); }))),
      h('p', { class: 'muted small' }, 'Toca num gráfico para ver cada valor. Um dia sem registo fica em branco.'),
      h('h2', { class: 'x-h' }, 'Medições'), draw1(sets.med),
      h('h2', { class: 'x-h' }, 'Sintomas'), draw1(sets.sym),
      h('h2', { class: 'x-h' }, 'Análises'), draw1(sets.labs));
  };
  draw();
  const off = onChange(['labs', 'events', 'measures', 'days', 'settings'], draw);
  return () => { alive = false; off(); releaseUrls(urls); };
}

/** Campos numéricos com vírgula. Texto que não é número fica à vista e é assinalado, nunca descartado em silêncio. */
function numInput(value, onValue, label) {
  const err = h('span', { class: 'hint x-err', role: 'alert' });
  const inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: fmtNum(value), 'aria-label': label });
  const check = () => {
    const raw = inp.value.trim(), v = parseNum(raw);
    const bad = raw !== '' && (v == null || v < 0);
    inp.setAttribute('aria-invalid', String(bad));
    err.textContent = bad ? 'Escreve só o número. Se vier com < ou >, usa a nota.' : '';
    if (!bad) onValue(raw === '' ? null : v);
    return !bad;
  };
  inp.addEventListener('input', check);
  return { inp, err, check };
}

export function editLab(l, done, day = today()) {
  const cur = { ...(l || { id: uuid(), date: day, photoId: null, note: '' }), values: { ...l?.values }, others: (l?.others || []).map((o) => ({ ...o })), photoIds: l ? [...labPages(l)] : [] };
  let removed = false;
  const has = () => LAB_FIELDS.some((f) => cur.values[f.key] != null) || cur.others.some((o) => o.value != null) || cur.photoIds.length || cur.note?.trim();
  const auto = autosaver(async () => {
    if (removed || (!l && !has())) return;
    await put('labs', { ...cur, photoId: cur.photoIds[0] || null, values: Object.fromEntries(LAB_FIELDS.map((f) => [f.key, cur.values[f.key] ?? null])), others: cur.others.filter((o) => o.value != null) });
  });
  const inputs = [];
  const rows = LAB_FIELDS.map((f) => {
    const n = numInput(cur.values[f.key], (v) => { cur.values[f.key] = v; auto.touch(); }, `${f.label}, em ${f.unit}`);
    inputs.push(n);
    return h('div', { class: 'field x-lab' }, h('span', null, f.label), h('div', { class: 'x-unit' }, n.inp, h('span', null, f.unit)), n.err, f.hint && h('span', { class: 'hint' }, f.hint));
  });
  // Outros valores: os nomes já usados aparecem sempre, vazios. Um valor vazio não é guardado.
  const others = h('div', { class: 'stack-s', id: 'lab-others' });
  const otherRow = (o) => {
    const inp = h('input', { type: 'text', autocomplete: 'off', value: showValue(o.value ?? null) ?? '', 'aria-label': [o.name, o.unit && `em ${o.unit}`].filter(Boolean).join(', '), onInput: () => { const t = inp.value.trim(); o.value = t ? parseNum(t) ?? t : null; auto.touch(); } });
    others.append(h('div', { class: 'field x-lab' }, h('span', null, o.name), h('div', { class: 'x-unit' }, inp, h('span', null, o.unit))));
    return inp;
  };
  cur.others.forEach(otherRow);
  const addOther = (o) => { const x = { ...o, value: null }; cur.others.push(x); return otherRow(x); };
  const hasOther = (o) => cur.others.some((x) => otherKey(x) === otherKey(o));
  all('labs').then((labs) => knownOthers(labs).filter((o) => !hasOther(o)).forEach(addOther)).catch((e) => console.error(e));
  const newOther = () => {
    const name = h('input', { type: 'text', autocomplete: 'off' }), unit = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none' });
    let added = null;
    sheet({ title: 'Outro valor', closeLabel: null, content: h('div', { class: 'stack' }, field('Nome, como vem no relatório', name), field('Unidade (opcional)', unit, 'Por exemplo: mg/dL')),
      actions: [{ label: 'Juntar', kind: 'primary', onClick: () => {
        const o = { name: name.value.trim(), unit: unit.value.trim() };
        if (!o.name) { toast('Escreve o nome.', 'warn'); name.focus(); return false; }
        if (LAB_FIELDS.some((f) => [f.label, f.short || f.label].some((x) => plain(x) === plain(o.name)) && (!o.unit || o.unit === f.unit)) || hasOther(o)) { toast('Esse valor já está na lista.', 'warn'); return false; }
        added = addOther(o);
      } }, { label: 'Cancelar' }],
      onClose: () => added?.focus() });
    name.focus();
  };
  const date = h('input', { type: 'date', value: cur.date, max: today(), onInput: (e) => { if (e.target.value) { cur.date = e.target.value; auto.touch(); } } });
  const note = h('textarea', { rows: 3, value: cur.note || '', onInput: (e) => { cur.note = e.target.value; auto.touch(); } });
  const urls = [], photo = docsField({ cur, touch: auto.touch, flush: auto.flush, urls, kind: () => 'relatorio', groups: [{ scan: 'Digitalizar o relatório' }] });
  const s = sheet({
    title: l ? 'Alterar análises' : 'Novas análises', closeLabel: null,
    content: [field('Data da colheita', date), readButton('Ler os valores de imagens ou PDF', { done, day: () => cur.date, start: () => s.close() }), photo,
      h('p', { class: 'note' }, 'As unidades aqui são fixas. Antes de escrever, confirma no relatório se a unidade é a mesma.'),
      rows, others, btn('Juntar outro valor', newOther, 'block'), field('Nota (opcional)', note)],
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => {
        const bad = inputs.find((n) => !n.check());
        if (bad) { bad.inp.scrollIntoView({ block: 'center' }); toast('Há um valor que não é um número', 'warn'); return false; }
      } },
      l && { label: 'Apagar estas análises', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar estas análises?', text: `${fmtDate(cur.date, 'medium')}: os valores e as páginas do relatório são apagados.`, ok: 'Apagar', danger: true })) return false;
        await auto.flush(); removed = true;
        await del('labs', cur.id); for (const id of cur.photoIds) await del('photos', id);
      } },
      !l && { label: 'Cancelar', onClick: async () => {
        await auto.flush();
        if (has()) {
          if (!await confirmSheet({ title: 'Deitar fora o que escreveste?', text: 'Estes valores não ficam guardados.', ok: 'Deitar fora', danger: true })) return false;
          removed = true; await del('labs', cur.id); for (const id of cur.photoIds) await del('photos', id);
        }
      } }].filter(Boolean),
    onClose: async () => { await auto.stop(); releaseUrls(urls); done?.(); },
  });
}

async function editRefs(done) {
  const cur = await pref(REFS);
  const auto = autosaver(() => setPref(REFS, Object.fromEntries(LAB_FIELDS.map((f) => [f.key, cur[f.key] || null]))));
  const inputs = [];
  const one = (f, k, label) => {
    const n = numInput(cur[f.key]?.[k], (v) => { cur[f.key] = { min: null, max: null, ...(cur[f.key] || {}), [k]: v }; auto.touch(); }, `${f.label}, ${label}, em ${f.unit}`);
    inputs.push(n);
    return h('div', { class: 'field' }, h('span', { class: 'hint' }, label), n.inp, n.err);
  };
  sheet({
    title: 'Intervalos de referência', closeLabel: null,
    content: [h('p', { class: 'muted' }, 'Opcional. Copia os que vêm no teu relatório; aparecem como linhas nos gráficos. A app não traz nenhuns.'),
      LAB_FIELDS.map((f) => h('div', { class: 'field' }, h('span', null, f.label, h('span', { class: 'muted small' }, ` ${f.unit}`)), h('div', { class: 'two' }, one(f, 'min', 'Mínimo'), one(f, 'max', 'Máximo'))))],
    actions: [{ label: 'Concluir', kind: 'primary', onClick: () => { if (inputs.some((n) => !n.check())) { toast('Há um valor que não é um número', 'warn'); return false; } } }],
    onClose: async () => { await auto.stop(); done?.(); },
  });
}

/** Abre as análises desse dia, ou umas novas. */
export const openLab = (done) => async (date) => editLab((await all('labs')).find((l) => l.date === date) || null, done, date);

/** Cartão do ecrã Hoje, junto das notas: o que foi feito nesse dia, com a hora e uma fotografia. */
export function dayCard(date) {
  const box = h('div');
  let urls = [];
  const row = async (r, name, sub, onTap) => {
    const p = r.photoIds?.length && await get('photos', r.photoIds[0]);
    const u = p?.blob && URL.createObjectURL(p.blob);
    if (u) urls.push(u);
    return h('div', { class: 'x-item' }, h('button', { type: 'button', class: 'meal', onClick: onTap }, u && h('img', { src: u, alt: '' }), h('span', { class: 'grow' }, h('b', null, name), sub && h('span', { class: 'small muted sub x-cut' }, sub))), eye(r, name));
  };
  let seq = 0;
  const draw = async () => {
    const my = ++seq;
    const [labs, exams] = await Promise.all([all('labs'), allExams()]);
    const old = urls; urls = [];
    const rows = await Promise.all([...exams.filter((e) => e.date === date && !isPlan(e)).reverse().map((e) => row(e, examName(e), [e.time, ...(isPending(e) || e.wait ? eventInfo(e) : [e.note])].filter(Boolean).join(' · '), () => editExam(e, draw, { onResults: openLab(draw) }))),
      ...labs.filter((l) => l.date === date).map((l) => row({ ...l, photoIds: labPages(l) }, 'Análises ao sangue', labValues(l).map((v) => `${v.name} ${showValue(v.value)}`).join(', ') || l.note || 'Sem valores escritos', () => editLab(l, draw)))]);
    releaseUrls(old);
    if (my === seq) box.replaceChildren(...rows);
  };
  const add = (title) => () => editExam(null, draw, { preset: { date, time: date === today() ? nowTime() : '', title }, onResults: openLab(draw) });
  const el = h('section', { class: 'card stack', id: 'day-exams' }, h('h2', null, 'Exames e colheitas'), box,
    btn(BLOOD, add(BLOOD), 'block', { id: 'add-blood' }), btn('Outro exame', add(''), 'block', { id: 'add-exam' }),
    btn('Marcar para outro dia', () => editExam(null, draw, { preset: { date: '' }, plan: true }), 'block', { id: 'add-mark' }),
    h('a', { class: 'btn-text x-all', href: '#labs/exames' }, 'Ver todos'));
  draw().catch((e) => console.error(e));
  return { el, stop: () => { seq++; releaseUrls(urls); } };
}
