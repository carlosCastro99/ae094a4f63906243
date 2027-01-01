import { doseText, daysText, withHome } from '../core/doses.js';
import { all } from '../core/db.js';
import { dayNotes, eventType, eventInfo } from '../core/days.js';
import { painsOf, painText } from '../core/dor.js';
import { resizeImage, isDate, fmtNum as num, plural } from '../core/util.js';
import { h, toast, fmtDate, today, addDays, diffDays, btn, field, chip, onChange, LAB_FIELDS, SYMPTOMS, MEASURES, settings, dayLabels, shareFile, fmtSize, icon } from './common.js';
import { showValue } from './labs.js';
import { PDFDoc } from './lib/pdf.js';

const n1 = (v) => num(v == null ? null : Math.round(v * 100) / 100);
const sd = (d) => fmtDate(d, 'short');
const dm = (d) => sd(d).slice(0, 5);
const SHORT = { 'Qualidade do sono': 'Sono' };
const TRANSIT = { normal: 'normal', preso: 'preso', diarreia: 'diarreia' };
const HM = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));

/** Junta só o que está registado. Devolve secções prontas a mostrar no ecrã ou no PDF. */
export async function collect(from, to, { notes = false } = {}) {
  const [s, days, measures, doses, labs, events, questions, meds] = await Promise.all([settings(), all('days'), all('measures'), all('doses'), all('labs'), all('events'), all('questions'), all('meds')]);
  const inside = (d) => d >= from && d <= to;
  const total = diffDays(from, to) + 1;
  const D = days.filter((d) => inside(d.id)).sort((a, b) => a.id.localeCompare(b.id));
  const M = measures.filter((m) => inside(m.date)).sort(HM);
  const dates = Array.from({ length: total }, (_, i) => addDays(from, i));
  const symDays = D.filter((d) => SYMPTOMS.some(([k]) => d.symptoms?.[k] != null) || d.symptoms?.transito);
  const foodDays = D.filter((d) => d.meals?.length || d.fluidsMl != null && d.fluidsMl > 0);
  const measDays = new Set(M.map((m) => m.date));
  const of = (n) => `${n}\u00a0de\u00a0${total}`;
  const sections = [];
  const add = (title, ...blocks) => sections.push({ title, blocks: blocks.flat().filter(Boolean) });
  const p = (text) => ({ p: text });
  const table = (cols, rows, opt) => ({ cols, rows, ...opt });
  const NONE = p('Sem registos neste período.');

  add('Dias preenchidos', table([{ label: 'Registo', w: 3 }, { label: 'Dias com registo', w: 2, align: 'right' }], [
    ['Sintomas', of(symDays.length)], ['Alimentação e líquidos', of(foodDays.length)], ['Medições', of(measDays.size)]]),
  p('Os dias sem registo não contam para nenhum valor abaixo.'));

  // Sintomas
  if (symDays.length) {
    const present = SYMPTOMS.filter(([k]) => D.some((d) => d.symptoms?.[k] != null));
    const hasTransit = D.some((d) => d.symptoms?.transito);
    const rows = present.map(([k, label]) => {
      const v = k === 'dor' ? D.flatMap((d) => painsOf(d).map((m) => ({ d: d.id, v: m.v }))) : D.filter((d) => d.symptoms?.[k] != null).map((d) => ({ d: d.id, v: d.symptoms[k] }));
      return [label, of(new Set(v.map((x) => x.d)).size), String(Math.min(...v.map((x) => x.v))), String(Math.max(...v.map((x) => x.v))), `${v.at(-1).v} (${dm(v.at(-1).d)})`];
    });
    const bad = D.filter((d) => d.badDay), varied = D.filter((d) => painsOf(d).length > 1);
    add('Sintomas (escala de 0 a 10)',
      rows.length && table([{ label: 'Sintoma', w: 2.6 }, { label: 'Dias', w: 1.5, align: 'right' }, { label: 'Mínimo', w: 1.3, align: 'right' }, { label: 'Máximo', w: 1.3, align: 'right' }, { label: 'Último', w: 1.9, align: 'right' }], rows),
      p('Na qualidade do sono e no humor, 10 é o melhor. Nos outros, 10 é o pior.'),
      hasTransit && p(`Trânsito intestinal: ${Object.keys(TRANSIT).map((t) => [t, D.filter((d) => d.symptoms?.transito === t).length]).filter(([, n]) => n).map(([t, n]) => `${TRANSIT[t]} em ${plural(n, 'dia', 'dias')}`).join(', ')}.`),
      bad.length && p(`Marcados como dia difícil: ${bad.map((d) => dm(d.id)).join(', ')}.`),
      { sub: 'Dia a dia' },
      table([{ label: 'Dia', w: 1.2 }, ...present.map(([, l]) => ({ label: SHORT[l] || l, w: l.length === 11 ? 1.85 : 1.3, align: 'right' })), ...(hasTransit ? [{ label: 'Trânsito', w: 1.4, align: 'right' }] : [])],
        symDays.map((d) => [dm(d.id), ...present.map(([k]) => (d.symptoms?.[k] == null ? '–' : k === 'dor' ? painText(d, '-') : String(d.symptoms[k]))), ...(hasTransit ? [d.symptoms?.transito || '–'] : [])]), { small: true }),
      p('Um traço quer dizer que não há registo nesse dia.'),
      varied.length && { sub: 'Dor ao longo do dia' },
      varied.length && p('Só os dias em que a dor mudou.'),
      varied.map((d) => p(`${dm(d.id)}: ${painsOf(d).map((m) => `${m.v}${m.time ? ` às ${m.time}` : ' (sem hora)'}${notes && m.note ? ` (${m.note})` : ''}`).join('; ')}.`)));
  } else add('Sintomas', NONE);

  // Medições
  if (M.length) {
    const rows = [];
    for (const [t, info] of Object.entries(MEASURES)) {
      const v = M.filter((m) => m.type === t && m.value != null);
      if (!v.length) continue;
      const f = (m) => `${n1(m.value)}${m.value2 != null ? `/${n1(m.value2)}` : ''} (${dm(m.date)}${m.time ? ` ${m.time}` : ''})`;
      const lo = v.reduce((a, b) => (b.value < a.value ? b : a)), hi = v.reduce((a, b) => (b.value > a.value ? b : a));
      rows.push([`${info.label} (${info.unit})`, String(v.length), f(lo), f(hi), f(v.at(-1))]);
    }
    const lim = Number(s.feverLimit) || null;
    const hot = lim ? M.filter((m) => m.type === 'temp' && m.value >= lim) : [];
    const w = M.filter((m) => m.type === 'peso');
    add('Medições',
      table([{ label: 'Medição', w: 2.7 }, { label: 'N.º', w: 0.7, align: 'right' }, { label: 'Mínimo', w: 2.2, align: 'right' }, { label: 'Máximo', w: 2.2, align: 'right' }, { label: 'Último', w: 2.2, align: 'right' }], rows),
      lim && M.some((m) => m.type === 'temp') && p(hot.length ? `Temperaturas de ${n1(lim)} °C ou mais: ${hot.map((m) => `${n1(m.value)} (${dm(m.date)}${m.time ? ` ${m.time}` : ''})`).join('; ')}.` : `Nenhuma temperatura registada de ${n1(lim)} °C ou mais.`),
      w.length > 1 && p(`Peso: ${n1(w[0].value)} kg em ${dm(w[0].date)}, ${n1(w.at(-1).value)} kg em ${dm(w.at(-1).date)} (diferença de ${w.at(-1).value - w[0].value > 0 ? '+' : ''}${n1(w.at(-1).value - w[0].value)} kg).`));
  } else add('Medições', NONE);

  // Alimentação
  if (foodDays.length) {
    const c = (d, a) => String((d.meals || []).filter((m) => m.amount === a).length);
    add('Alimentação', table([{ label: 'Dia', w: 1.2 }, { label: 'Registos', w: 1.6, align: 'right' }, { label: 'Tudo', w: 1.1, align: 'right' }, { label: 'Metade', w: 1.3, align: 'right' }, { label: 'Nada', w: 1.1, align: 'right' }, { label: 'Não toleradas', w: 1.9, align: 'right' }, { label: 'Líquidos (ml)', w: 1.9, align: 'right' }],
      foodDays.map((d) => (d.meals?.length ? [dm(d.id), String(d.meals.length), c(d, 'tudo'), c(d, 'metade'), c(d, 'nada'), String(d.meals.filter((m) => m.tolerated === false).length)] : [dm(d.id), '–', '–', '–', '–', '–']).concat(d.fluidsMl ? n1(d.fluidsMl) : '–'))));
  } else add('Alimentação', NONE);

  // Medicação
  const S = doses.filter((d) => inside(d.date) && d.sos).sort(HM);
  add('Tomas SOS', S.length ? table([{ label: 'Dia e hora', w: 1.6 }, { label: 'Medicamento', w: 3 }, { label: 'Dose', w: 2 }, { label: 'Efeito (0 a 10)', w: 1.7, align: 'right' }],
    S.map((d) => [`${dm(d.date)} ${d.time}`, d.medName + (d.note ? `\n${d.note}` : ''), d.dose || '–', d.effect == null ? '–' : String(d.effect)])) : NONE,
  S.length && p('Efeito: 0 = não aliviou nada, 10 = aliviou por completo.'));
  for (const [home, title] of [[true, 'Medicação em casa, escrita por mim'], [false, withHome(meds, events).some((m) => m.home) ? 'Medicação no hospital, escrita por mim' : 'Lista de medicação atual, escrita por mim']]) {
    const list = withHome(meds, events).filter((m) => m.home === home && m.active !== false && m.name).sort((a, b) => (a.name + (a.strength || '')).localeCompare(b.name + (b.strength || ''), 'pt'));
    if (list.length) add(title, table([{ label: 'Medicamento', w: 3 }, { label: 'Dose', w: 2 }, { label: 'Horários', w: 2.5 }], list.map((m) => [[m.name, m.strength].filter(Boolean).join(' '), [doseText(m), m.dose].filter(Boolean).join('\n') || '–', m.sos ? (m.gap > 0 ? `SOS, intervalo de ${n1(m.gap)} h` : 'SOS') : [(m.schedule || []).join(', '), daysText(m)].filter(Boolean).join('\n') || '–'])));
  }

  // Análises
  const L = labs.filter((l) => inside(l.date)).sort((a, b) => a.date.localeCompare(b.date));
  if (L.length) {
    const used = LAB_FIELDS.filter((f) => L.some((l) => l.values?.[f.key] != null));
    const noted = L.filter((l) => l.note);
    add('Análises', used.length && table([{ label: 'Dia', w: 1 }, ...used.map((f) => ({ label: `${f.short || f.label} ${f.unit}`, w: f.label.length > 10 ? 1.75 : 1.5, align: 'right' }))],
      L.map((l) => [dm(l.date), ...used.map((f) => n1(l.values?.[f.key]) || '–')]), { small: true }),
    L.filter((l) => l.others?.length).map((l) => p(`Outros valores de ${dm(l.date)}: ${l.others.map((o) => [o.name, showValue(o.value), o.unit].filter(Boolean).join(' ')).join('; ')}.`)),
    noted.map((l) => p(`Nota de ${dm(l.date)}: ${l.note}`)), p('Valores copiados à mão do relatório do laboratório.'));
  } else add('Análises', NONE);

  const E = events.filter((e) => inside(e.date)).sort(HM);
  add('Acontecimentos', E.length ? table([{ label: 'Dia', w: 1.4 }, { label: 'Tipo', w: 1.6 }, { label: 'Descrição', w: 5 }], E.map((e) => [`${dm(e.date)}${e.time ? ` ${e.time}` : ''}`, eventType(e), [e.title, ...eventInfo(e)].filter(Boolean).join('\n') || '–'])) : NONE);

  const Q = questions.filter((q) => !q.done).sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
  add('Perguntas por responder', Q.length ? Q.map((q, i) => p(`${i + 1}. ${q.text}`)) : p('Nenhuma.'));

  if (notes) {
    const N = D.flatMap((d) => dayNotes(d).map((n) => p(`${dm(d.id)}${n.time ? ` ${n.time}` : ''}: ${n.text.trim()}`)));
    add('As minhas notas', N.length ? N : NONE);
  }
  const { stay, treat } = dayLabels(to, s, events);
  const intro = [`${sd(from)} a ${sd(to)} (${plural(total, 'dia', 'dias')})`,
    stay && `Internamento desde ${sd(s.admissionDate)}. No fim deste período: ${stay.toLowerCase()}.`,
    treat && `Início do tratamento a ${sd(s.treatmentDate)}. No fim deste período: ${treat.toLowerCase()}.`].filter(Boolean);
  return { from, to, dates, intro, sections };
}

export async function buildPdf(from, to, { notes, daily, reports } = {}) {
  const data = await collect(from, to, { notes });
  const title = 'Resumo do diário';
  const doc = new PDFDoc({ title: `${title}, ${sd(from)} a ${sd(to)}`, footer: `Registos pessoais. Não é um documento clínico. Preparado a ${sd(today())}.` });
  doc.text(title, { size: 20, bold: true, after: 4 });
  data.intro.forEach((l) => doc.text(l, { size: 11.5, gray: 0.25, after: 1 }));
  for (const sec of data.sections) {
    doc.heading(sec.title, { keep: sec.blocks[0]?.cols ? 52 : 20 });
    for (const b of sec.blocks) {
      if (b.p != null) doc.text(b.p, { after: 4 });
      else if (b.sub) { doc.need(70); doc.space(4); doc.text(b.sub, { bold: true, after: 2 }); } else if (b.cols) doc.table(b.cols, b.rows, { size: b.small ? 8.5 : 9.5 });
    }
  }
  if (daily || reports) {
    // As páginas de um relatório seguem a ordem do documento.
    const at = new Map([...await all('events'), ...await all('labs')].flatMap((r) => r.photoIds || []).map((id, i) => [id, i]));
    const list = (await all('photos')).filter((x) => x.date >= from && x.date <= to && ((daily && x.kind === 'diaria') || (reports && x.kind === 'relatorio'))).sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0) || HM(a, b));
    if (list.length) doc.heading('Fotografias', { keep: 320 });
    for (const x of list) { // uma de cada vez, reduzida
      const r = x.kind === 'relatorio';
      const im = await resizeImage(x.blob, r ? 1800 : 900, 0.82);
      doc.image(new Uint8Array(await im.blob.arrayBuffer()), im.w, im.h, { maxH: r ? 640 : 280, caption: `${r ? 'Relatório' : 'Fotografia'}, ${sd(x.date)}` });
    }
  }
  return { file: new File([doc.toBlob()], `resumo-${from}-a-${to}.pdf`, { type: 'application/pdf' }), pages: doc.pages.length, data };
}

const st = { mode: 7, from: '', to: '', notes: false, daily: false, reports: false };

export function render(root) {
  let alive = true, seq = 0, ready = null, job = 0, entry = null;
  const box = h('div', { class: 'stack' }), action = h('div', { class: 'stack-s' }), preview = h('div', { class: 'stack' });
  // Os atalhos não recuam para antes da entrada, se estiver definida; o intervalo livre pode recuar
  const range = () => {
    if (!st.mode) return [st.from, st.to];
    const t = today(), f = addDays(t, 1 - st.mode);
    return [entry && entry <= t && entry > f ? entry : f, t];
  };
  const valid = () => { const [a, b] = range(); return isDate(a) && isDate(b) && a <= b && diffDays(a, b) < 370; };

  const controls = () => {
    const inp = (k, label) => field(label, h('input', { type: 'date', value: st[k], max: today(), onInput: (e) => { st[k] = e.target.value; refresh(); } }));
    const check = (k, label) => h('label', { class: 'row x-check' }, h('input', { type: 'checkbox', checked: st[k], onChange: (e) => { st[k] = e.target.checked; refresh(); } }), h('span', { class: 'grow' }, label));
    const set = (m) => () => { if (!m && !st.from) { [st.from, st.to] = range(); } st.mode = m; controls(); refresh(); };
    box.replaceChildren(
      h('div', { class: 'seg' }, chip('7 dias', st.mode === 7, set(7)), chip('30 dias', st.mode === 30, set(30)), chip('Intervalo', !st.mode, set(0))),
      !st.mode ? h('div', { class: 'two' }, inp('from', 'De'), inp('to', 'Até')) : '',
      h('details', { class: 'card x-details' }, h('summary', null, 'O que juntar ao PDF'), check('notes', 'As minhas notas de cada dia'), check('reports', 'Fotografias dos relatórios'), check('daily', 'Fotografias diárias')));
  };
  const actions = () => {
    if (!valid()) { action.replaceChildren(h('p', { class: 'note' }, 'Escolhe uma data de início anterior à data de fim, até um ano.')); return; }
    if (ready) {
      action.replaceChildren(h('p', { class: 'small muted' }, `PDF pronto: ${plural(ready.pages, 'página', 'páginas')}, ${fmtSize(ready.file.size)}.`),
        btn([icon('share'), 'Partilhar PDF'], () => shareFile(ready.file, 'Resumo do diário'), 'primary btn-block'));
    } else action.replaceChildren(btn('Preparar PDF', async () => {
      const my = job, b = action.querySelector('button');
      b.disabled = true; b.textContent = 'A preparar';
      const [f, t] = range();
      try {
        const r = await buildPdf(f, t, st);
        if (!alive || my !== job) return;
        ready = r;
      } catch (e) { console.error(e); toast('Não foi possível criar o PDF. Tenta outra vez.', 'danger'); }
      if (alive) actions();
    }, 'primary btn-block'));
  };
  const refresh = async () => {
    const my = ++seq; job++; ready = null;
    entry = (await settings()).admissionDate;
    if (!alive || my !== seq) return;
    actions();
    if (!valid()) { preview.replaceChildren(); return; }
    const [f, t] = range();
    const d = await collect(f, t, st);
    if (!alive || my !== seq) return;
    preview.replaceChildren(h('section', { class: 'card' }, h('h2', null, 'Resumo do diário'), d.intro.map((l) => h('p', { class: 'muted' }, l))),
      ...d.sections.map((sec) => h('section', { class: 'card x-sec' }, h('h2', null, sec.title), sec.blocks.map((b) => (b.p != null ? h('p', null, b.p) : b.sub ? h('h3', null, b.sub)
        : h('div', { class: `x-scroll ${b.cols.length > 5 ? 'x-wide' : ''}` }, h('table', { class: 'x-table' }, h('thead', null, h('tr', null, b.cols.map((c) => h('th', { scope: 'col', class: c.align === 'right' && 'x-num' }, c.label)))),
          h('tbody', null, b.rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: b.cols[i].align === 'right' && 'x-num' }, c))))))))))));
  };
  root.append(h('div', { class: 'stack' }, box, action, preview));
  controls(); refresh();
  const off = onChange(['days', 'measures', 'doses', 'meds', 'labs', 'events', 'questions', 'settings'], refresh);
  return () => { alive = false; off(); };
}
