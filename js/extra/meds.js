import { all, get, byDate, put, del, update, uuid } from '../core/db.js';
import { nowTime, confirmSheet } from '../core/util.js';
import { zoom } from '../core/zoom.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, dayNav, autosaver, scale, onChange, guard } from './common.js';
import { photoButton, savePhoto, dropPhoto, photoUrls, thumb, sameMed, fullName, splitName, identifySheet } from './medfoto.js';

const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');

export function render(root) {
  let date = today(), alive = true, seq = 0;
  const urls = photoUrls();
  const draw = async () => {
    const my = ++seq;
    const [meds, doses] = await Promise.all([all('meds'), byDate('doses', date)]);
    await urls.load(meds.filter((m) => m.active !== false).map((m) => m.photoId));
    if (!alive) { urls.free(); return; }
    if (my !== seq) return;
    meds.sort((a, b) => fullName(a).localeCompare(fullName(b), 'pt'));
    doses.sort(byTime);
    const active = meds.filter((m) => m.active !== false && m.name);
    const regular = active.filter((m) => !m.sos), sos = active.filter((m) => m.sos), off = meds.filter((m) => m.active === false || !m.name);
    const splits = meds.filter((m) => !m.strength && splitName(m.name));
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
      photoButton('Adicionar por foto', (img) => fromPhoto(img, draw), active.length ? 'block' : 'primary btn-block'),
      btn('Adicionar medicamento', () => editMed(null, draw)),
      active.length > 0 && h('details', { class: 'card x-details' }, h('summary', null, `Alterar a lista (${active.length})`),
        h('div', { class: 'stack-s' }, active.map((m) => btn(fullName(m), () => editMed(m, draw), 'block x-left')))),
      splits.length > 0 && btn('Separar a dosagem do nome', () => splitAll(splits), 'block', { id: 'med-split' }),
      off.length > 0 && h('details', { class: 'card x-details' }, h('summary', null, `Fora da lista (${off.length})`),
        h('div', { class: 'stack-s' }, off.map((m) => btn(fullName(m) || 'Sem nome', () => editMed(m, draw), 'block x-left')))),
      h('p', { class: 'muted small' }, 'Isto só regista o que tomaste. A app não avisa das horas nem confirma doses: segue sempre a prescrição.')));
  };

  /** Medicamentos guardados com a dosagem no nome: só se separam depois de ver a lista e confirmar. */
  async function splitAll(list) {
    const text = list.map((m) => { const s = splitName(m.name); return `${s.name}: ${s.strength}`; }).join('; ');
    if (!await confirmSheet({ title: 'Separar a dosagem do nome?', text: `Fica assim: ${text}. A dose a tomar, os horários e as tomas registadas não mudam.`, ok: 'Separar' })) return;
    for (const { id } of list) await update('meds', id, (r) => { const s = r && !r.strength && splitName(r.name); return s ? { ...r, ...s } : undefined; });
    toast('Dosagens separadas'); await draw();
  }

  const medHead = (m) => h('div', { class: 'x-medhead' }, h('div', { class: 'row' },
    h('div', { class: 'grow' }, h('h2', null, m.name), m.strength && h('p', { class: 'muted' }, `Dosagem: ${m.strength}`), (m.dose || m.note) && h('p', { class: 'muted' }, [m.dose && (m.strength ? `Dose a tomar: ${m.dose}` : m.dose), m.note].filter(Boolean).join(' · ')),
      m.qty && h('p', { class: 'muted small' }, `Tenho: ${m.qty}`)),
    urls.get(m.photoId) && thumb(urls.get(m.photoId), fullName(m))),
  m.use && h('details', { class: 'x-use' }, h('summary', null, 'Para que serve'), h('p', null, m.use), m.substance && h('p', { class: 'muted small' }, `Substância ativa: ${m.substance}`)));

  function slotRow(m, slot, d, withName) {
    if (!d) return h('div', { class: 'row x-slot' }, h('span', { class: 'grow x-time' }, slot), btn('Registar toma', () => log(m, slot), 'primary', { 'aria-label': `Registar toma de ${fullName(m)} das ${slot}` }));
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
    const d = await put('doses', { id, medId: m.id, medName: fullName(m), dose: m.dose || '', date, time, sos: !!m.sos, effect: null, note: '', ...(slot && { slot }) });
    await draw();
    if (date !== today()) editDose(d, draw); // num dia passado, a hora real tem de ser confirmada
    else toast(`Registado às ${time}`);
  }

  draw();
  const off = onChange(['meds', 'doses'], draw);
  return () => { alive = false; off(); urls.free(); };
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

/** Foto acabada de tirar: a IA sugere, ou escreve-se à mão. A mesma foto serve para todos os que nela aparecem. */
async function fromPhoto(img, done) {
  let saved = null;
  // Só se grava quando for precisa, e uma só vez; se um medicamento cancelado a levou consigo, grava-se outra vez.
  const photoId = async () => {
    if (!saved || !await get('photos', saved)) saved = await savePhoto(img);
    return saved;
  };
  const data = (f) => ({ name: f.name, strength: f.strength, substance: f.substance, use: f.use, qty: f.qty });
  const inList = (await all('meds')).filter((m) => m.active !== false);
  identifySheet({
    blob: img.blob, onClose: done,
    manual: async () => editMed(null, done, { photoId: await photoId() }),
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
  const cur = m ? { ...m, schedule: [...(m.schedule || [])] } : { id: uuid(), name: '', dose: '', schedule: [], sos: false, active: true, note: '', ...preset };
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
    timesField.hidden = cur.sos;
  };
  const timesField = h('div', { class: 'field' }, h('span', null, 'Horários'), times);
  drawKind();
  const name = inp('name', { autocapitalize: 'sentences' }), strength = inp('strength', { placeholder: 'Por exemplo, 20 mg' }), substance = inp('substance'), qty = inp('qty', { placeholder: 'Por exemplo, 5 doses' });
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
        name.value = cur.name = f.name; strength.value = cur.strength = f.strength; substance.value = cur.substance = f.substance; use.value = cur.use = f.use; qty.value = cur.qty = f.qty;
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
    content: [pic, field('Nome', name), field('Dosagem na embalagem (opcional)', strength), field('Dose a tomar, como está na prescrição', inp('dose')),
      h('div', { class: 'field' }, h('span', null, 'Quando se toma'), kind), timesField,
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
