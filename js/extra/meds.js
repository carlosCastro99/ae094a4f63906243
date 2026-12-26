import { all, byDate, put, del, update, uuid } from '../core/db.js';
import { nowTime, confirmSheet } from '../core/util.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, dayNav, autosaver, scale, onChange, guard } from './common.js';

const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');

export function render(root) {
  let date = today(), alive = true, seq = 0;
  const draw = async () => {
    const my = ++seq;
    const [meds, doses] = await Promise.all([all('meds'), byDate('doses', date)]);
    if (!alive || my !== seq) return;
    meds.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    doses.sort(byTime);
    const active = meds.filter((m) => m.active !== false && m.name);
    const regular = active.filter((m) => !m.sos), sos = active.filter((m) => m.sos), off = meds.filter((m) => m.active === false || !m.name);
    const shown = new Set();

    const regularCards = regular.map((m) => {
      const mine = doses.filter((d) => d.medId === m.id);
      const slots = m.schedule?.length ? m.schedule : [];
      const rows = slots.map((slot) => {
        const d = mine.find((x) => x.slot === slot);
        if (d) shown.add(d.id);
        return slotRow(m, slot, d);
      });
      const extra = mine.filter((d) => !shown.has(d.id));
      extra.forEach((d) => shown.add(d.id));
      return h('section', { class: 'card x-med' }, medHead(m), rows, extra.map((d) => slotRow(m, null, d)),
        !slots.length && btn('Registar toma', () => log(m, null), 'primary btn-block'));
    });
    const sosCards = sos.map((m) => {
      const mine = doses.filter((d) => d.medId === m.id);
      mine.forEach((d) => shown.add(d.id));
      return h('section', { class: 'card x-med' }, medHead(m), mine.map((d) => slotRow(m, null, d)),
        btn('Registar toma SOS', () => log(m, null), 'primary btn-block'));
    });
    const rest = doses.filter((d) => !shown.has(d.id)); // tomas de medicamentos já fora da lista

    root.replaceChildren(h('div', { class: 'stack' },
      dayNav(date, (d) => { date = d; draw(); }),
      !active.length && !doses.length && h('div', { class: 'card empty' }, h('p', null, 'Ainda não há medicamentos na lista. Escreve-os como estão na prescrição.')),
      regularCards,
      sos.length > 0 && h('h2', { class: 'x-h' }, 'SOS'), sosCards,
      rest.length > 0 && h('section', { class: 'card x-med' }, h('h2', null, 'Outras tomas deste dia'), rest.map((d) => slotRow({ id: d.medId, name: d.medName, dose: d.dose, sos: d.sos }, null, d, true))),
      btn('Adicionar medicamento', () => editMed(null, draw), active.length ? '' : 'primary'),
      active.length > 0 && h('details', { class: 'card x-details' }, h('summary', null, `Alterar a lista (${active.length})`),
        h('div', { class: 'stack-s' }, active.map((m) => btn(m.name, () => editMed(m, draw), 'block x-left')))),
      off.length > 0 && h('details', { class: 'card x-details' }, h('summary', null, `Fora da lista (${off.length})`),
        h('div', { class: 'stack-s' }, off.map((m) => btn(m.name || 'Sem nome', () => editMed(m, draw), 'block x-left')))),
      h('p', { class: 'muted small' }, 'Isto só regista o que tomaste. A app não avisa das horas nem confirma doses: segue sempre a prescrição.')));
  };

  const medHead = (m) => h('div', { class: 'x-medhead' }, h('h2', null, m.name), (m.dose || m.note) && h('p', { class: 'muted' }, [m.dose, m.note].filter(Boolean).join(' · ')));

  function slotRow(m, slot, d, withName) {
    if (!d) return h('div', { class: 'row x-slot' }, h('span', { class: 'grow x-time' }, slot), btn('Registar toma', () => log(m, slot), 'primary', { 'aria-label': `Registar toma de ${m.name} das ${slot}` }));
    const label = [withName && d.medName, slot && slot !== d.time ? `${slot} · tomado às ${d.time}` : `Tomado às ${d.time}`].filter(Boolean).join(' · ');
    return h('div', { class: 'row x-slot' },
      h('button', { type: 'button', class: 'x-dose grow', onClick: () => editDose(d, draw), 'aria-label': `${label}. Alterar` },
        h('span', { class: 'x-time' }, label),
        d.sos ? h('span', { class: 'muted small' }, d.effect == null ? 'Efeito por registar' : `Efeito ${d.effect} de 10`)
          : h('span', { class: 'muted small' }, 'Tocar para mudar a hora')),
      h('button', { type: 'button', class: 'btn-text', 'aria-label': `Anular ${label}`, onClick: guard(async () => {
        if (Date.now() - (fresh.get(d.id) || 0) < 700) return; // segundo toque de um toque duplo
        await del('doses', d.id); toast('Toma anulada'); await draw();
      }) }, 'Anular'));
  }

  const fresh = new Map();
  async function log(m, slot) {
    const now = nowTime();
    const time = date === today() ? now : slot || '12:00';
    // id fixo por horário: dois toques nunca criam duas tomas
    const id = slot ? `${m.id}_${date}_${slot}` : uuid();
    fresh.set(id, Date.now());
    const d = await put('doses', { id, medId: m.id, medName: m.name, dose: m.dose || '', date, time, sos: !!m.sos, effect: null, note: '', ...(slot && { slot }) });
    await draw();
    if (date !== today()) editDose(d, draw); // num dia passado, a hora real tem de ser confirmada
    else toast(`Registado às ${time}`);
  }

  draw();
  const off = onChange(['meds', 'doses'], draw);
  return () => { alive = false; off(); };
}

export function editDose(d, done) {
  const time = h('input', { type: 'time', value: d.time });
  const note = h('textarea', { value: d.note || '', rows: 2 });
  const cur = { time: d.time, note: d.note || '', effect: d.effect ?? null };
  const auto = autosaver(async () => { await update('doses', d.id, (r) => (r ? { ...r, ...cur } : undefined)); });
  time.addEventListener('input', () => { if (time.value) { cur.time = time.value; auto.touch(); } });
  note.addEventListener('input', () => { cur.note = note.value; auto.touch(); });
  sheet({
    title: d.medName, closeLabel: null,
    content: [
      field(`Hora da toma, ${fmtDate(d.date, 'long')}`, time),
      d.sos && h('div', { class: 'field' }, h('span', null, 'Efeito'),
        h('span', { class: 'hint' }, '0 = não aliviou nada, 10 = aliviou por completo. Podes registar mais tarde.'),
        scale(cur.effect, (v) => { cur.effect = v; auto.touch(); })),
      field('Nota (opcional)', note)],
    actions: [
      { label: 'Concluir', kind: 'primary' },
      { label: 'Anular esta toma', kind: 'danger', onClick: async () => { await auto.flush(); await del('doses', d.id); } }],
    onClose: async () => { await auto.stop(); done?.(); },
  });
}

export function editMed(m, done) {
  const cur = m ? { ...m, schedule: [...(m.schedule || [])] } : { id: uuid(), name: '', dose: '', schedule: [], sos: false, active: true, note: '' };
  let removed = false;
  const auto = autosaver(async () => {
    if (removed || !cur.name.trim()) return;
    await put('meds', { ...cur, name: cur.name.trim(), dose: cur.dose.trim(), schedule: [...new Set(cur.schedule)].sort() });
  });
  const inp = (key, attrs) => h('input', { type: 'text', value: cur[key] || '', autocomplete: 'off', ...attrs, onInput: (e) => { cur[key] = e.target.value; auto.touch(); } });
  const times = h('div', { class: 'stack-s' });
  const drawTimes = () => times.replaceChildren(...cur.schedule.map((t, i) => h('div', { class: 'row' },
    h('input', { type: 'time', class: 'input grow', value: t, 'aria-label': `Horário ${i + 1}`, onInput: (e) => { if (e.target.value) { cur.schedule[i] = e.target.value; auto.touch(); } } }),
    h('button', { type: 'button', class: 'btn-text', 'aria-label': `Retirar horário ${t}`, onClick: () => { cur.schedule.splice(i, 1); drawTimes(); auto.touch(); } }, 'Retirar'))),
  btn('Adicionar horário', () => {
    const next = ['08:00', '14:00', '20:00', '22:00', '12:00', '18:00'].find((t) => !cur.schedule.includes(t));
    cur.schedule.push(next || nowTime()); drawTimes(); auto.touch();
  }));
  drawTimes();
  const kind = h('div', { class: 'seg' });
  const drawKind = () => {
    kind.replaceChildren(chip('Com horário', !cur.sos, () => { cur.sos = false; drawKind(); auto.touch(); }), chip('SOS', cur.sos, () => { cur.sos = true; drawKind(); auto.touch(); }));
    timesField.hidden = cur.sos;
  };
  const timesField = h('div', { class: 'field' }, h('span', null, 'Horários'), times);
  drawKind();
  sheet({
    title: m ? 'Alterar medicamento' : 'Novo medicamento', closeLabel: null,
    content: [field('Nome', inp('name', { autocapitalize: 'sentences' })), field('Dose, como está na prescrição', inp('dose')),
      h('div', { class: 'field' }, h('span', null, 'Quando se toma'), kind), timesField, field('Nota (opcional)', inp('note'))],
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => {
        if (!cur.name.trim() && (m || cur.dose || cur.note || cur.schedule.length)) { toast('Falta escrever o nome', 'warn'); return false; }
        auto.touch();
      } },
      !m && { label: 'Cancelar', onClick: async () => { await auto.flush(); removed = true; await del('meds', cur.id); } },
      m && { label: m.active === false ? 'Voltar a pôr na lista' : 'Tirar da lista', onClick: () => { cur.active = m.active === false; auto.touch(); } },
      m && { label: 'Apagar', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este medicamento?', text: 'As tomas já registadas ficam no histórico.', ok: 'Apagar', danger: true })) return false;
        await auto.flush(); removed = true; await del('meds', cur.id);
      } }].filter(Boolean),
    onClose: async () => { await auto.stop(); done?.(); },
  });
}
