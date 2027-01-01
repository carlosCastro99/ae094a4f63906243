import { all, get, byRange, put, del, update, uuid } from '../core/db.js';
import { nowTime, confirmSheet, parseNum, fmtNum } from '../core/util.js';
import { icons } from '../core/icons.js';
import { eventName, inForce, byWhen } from '../core/days.js';
import { doseText, daysText, takenOn, waitFor, clock, leaveOn, withHome, WEEK } from '../core/doses.js';
import { zoom } from '../core/zoom.js';
import { h, sheet, toast, fmtDate, addDays, today, btn, field, chip, dayNav, autosaver, scale, onChange, guard } from './common.js';
import { photoButton, savePhoto, dropPhoto, photoUrls, thumb, sameMed, fullName, splitName, identifySheet } from './medfoto.js';
import { item, rxItem, editAlta } from './altas.js';

const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');

export function render(root) {
  let date = today(), alive = true, seq = 0, pick = null; // pick: lista escolhida à mão, neste dia
  const urls = photoUrls();
  const draw = async () => {
    const my = ++seq;
    const [every, recent, events] = await Promise.all([all('meds'), byRange('doses', addDays(date, -3), date), all('events')]);
    const both = withHome(every, events), leave = leaveOn(date, events), home = pick ?? !!leave;
    const meds = both.filter((m) => m.home === home), doses = recent.filter((d) => d.date === date);
    await urls.load(meds.filter((m) => m.active !== false).map((m) => m.photoId));
    if (!alive) { urls.free(); return; }
    if (my !== seq) return;
    meds.sort((a, b) => fullName(a).localeCompare(fullName(b), 'pt'));
    doses.sort(byTime);
    const active = meds.filter((m) => m.active !== false && m.name);
    const regular = active.filter((m) => !m.sos && (takenOn(m, date) || doses.some((d) => d.medId === m.id))), sos = active.filter((m) => m.sos), off = meds.filter((m) => m.active === false || !m.name);
    const resting = active.filter((m) => !m.sos && !regular.includes(m));
    const splits = meds.filter((m) => !m.strength && splitName(m.name));
    const shown = new Set();

    const regularCards = regular.map((m) => {
      const mine = doses.filter((d) => d.medId === m.id);
      const slots = m.schedule?.length && takenOn(m, date) ? m.schedule : [];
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
      const wait = date === today() && waitFor(m, recent);
      return h('section', { class: 'card x-med' }, medHead(m), mine.map((d) => slotRow(m, null, d)),
        wait && h('p', { class: 'note' }, `Última toma às ${wait.last.time}. O intervalo de ${fmtNum(m.gap)} h acaba ${clock(wait.next)}.`),
        btn('Registar toma SOS', () => log(m, null), 'primary btn-block'));
    });
    const rest = doses.filter((d) => !shown.has(d.id)); // tomas de medicamentos já fora da lista

    root.replaceChildren(h('div', { class: 'stack' },
      dayNav(date, (d) => { date = d; pick = null; draw(); }),
      (leave || both.some((m) => m.home)) && h('div', { class: 'seg', role: 'group', 'aria-label': 'Lista', id: 'med-list' },
        [[true, 'Em casa'], [false, 'No hospital']].map(([v, l]) => chip(l, home === v, () => { pick = v; draw(); }))),
      home && papers(leave, events),
      !active.length && !doses.length && h('div', { class: 'card empty' }, h('p', null, home ? 'A lista de casa está vazia. Escreve os medicamentos como estão na receita da alta.' : 'Ainda não há medicamentos na lista. Escreve-os como estão na prescrição.')),
      regularCards,
      sos.length > 0 && h('h2', { class: 'x-h' }, 'SOS'), sosCards,
      resting.length > 0 && h('section', { class: 'card', id: 'med-resting' }, h('h2', null, date === today() ? 'Hoje não se toma' : 'Não se toma neste dia'),
        resting.map((m) => h('div', { class: 'x-item' }, h('div', { class: 'grow meal' }, h('span', null, h('b', null, fullName(m)), h('span', { class: 'small muted sub' }, daysText(m)))), pencil(m)))),
      rest.length > 0 && h('section', { class: 'card x-med' }, h('h2', null, 'Outras tomas deste dia'), rest.map((d) => slotRow({ id: d.medId, name: d.medName, dose: d.dose, sos: d.sos }, null, d, true))),
      photoButton('Adicionar por foto', (img) => fromPhoto(img, draw, home), active.length ? 'block' : 'primary btn-block'),
      btn('Adicionar medicamento', () => editMed(null, draw, { home })),
      splits.length > 0 && btn('Separar a dosagem do nome', () => splitAll(splits), 'block', { id: 'med-split' }),
      off.length > 0 && h('details', { class: 'card x-details' }, h('summary', null, `Fora da lista (${off.length})`),
        h('div', { class: 'stack-s' }, off.map((m) => btn(fullName(m) || 'Sem nome', () => editMed(m, draw), 'block x-left')))),
      h('p', { class: 'muted small' }, 'Isto só regista o que tomaste. A app não avisa das horas nem confirma doses: segue sempre a prescrição.')));
  };

  const pencil = (m) => h('button', { type: 'button', class: 'x-act', 'aria-label': `Alterar: ${fullName(m)}`, html: icons.edit, onClick: () => editMed(m, draw) });
  /** O que veio com a alta, para ter a receita à mão ao escrever a lista. */
  function papers(leave, events) {
    const rx = events.filter((e) => inForce(e, date, events)).sort(byWhen), own = leave?.photoIds?.length > 0;
    return (own || rx.length > 0) && h('details', { class: 'card x-details', id: 'med-papers' }, h('summary', null, 'Receitas e documentos da alta'),
      own && item(leave, eventName(leave), 'Documentos da alta', () => editAlta(leave, draw)), rx.map((r) => rxItem(r, draw)));
  }

  /** Medicamentos guardados com a dosagem no nome: só se separam depois de ver a lista e confirmar. */
  async function splitAll(list) {
    const text = list.map((m) => { const s = splitName(m.name); return `${s.name}: ${s.strength}`; }).join('; ');
    if (!await confirmSheet({ title: 'Separar a dosagem do nome?', text: `Fica assim: ${text}. A dose a tomar, os horários e as tomas registadas não mudam.`, ok: 'Separar' })) return;
    for (const { id } of list) await update('meds', id, (r) => { const s = r && !r.strength && splitName(r.name); return s ? { ...r, ...s } : undefined; });
    toast('Dosagens separadas'); await draw();
  }

  const medHead = (m) => h('div', { class: 'x-medhead' }, h('div', { class: 'row' },
    h('div', { class: 'grow' }, h('h2', null, m.name), doseText(m) ? h('p', null, h('b', null, 'Dosagem: '), doseText(m)) : m.strength && h('p', { class: 'muted' }, `Cada unidade: ${m.strength}`),
      (m.dose || m.note) && h('p', { class: 'muted' }, [m.dose, m.note].filter(Boolean).join(' · ')),
      (daysText(m) || (m.sos && m.gap > 0)) && h('p', { class: 'muted small' }, m.sos ? `Intervalo mínimo: ${fmtNum(m.gap)} h` : `Dias: ${daysText(m)}`),
      m.qty && h('p', { class: 'muted small' }, `Tenho: ${m.qty}`)),
    urls.get(m.photoId) && thumb(urls.get(m.photoId), fullName(m)), pencil(m)),
  m.use && h('details', { class: 'x-use' }, h('summary', null, 'Para que serve'), h('p', null, m.use), m.substance && h('p', { class: 'muted small' }, `Substância ativa: ${m.substance}`)));

  function slotRow(m, slot, d, withName) {
    if (!d) return h('div', { class: 'row x-slot' }, h('span', { class: 'grow x-time' }, slot), btn('Registar toma', () => log(m, slot), 'primary', { 'aria-label': `Registar toma de ${fullName(m)} das ${slot}` }));
    const label = [withName && d.medName, slot && slot !== d.time ? `${slot} · tomado às ${d.time}` : `Tomado às ${d.time}`].filter(Boolean).join(' · ');
    return h('div', { class: 'row x-slot' },
      h('button', { type: 'button', class: 'x-dose grow', onClick: () => editDose(d, draw), 'aria-label': `${label}. Alterar` },
        h('span', { class: 'x-time' }, label),
        d.units > 0 && h('span', { class: 'muted small' }, d.dose),
        d.sos ? h('span', { class: 'muted small' }, d.effect == null ? 'Efeito por registar' : `Efeito ${d.effect} de 10`)
          : h('span', { class: 'muted small' }, d.units > 0 ? 'Tocar para alterar' : 'Tocar para mudar a hora')),
      h('button', { type: 'button', class: 'btn-text', 'aria-label': `Anular ${label}`, onClick: guard(async () => {
        if (Date.now() - (fresh.get(d.id) || 0) < 700) return; // segundo toque de um toque duplo
        await del('doses', d.id); toast('Toma anulada'); await draw();
      }) }, 'Anular'));
  }

  const fresh = new Map();
  async function log(m, slot) {
    if (m.sos && date === today()) {
      const wait = waitFor(m, await byRange('doses', addDays(date, -3), date));
      if (wait && !await confirmSheet({ title: 'Ainda não passou o intervalo', text: `A última toma foi às ${wait.last.time} e o intervalo mínimo que escreveste é de ${fmtNum(m.gap)} h: acaba ${clock(wait.next)}. Se já tomaste, regista na mesma, para ficar certo.`, ok: 'Já tomei, registar' })) return;
    }
    const now = nowTime();
    const time = date === today() ? now : slot || '12:00';
    // id fixo por horário: dois toques nunca criam duas tomas
    const id = slot ? `${m.id}_${date}_${slot}` : uuid();
    fresh.set(id, Date.now());
    const d = await put('doses', { id, medId: m.id, medName: fullName(m), dose: doseText(m) || m.dose || '', ...(m.units > 0 && { units: m.units, strength: m.strength || '' }), date, time, sos: !!m.sos, effect: null, note: '', ...(slot && { slot }) });
    await draw();
    if (date !== today()) editDose(d, draw); // num dia passado, a hora real tem de ser confirmada
    else toast(`Registado às ${time}`);
  }

  draw();
  const off = onChange(['meds', 'doses', 'events'], draw);
  return () => { alive = false; off(); urls.free(); };
}

/** Quantidade por toma, com menos e mais. Aceita metades. onPick recebe o número, ou null se estiver vazio. */
function amount(value, onPick) {
  const inp = h('input', { type: 'text', class: 'input', inputmode: 'decimal', autocomplete: 'off', value: value > 0 ? fmtNum(value) : '', placeholder: 'Quantas' });
  const read = () => { const n = parseNum(inp.value); return n > 0 ? n : null; };
  const set = (n) => { inp.value = fmtNum(n); onPick(n); };
  inp.addEventListener('input', () => onPick(read()));
  const step = (label, text, fn) => h('button', { type: 'button', class: 'btn', 'aria-label': label, onClick: () => set(fn(read() || 0)) }, text);
  return { inp, wrap: () => h('div', { class: 'x-amount' }, step('Menos', '−', (n) => (n > 1 ? n - 1 || 0.5 : 0.5)), inp, step('Mais', '+', (n) => (n < 1 ? 1 : n + 1))) };
}
/** Campo da quantidade com a dosagem total por baixo, sempre calculada. */
function amountField(label, cur, touch) {
  const total = h('p', { class: 'x-total', role: 'status' });
  const show = () => { total.textContent = doseText(cur) ? `Dosagem: ${doseText(cur)}` : 'Falta a quantidade para calcular a dosagem.'; };
  const a = amount(cur.units, (n) => { cur.units = n; show(); touch(); }), f = field(label, a.inp);
  f.append(a.wrap(), total); show();
  return { el: f, show };
}

export function editDose(d, done) {
  const time = h('input', { type: 'time', value: d.time });
  const note = h('textarea', { value: d.note || '', rows: 2 });
  const cur = { time: d.time, note: d.note || '', effect: d.effect ?? null, ...(d.units > 0 && { units: d.units, strength: d.strength || '', dose: d.dose }) };
  const auto = autosaver(async () => { await update('doses', d.id, (r) => (r ? { ...r, ...cur } : undefined)); });
  const many = d.units > 0 && amountField('Quantidade tomada', cur, () => { if (cur.units > 0) { cur.dose = doseText(cur); auto.touch(); } });
  time.addEventListener('input', () => { if (time.value) { cur.time = time.value; auto.touch(); } });
  note.addEventListener('input', () => { cur.note = note.value; auto.touch(); });
  sheet({
    title: d.medName, closeLabel: null,
    content: [
      field(`Hora da toma, ${fmtDate(d.date, 'long')}`, time),
      many && many.el,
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

/** Foto acabada de tirar: a IA sugere, ou escreve-se à mão. A mesma foto serve para todos os que nela aparecem. */
async function fromPhoto(img, done, home) {
  let saved = null;
  // Só se grava quando for precisa, e uma só vez; se um medicamento cancelado a levou consigo, grava-se outra vez.
  const photoId = async () => {
    if (!saved || !await get('photos', saved)) saved = await savePhoto(img);
    return saved;
  };
  const data = (f) => ({ name: f.name, strength: f.strength, substance: f.substance, use: f.use, qty: f.qty, home });
  const inList = withHome(await all('meds'), await all('events')).filter((m) => m.active !== false && m.home === home);
  identifySheet({
    blob: img.blob, onClose: done,
    manual: async () => editMed(null, done, { home, photoId: await photoId() }),
    buttons: (f) => {
      const box = h('div', { class: 'stack-s' }), old = sameMed(f, inList);
      const did = (t) => box.replaceChildren(h('p', { class: 'note', role: 'status' }, t));
      const add = btn(old ? 'Adicionar como outro' : 'Adicionar à lista', async () => editMed(null, async (rec) => { if (rec) did('Está na lista.'); done(); }, { ...data(f), photoId: await photoId() }), old ? 'block' : 'primary btn-block');
      box.append(...(old ? [btn(`Juntar a ${fullName(old)}`, async () => {
        const id = await photoId(); let before = null;
        // Só se preenche o que falta; o nome, a dose e os horários escritos por mim ficam como estão.
        await update('meds', old.id, (r) => { if (!r) return undefined; before = r.photoId; return { ...r, photoId: id, strength: r.strength || (splitName(r.name) ? '' : f.strength), use: r.use || f.use, substance: r.substance || f.substance, qty: f.qty || r.qty }; });
        if (before && before !== id) await dropPhoto(before, old.id);
        did(`Foto junta a ${fullName(old)}${f.qty ? `, com ${f.qty}` : ''}.`);
      }, 'primary btn-block')] : []), add);
      return box;
    },
  });
}

export function editMed(m, done, preset) {
  const cur = m ? { ...m, schedule: [...(m.schedule || [])] } : { id: uuid(), name: '', dose: '', schedule: [], sos: false, active: true, note: '', units: null, days: [], gap: null, home: false, ...preset };
  cur.days = [...(cur.days || [])];
  let removed = false;
  const auto = autosaver(async () => {
    if (removed || !cur.name.trim()) return;
    await put('meds', { ...cur, name: cur.name.trim(), strength: (cur.strength || '').trim(), dose: cur.dose.trim(), schedule: [...new Set(cur.schedule)].sort() });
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
    timesField.hidden = daysField.hidden = cur.sos; gapField.hidden = !cur.sos;
  };
  const timesField = h('div', { class: 'field' }, h('span', null, 'Horários'), times);
  const week = h('div', { class: 'x-week', role: 'group', 'aria-label': 'Dias da semana' });
  const drawWeek = () => week.replaceChildren(...WEEK.map(([d, short, long]) => chip(short, cur.days.includes(d), () => {
    cur.days = cur.days.includes(d) ? cur.days.filter((x) => x !== d) : [...cur.days, d]; drawWeek(); auto.touch();
  }, { 'aria-label': long })));
  drawWeek();
  const daysField = h('div', { class: 'field' }, h('span', null, 'Dias'), week, h('span', { class: 'hint' }, 'Sem nenhum escolhido, é todos os dias.'));
  const gapField = field('Intervalo mínimo entre tomas, em horas (opcional)', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: cur.gap > 0 ? fmtNum(cur.gap) : '', placeholder: 'Como está na receita', onInput: (e) => { const n = parseNum(e.target.value); cur.gap = n > 0 ? n : null; auto.touch(); } }));
  const where = h('div', { class: 'seg', role: 'group', 'aria-label': 'Lista' });
  const drawWhere = () => where.replaceChildren(...[[true, 'Em casa'], [false, 'No hospital']].map(([v, l]) => chip(l, !!cur.home === v, () => { cur.home = v; drawWhere(); auto.touch(); })));
  drawWhere();
  drawKind();
  const many = amountField('Quantidade por toma', cur, () => auto.touch());
  const name = inp('name', { autocapitalize: 'sentences' }), strength = inp('strength', { placeholder: 'Por exemplo, 20 mg' }), substance = inp('substance'), qty = inp('qty', { placeholder: 'Por exemplo, 5 doses' });
  strength.addEventListener('input', many.show);
  const use = h('textarea', { rows: 3, value: cur.use || '', onInput: (e) => { cur.use = e.target.value; auto.touch(); } });
  const pic = h('div', { class: 'stack-s' });
  let src = null;
  const free = () => { if (src) URL.revokeObjectURL(src); src = null; };
  const drawPic = async () => {
    const p = cur.photoId ? await get('photos', cur.photoId) : null;
    free();
    if (p?.blob) src = URL.createObjectURL(p.blob);
    const shown = src;
    pic.replaceChildren(...[
      shown && h('img', { class: 'view-img', src: shown, alt: 'Foto do medicamento', style: { maxHeight: '220px' }, onClick: () => zoom({ src: shown, title: cur.name || 'Medicamento' }) }),
      shown && btn('Identificar com IA', () => identifySheet({ blob: p.blob, buttons: (f, close) => btn('Usar estes dados', () => {
        name.value = cur.name = f.name; strength.value = cur.strength = f.strength; substance.value = cur.substance = f.substance; use.value = cur.use = f.use; qty.value = cur.qty = f.qty; many.show();
        auto.touch(); close();
      }, 'primary btn-block') }), 'block'),
      photoButton(shown ? 'Trocar a foto' : 'Juntar foto (opcional)', async (img) => {
        const old = cur.photoId;
        cur.photoId = await savePhoto(img); auto.touch(); await auto.flush();
        if (old) await dropPhoto(old, cur.id);
        await drawPic();
      }),
      shown && h('button', { type: 'button', class: 'btn-text', onClick: guard(async () => {
        if (!await confirmSheet({ title: 'Apagar esta foto?', text: 'O medicamento fica na lista.', ok: 'Apagar', danger: true })) return;
        const old = cur.photoId; cur.photoId = null; auto.touch(); await auto.flush(); await dropPhoto(old, cur.id); await drawPic();
      }) }, 'Apagar a foto')].filter(Boolean));
  };
  drawPic().catch((e) => { console.error(e); toast('A foto não abriu', 'warn'); });
  if (cur.name && !m) auto.touch(); // veio preenchido pela foto: gravar já
  sheet({
    title: m ? 'Alterar medicamento' : 'Novo medicamento', closeLabel: null,
    content: [pic, field('Nome', name), field('Dose de cada unidade, como está na embalagem', strength), many.el, field('Como tomar, como está na receita (opcional)', inp('dose')),
      h('div', { class: 'field' }, h('span', null, 'Quando se toma'), kind), timesField, daysField, gapField, h('div', { class: 'field' }, h('span', null, 'Lista'), where),
      field('Para que serve (opcional)', use), field('Substância ativa (opcional)', substance), field('Quantidade que tenho (opcional)', qty), field('Nota (opcional)', inp('note'))],
    actions: [
      { label: 'Concluir', kind: 'primary', onClick: () => {
        if (!cur.name.trim() && (m || cur.dose || cur.note || cur.use || cur.photoId || cur.schedule.length)) { toast('Falta escrever o nome', 'warn'); return false; }
        auto.touch();
      } },
      !m && { label: 'Cancelar', onClick: async () => { await auto.flush(); removed = true; await del('meds', cur.id); await dropPhoto(cur.photoId, cur.id); } },
      m && { label: m.active === false ? 'Voltar a pôr na lista' : 'Tirar da lista', onClick: () => { cur.active = m.active === false; auto.touch(); } },
      m && { label: 'Apagar', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este medicamento?', text: 'As tomas já registadas ficam no histórico.', ok: 'Apagar', danger: true })) return false;
        await auto.flush(); removed = true; await del('meds', cur.id); await dropPhoto(cur.photoId, cur.id);
      } }].filter(Boolean),
    onClose: async () => { await auto.stop(); free(); done?.(!removed && cur.name.trim() ? cur : null); },
  });
}
