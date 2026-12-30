import { all, get, put, del, uuid } from '../core/db.js';
import { parseNum, resizeImage, confirmSheet, nowTime } from '../core/util.js';
import { painsOf } from '../core/dor.js';
import { h, sheet, toast, fmtDate, today, addDays, btn, field, chip, autosaver, onChange, LAB_FIELDS, SYMPTOMS, settings, pref, setPref } from './common.js';
import { lineChart, fmtNum } from './lib/chart.js';

const REFS = 'labRefs';
let tab = 'valores', span = 30;

export function render(root) {
  let alive = true, seq = 0;
  const draw = async () => {
    const my = ++seq;
    const [labs, s, refs] = await Promise.all([all('labs'), settings(), pref(REFS)]);
    if (!alive || my !== seq) return;
    labs.sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || 0) - (a.updatedAt || 0));
    const pick = (t) => () => { tab = t; draw(); };
    const body = tab === 'valores' ? values(labs) : await charts(labs, s, refs);
    if (!alive || my !== seq) return;
    root.replaceChildren(h('div', { class: 'stack' },
      h('div', { class: 'seg' }, chip('Valores', tab === 'valores', pick('valores')), chip('Gráficos', tab === 'graficos', pick('graficos'))), body));
  };

  const values = (labs) => h('div', { class: 'stack' },
    btn('Adicionar análises', () => editLab(null, draw), 'primary btn-block'),
    !labs.length && h('p', { class: 'card empty' }, 'Ainda não há análises registadas.'),
    labs.map((l) => {
      const filled = LAB_FIELDS.filter((f) => l.values?.[f.key] != null);
      return h('section', { class: 'card stack-s' }, h('h2', null, fmtDate(l.date, 'medium')),
        filled.length ? h('dl', { class: 'x-dl' }, filled.map((f) => h('div', null, h('dt', null, f.short || f.label), h('dd', null, fmtNum(l.values[f.key]), h('span', { class: 'muted small' }, ` ${f.unit}`)))))
          : h('p', { class: 'muted' }, 'Sem valores escritos.'),
        l.note && h('p', null, l.note),
        h('div', { class: 'x-actions' }, btn('Alterar', () => editLab(l, draw)), l.photoId && btn('Ver relatório', () => viewPhoto(l.photoId))));
    }),
    btn('Intervalos de referência', () => editRefs(draw)));

  const charts = async (labs, s, refs) => {
    const [measures, days] = await Promise.all([all('measures'), all('days')]);
    const labPts = (k) => labs.filter((l) => l.values?.[k] != null).map((l) => ({ date: l.date, value: l.values[k] })).reverse();
    const mPts = (t) => measures.filter((m) => m.type === t).map((m) => ({ date: m.date, time: m.time, value: m.value }));
    const sPts = (k) => k === 'dor' ? days.flatMap((d) => painsOf(d).map((m) => ({ date: d.id, time: m.time, value: m.v }))) : days.filter((d) => d.symptoms?.[k] != null).map((d) => ({ date: d.id, value: d.symptoms[k] }));
    const sets = {
      labs: LAB_FIELDS.map((f) => ({ title: f.short || f.label, unit: f.unit, points: labPts(f.key), ref: refs[f.key] })),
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
  const off = onChange(['labs', 'measures', 'days', 'settings'], draw);
  return () => { alive = false; off(); };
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

export function editLab(l, done) {
  const cur = l ? { ...l, values: { ...l.values } } : { id: uuid(), date: today(), values: {}, photoId: null, note: '' };
  let removed = false;
  const has = () => LAB_FIELDS.some((f) => cur.values[f.key] != null) || cur.photoId || cur.note.trim();
  const auto = autosaver(async () => {
    if (removed || (!l && !has())) return;
    await put('labs', { ...cur, values: Object.fromEntries(LAB_FIELDS.map((f) => [f.key, cur.values[f.key] ?? null])) });
  });
  const inputs = [];
  const rows = LAB_FIELDS.map((f) => {
    const n = numInput(cur.values[f.key], (v) => { cur.values[f.key] = v; auto.touch(); }, `${f.label}, em ${f.unit}`);
    inputs.push(n);
    return h('div', { class: 'field x-lab' }, h('span', null, f.label), h('div', { class: 'x-unit' }, n.inp, h('span', null, f.unit)), n.err, f.hint && h('span', { class: 'hint' }, f.hint));
  });
  const date = h('input', { type: 'date', value: cur.date, max: today(), onInput: (e) => { if (e.target.value) { cur.date = e.target.value; auto.touch(); } } });
  const note = h('textarea', { rows: 3, value: cur.note || '', onInput: (e) => { cur.note = e.target.value; auto.touch(); } });
  const photo = h('div', { class: 'stack-s' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    try {
      toast('A guardar a fotografia');
      const img = await resizeImage(f, 2200, 0.88); // mais resolução do que o normal: é para se ler
      const rec = await put('photos', { id: uuid(), date: cur.date, time: nowTime(), kind: 'relatorio', ...img, backedUp: false, eyes: null });
      const old = cur.photoId;
      cur.photoId = rec.id; auto.touch(); await auto.flush();
      if (old) await del('photos', old);
      drawPhoto();
    } catch (e) { toast(`A fotografia não foi guardada: ${e.message}`, 'danger'); }
  } });
  const drawPhoto = () => photo.replaceChildren(...[file,
    btn(cur.photoId ? 'Trocar a fotografia do relatório' : 'Fotografar ou escolher o relatório', () => file.click(), 'block'),
    cur.photoId && btn('Ver relatório', () => viewPhoto(cur.photoId), 'block'),
    cur.photoId && h('button', { type: 'button', class: 'btn-text', onClick: async () => {
      if (!await confirmSheet({ title: 'Apagar esta fotografia?', text: 'Os valores escritos ficam guardados.', ok: 'Apagar', danger: true })) return;
      const old = cur.photoId; cur.photoId = null; auto.touch(); await auto.flush(); await del('photos', old); drawPhoto();
    } }, 'Apagar a fotografia')].filter(Boolean));
  drawPhoto();
  sheet({
    title: l ? 'Alterar análises' : 'Novas análises', closeLabel: null,
    content: [field('Data da colheita', date), photo,
      h('p', { class: 'note' }, 'As unidades aqui são fixas. Antes de escrever, confirma no relatório se a unidade é a mesma.'),
      rows, field('Nota (opcional)', note)],
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => {
        const bad = inputs.find((n) => !n.check());
        if (bad) { bad.inp.scrollIntoView({ block: 'center' }); toast('Há um valor que não é um número', 'warn'); return false; }
      } },
      l && { label: 'Apagar estas análises', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar estas análises?', text: `${fmtDate(cur.date, 'medium')}: os valores e a fotografia do relatório são apagados.`, ok: 'Apagar', danger: true })) return false;
        await auto.flush(); removed = true;
        await del('labs', cur.id); if (cur.photoId) await del('photos', cur.photoId);
      } },
      !l && { label: 'Cancelar', onClick: async () => {
        await auto.flush();
        if (has()) {
          if (!await confirmSheet({ title: 'Deitar fora o que escreveste?', text: 'Estes valores não ficam guardados.', ok: 'Deitar fora', danger: true })) return false;
          removed = true; await del('labs', cur.id); if (cur.photoId) await del('photos', cur.photoId);
        }
      } }].filter(Boolean),
    onClose: async () => { await auto.stop(); done?.(); },
  });
}

async function viewPhoto(id) {
  const p = await get('photos', id);
  if (!p?.blob) { toast('A fotografia já não existe', 'warn'); return; }
  const url = URL.createObjectURL(p.blob);
  const img = h('img', { src: url, alt: `Relatório de ${fmtDate(p.date, 'medium')}`, class: 'x-report-img' });
  img.addEventListener('click', () => img.classList.toggle('big'));
  sheet({ title: 'Relatório', content: [h('p', { class: 'muted small' }, 'Toca na imagem para ampliar.'), h('div', { class: 'x-scroll' }, img)], onClose: () => URL.revokeObjectURL(url) });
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
