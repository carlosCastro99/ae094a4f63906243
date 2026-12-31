// Altas, receitas para casa, e consultas ou exames fora do internamento. O formato está em core/days.js.
import { all, get, put, update, del, uuid } from '../core/db.js';
import { confirmSheet, nowTime, releaseUrls, isDate } from '../core/util.js';
import { icons } from '../core/icons.js';
import { eventName, eventInfo, backText, isPlan, byWhen, returnOf, currentLeave, inForce, stamp, isPending, planName } from '../core/days.js';
import { h, sheet, toast, fmtDate, addDays, today, btn, field, chip, autosaver, onChange } from './common.js';
import { thumbs, viewPhoto } from './exams.js';
import { scanSheet } from './scan.js';
import { askButtons } from './marcar.js';
import { editMed } from './meds.js';

const when = (d, t) => fmtDate(d) + (t ? ` às ${t}` : '');
const allEvents = () => all('events');
const rxOf = (alta, events) => events.filter((e) => e.type === 'receita' && e.altaId === alta.id).sort(byWhen);

/**
 * Painel comum: grava enquanto se escreve, com as páginas digitalizadas. o: { heading, fields(cur, touch, redraw), check(cur), scan ou groups, extra(cur, leaveTo), wipe, plan, actions(cur, touch) em vez dos botões habituais, sem mudar o estado da marcação }
 * Um registo novo só se grava depois de alguma alteração, ou ao concluir.
 */
export function editor(e, cur, done, o) {
  const urls = [];
  let removed = false, dirty = !!e, next = null, s = null;
  const auto = autosaver(async () => { if (!removed && dirty && isDate(cur.date)) { const r = { ...cur, title: (cur.title || '').trim(), note: (cur.note || '').trim() }; await put('events', o.actions ? r : stamp(r, e, o.plan)); } });
  const touch = () => { dirty = true; auto.touch(); };
  const wipe = async () => {
    await auto.flush(); removed = true;
    if (o.wipe) await o.wipe(cur);
    await del('events', cur.id);
    for (const id of cur.photoIds) await del('photos', id);
  };
  // Sem groups há um só grupo de páginas. Com eles, cada um tem title, scan, move (o nome da ação que traz para lá uma página) e other (as páginas de otherIds).
  const pages = h('div', { class: 'stack' }), groups = o.groups || [{ scan: o.scan }];
  let into = groups[0];
  const inGroup = (g) => cur.photoIds.filter((id) => !o.groups || !!cur.otherIds?.includes(id) === !!g.other);
  const setOther = (id, on) => { const l = (cur.otherIds || []).filter((x) => x !== id); if (o.groups) cur.otherIds = on ? [...l, id] : l; };
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onChange: async () => {
    const list = [...file.files], g = into; file.value = '';
    for (const [i, f] of list.entries()) {
      try {
        const page = await scanSheet(f, list.length > 1 ? `Página ${i + 1} de ${list.length}` : 'Digitalizar');
        if (!page) continue;
        const p = await put('photos', { id: uuid(), date: cur.date, time: nowTime(), kind: cur.type === 'exame' ? 'relatorio' : 'documento', ...page, backedUp: false, eyes: null });
        cur.photoIds.push(p.id); setOther(p.id, g.other); touch(); await auto.flush();
      } catch (err) { console.error(err); toast(`A página não foi guardada: ${err.message}`, 'danger'); }
      drawPages();
    }
  } });
  const drawPages = () => pages.replaceChildren(file, ...groups.map((g) => { const ids = inGroup(g); return h('div', { class: 'stack-s' }, g.title && h('div', { class: 'label' }, g.title), ids.length > 0 && thumbs(ids, urls, (id) => viewPhoto(id, async () => {
    if (!await confirmSheet({ title: 'Apagar esta página?', text: 'O resto do registo fica guardado.', ok: 'Apagar', danger: true })) return false;
    cur.photoIds = cur.photoIds.filter((x) => x !== id); setOther(id, false); touch(); await auto.flush(); await del('photos', id); drawPages();
  }, groups.filter((x) => x !== g).map((x) => ({ label: x.move, onClick: async () => { setOther(id, x.other); touch(); await auto.flush(); drawPages(); } })))),
  btn(ids.length ? 'Digitalizar mais páginas' : g.scan, () => {
    if (!isDate(cur.date)) { toast('Escolhe primeiro o dia.', 'warn'); return; }
    into = g; file.click();
  }, 'block', g.title ? { 'aria-label': `${g.title}: ${ids.length ? 'digitalizar mais páginas' : 'digitalizar'}` } : {})); }));
  drawPages();
  const leaveTo = (fn) => { next = fn; s.close(); };
  const extra = h('div', { class: 'stack-s' });
  s = sheet({
    title: o.heading, closeLabel: null,
    content: h('div', { class: 'stack' }, o.fields(cur, touch), pages, extra),
    actions: o.actions ? o.actions(cur, touch) : [
      { label: 'Concluir', kind: 'primary', onClick: () => {
        const bad = o.check?.(cur);
        if (bad) { toast(bad, 'warn'); return false; }
        touch();
      } },
      e ? { label: 'Apagar este registo', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este registo?', text: o.lose || `${eventName(cur)}, ${fmtDate(cur.date, 'medium')}: o texto e as páginas digitalizadas são apagados.`, ok: 'Apagar', danger: true })) return false;
        await wipe();
      } } : { label: 'Cancelar', onClick: async () => {
        if (dirty && !await confirmSheet({ title: 'Deitar fora este registo?', text: 'O que escreveste e digitalizaste não fica guardado.', ok: 'Deitar fora', danger: true })) return false;
        await wipe();
      } }],
    onClose: async () => {
      await auto.stop();
      if (!removed) for (const id of cur.photoIds) if ((await get('photos', id))?.date !== cur.date) await update('photos', id, (p) => p && { ...p, date: cur.date });
      releaseUrls(urls); done?.();
      if (next) next();
    },
  });
  o.extra?.(cur, extra, leaveTo);
}

const text = (cur, key, touch, attrs = {}) => h('input', { type: 'text', value: cur[key] || '', autocomplete: 'off', ...attrs, onInput: (e) => { cur[key] = e.target.value; touch(); } });
export const area = (cur, key, touch, attrs = {}) => h('textarea', { rows: 4, value: cur[key] || '', ...attrs, onInput: (e) => { cur[key] = e.target.value; touch(); } });
/** need: a data não pode ficar vazia; enquanto estiver, mantém-se a anterior. */
export const day = (cur, key, touch, need) => h('input', { type: 'date', value: cur[key] || '', onInput: (e) => { if (need && !e.target.value) return; cur[key] = e.target.value; touch(); } });
export const hour = (cur, key, touch) => h('input', { type: 'time', value: cur[key] || '', onInput: (e) => { cur[key] = e.target.value; touch(); } });
export const base = (type, preset, e) => ({ id: uuid(), date: '', time: '', type, title: '', note: '', ...preset, ...e, photoIds: [...(e?.photoIds || [])] });

const DOCS = [
  { title: 'Documento de alta', scan: 'Digitalizar o documento de alta', move: 'Passar para documento de alta' },
  { title: 'Outros documentos', scan: 'Digitalizar outros documentos', move: 'Passar para outros documentos', other: true }];
export function editAlta(e, done, { preset } = {}) {
  const cur = base('alta', { date: today(), time: nowTime(), temp: true, back: '', backTime: '', ...preset }, e);
  editor(e, cur, done, {
    heading: e ? 'Alterar alta' : 'Registar alta', groups: DOCS,
    lose: 'São apagados a alta, o regresso, os documentos digitalizados e as receitas desta alta.',
    fields: (c, touch) => {
      const kind = h('div', { class: 'seg', role: 'group', 'aria-label': 'Tipo de alta' });
      const back = h('div', { class: 'two' }, field('Volto no dia', day(c, 'back', touch)), field('Hora (opcional)', hour(c, 'backTime', touch)));
      const draw = () => {
        kind.replaceChildren(chip('Temporária', c.temp, () => { c.temp = true; draw(); touch(); }), chip('Definitiva', !c.temp, () => { c.temp = false; draw(); touch(); }));
        back.hidden = !c.temp; back.style.display = c.temp ? '' : 'none';
      };
      draw();
      return [kind, h('div', { class: 'two' }, field('Dia da alta', day(c, 'date', touch, true)), field('Hora', hour(c, 'time', touch))), back, field('Nota (opcional)', area(c, 'note', touch, { rows: 3 }))];
    },
    check: (c) => c.temp && c.back && c.back + (c.backTime || '99') < c.date + (c.time || '') ? 'O regresso está antes da alta. Confirma os dias.' : '',
    wipe: async (c) => {
      for (const x of (await allEvents()).filter((v) => v.altaId === c.id)) { for (const id of x.photoIds || []) await del('photos', id); await del('events', x.id); }
    },
  });
}

export function editReceita(e, done, { alta } = {}) {
  const cur = base('receita', { date: alta?.date || today(), to: '', altaId: alta?.id || null, medId: null }, e);
  editor(e, cur, done, {
    heading: e ? 'Alterar receita' : 'Receita para casa', scan: 'Digitalizar a receita',
    fields: (c, touch) => [
      field('O que é?', text(c, 'title', touch, { placeholder: 'Medicamento, penso, exercício' })),
      field('Como e quando fazer', area(c, 'note', touch, { placeholder: 'Copia o que está na receita' })),
      h('div', { class: 'two' }, field('A partir de', day(c, 'date', touch, true)), field('Até (opcional)', day(c, 'to', touch))),
      h('p', { class: 'hint small muted' }, 'Sem data de fim, vale até voltares ao hospital.')],
    check: (c) => !c.title.trim() && !c.photoIds.length ? 'Escreve o que é, ou digitaliza a receita.' : c.to && c.to < c.date ? 'O fim está antes do início. Confirma os dias.' : '',
    extra: async (c, box, leaveTo) => {
      const med = c.medId && await get('meds', c.medId);
      box.replaceChildren(med ? h('p', { class: 'note' }, 'Está na lista da medicação. As tomas registam-se em Mais, Medicação.')
        : btn('É um medicamento: pôr na medicação', () => {
          if (!c.title.trim()) { toast('Escreve primeiro o nome.', 'warn'); return; }
          leaveTo(() => editMed(null, async (rec) => { if (rec) await update('events', c.id, (r) => r && { ...r, medId: rec.id }); done?.(); }, { name: c.title.trim(), dose: c.note.trim().replace(/\s*\n\s*/g, ', ') }));
        }, 'block'));
    },
  });
}

export function editPlan(e, done, { preset } = {}) {
  const cur = base('consulta', { out: true, place: '', prep: '', ...preset }, e);
  editor(e, cur, done, {
    heading: e ? 'Alterar marcação' : 'Consulta ou exame', scan: 'Digitalizar a marcação ou o relatório', plan: true,
    fields: (c, touch) => {
      const kind = h('div', { class: 'seg', role: 'group', 'aria-label': 'Tipo' });
      const draw = () => kind.replaceChildren(...[['consulta', 'Consulta'], ['exame', 'Exame']].map(([k, l]) => chip(l, c.type === k, () => { c.type = k; draw(); touch(); })));
      const result = field('Resultado ou nota', area(c, 'note', touch));
      const late = () => { result.style.display = c.note || (isDate(c.date) && c.date <= today()) ? '' : 'none'; };
      const d = day(c, 'date', touch, true); d.addEventListener('input', late);
      draw(); late();
      return [kind, h('div', { class: 'two' }, field('Dia', d), field('Hora', hour(c, 'time', touch))),
        field('Qual?', text(c, 'title', touch, { placeholder: 'Especialidade ou nome do exame' })), field('Onde (opcional)', text(c, 'place', touch)),
        field('Preparação ou o que levar (opcional)', area(c, 'prep', touch, { rows: 3 })), result];
    },
    check: (c) => isDate(c.date) ? '' : 'Escolhe o dia.',
  });
}

/** O editor próprio deste acontecimento, ou null. */
export const editorOf = (e) => (e.type === 'alta' ? editAlta : e.type === 'receita' ? editReceita : isPlan(e) ? editPlan : null);

/** Voltar ao hospital: é um internamento, que termina a alta em curso. */
function returnSheet(alta, done) {
  const c = { date: today(), time: nowTime() }, no = () => {};
  sheet({
    title: 'Voltar ao hospital',
    content: h('div', { class: 'two' }, field('Dia', day(c, 'date', no, true)), field('Hora', hour(c, 'time', no))),
    actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
      if (c.date + (c.time || '99') <= alta.date + (alta.time || '')) { toast('O regresso está antes da alta. Confirma o dia e a hora.', 'warn'); return false; }
      await put('events', { id: uuid(), date: c.date, time: c.time, type: 'internamento', title: 'Regresso ao hospital', note: '', altaId: alta.id });
      done?.();
    } }],
  });
}
const returnLabel = (alta) => (alta.temp ? 'Já voltei ao hospital' : 'Voltei a ser internado');

export const planWhen = (e) => { const t = today(), d = e.date === t ? 'Hoje' : e.date === addDays(t, 1) ? 'Amanhã' : fmtDate(e.date); return d + (e.time ? ` às ${e.time}` : ''); };
export const row = (name, sub, onTap) => h('button', { type: 'button', class: 'meal', onClick: onTap }, h('span', { class: 'grow' }, h('b', null, name), sub && h('span', { class: 'small muted sub x-cut' }, sub)));
const rxName = (r) => r.title || 'Receita digitalizada';
const rxSub = (r) => [r.note, r.to && `Até ${fmtDate(r.to)}`].filter(Boolean).join(' · ');
const leaveSub = (a, late) => (!a.temp ? `Desde ${when(a.date, a.time)}` : late ? `O regresso estava previsto para ${when(a.back, a.backTime)}` : backText(a));

/** Ecrã Hoje: o cartão, e em cima uma linha só quando há alta em curso. As marcações têm o seu cartão, em marcar.js. */
export function dayLeaveCard(date) {
  const list = h('div'), buttons = h('div', { class: 'stack-s' }), top = h('div', { class: 'status', hidden: true });
  const el = h('section', { class: 'card stack', id: 'day-leave' }, h('h2', null, 'Altas e consultas'), list, buttons, h('a', { class: 'btn-text x-all', href: '#altas' }, 'Ver tudo'));
  let seq = 0;
  const draw = async () => {
    const my = ++seq, events = await allEvents(), t = today(), now = t + nowTime(), isToday = date === t;
    if (my !== seq) return;
    const leave = isToday ? currentLeave(events) : null, late = leave?.temp && leave.back && leave.back + (leave.backTime || '99') < now;
    const plans = events.filter(isPlan).sort(byWhen), next = plans.filter((e) => isToday ? e.date >= t : e.date === date);
    const altas = events.filter((e) => e.type === 'alta' && (e === leave || e.date === date || (isToday && e.date > t))).sort(byWhen);
    list.replaceChildren(
      ...altas.map((a) => row(eventName(a), a === leave ? leaveSub(a, late) : `${when(a.date, a.time)}${a.temp ? `. ${backText(a)}` : ''}`, () => editAlta(a, draw))),
      ...events.filter((e) => inForce(e, date, events)).sort(byWhen).map((r) => row(rxName(r), rxSub(r), () => editReceita(r, draw))),
      ...next.slice(0, 5).map((e) => row(planName(e), [planWhen(e), e.place].filter(Boolean).join(' · '), () => editPlan(e, draw))));
    buttons.replaceChildren(...[
      leave && btn(returnLabel(leave), () => returnSheet(leave, draw), late ? 'primary btn-block' : 'block', { id: 'leave-back' }),
      leave && btn('Juntar receita para casa', () => editReceita(null, draw, { alta: leave }), 'block', { id: 'add-rx' }),
      !leave && btn('Registar alta', () => editAlta(null, draw, { preset: isToday ? {} : { date, time: '' } }), 'block', { id: 'add-leave' }),
      btn('Marcar consulta ou exame', () => editPlan(null, draw, { preset: isToday ? {} : { date } }), 'block', { id: 'add-plan' })].filter(Boolean));
    const link = (href, ico, title, sub, warn) => h('a', { href, class: warn ? 'warn' : '', style: { gridColumn: '1 / -1' } }, h('span', { html: icons[ico], style: { display: 'contents' } }), h('div', null, h('b', null, title), h('span', null, sub)));
    top.hidden = !leave;
    top.replaceChildren(...[leave && link('#altas', 'home', eventName(leave), leaveSub(leave, late), late)].filter(Boolean));
  };
  draw().catch((e) => console.error(e));
  return { el, top, stop: () => { seq++; } };
}

const TABS = [['altas', 'Altas e receitas'], ['consultas', 'Consultas e exames']];
export function render(root, [param] = []) {
  let tab = param === 'consultas' ? param : 'altas', alive = true, seq = 0, urls = [];
  const altaCard = (a, events, leave) => {
    const back = returnOf(a, events), rx = rxOf(a, events);
    return h('section', { class: 'card stack-s x-alta' }, h('h2', null, eventName(a)),
      h('p', { class: 'muted' }, a.date + (a.time || '') > today() + nowTime() ? 'Marcada: ' : '', when(a.date, a.time)),
      back ? h('p', { class: 'muted' }, `Voltei: ${when(back.date, back.time)}`) : a.temp && h('p', null, backText(a)),
      a.note && h('p', { class: 'x-pre' }, a.note),
      DOCS.map((g) => { const ids = (a.photoIds || []).filter((id) => !!a.otherIds?.includes(id) === !!g.other); return ids.length > 0 && h('div', { class: 'stack-s' }, h('div', { class: 'label' }, g.title), thumbs(ids, urls, (id) => viewPhoto(id))); }),
      rx.length > 0 && h('div', { class: 'x-rx' }, rx.map((r) => row(rxName(r), rxSub(r), () => editReceita(r, draw)))),
      btn('Juntar receita para casa', () => editReceita(null, draw, { alta: a }), 'block'),
      a === leave && btn(returnLabel(a), () => returnSheet(a, draw), 'block'),
      btn('Alterar a alta ou os documentos', () => editAlta(a, draw), 'block'));
  };
  const planCard = (e) => h('section', { class: 'card stack-s x-plan' }, h('h2', null, planName(e)), h('p', { class: 'muted' }, planWhen(e)),
    eventInfo(e).map((t) => h('p', { class: 'x-pre' }, t)), e.photoIds?.length > 0 && thumbs(e.photoIds, urls, (id) => viewPhoto(id)), askButtons(e, draw), btn('Alterar', () => editPlan(e, draw)));
  async function draw() {
    const my = ++seq, events = await allEvents();
    if (!alive || my !== seq) return;
    releaseUrls(urls); urls = [];
    let body;
    if (tab === 'altas') {
      const l = events.filter((e) => e.type === 'alta').sort(byWhen).reverse(), leave = currentLeave(events);
      body = [btn('Registar alta', () => editAlta(null, draw), 'primary btn-block'), !l.length && h('p', { class: 'card empty' }, 'Ainda não há altas registadas. As receitas para casa ficam dentro de cada alta.'), l.map((a) => altaCard(a, events, leave))];
    } else {
      const l = events.filter(isPlan).sort(byWhen), now = (e) => e.date >= today() || isPending(e), next = l.filter(now), past = l.filter((e) => !now(e)).reverse();
      body = [btn('Marcar consulta ou exame', () => editPlan(null, draw), 'primary btn-block'), !l.length && h('p', { class: 'card empty' }, 'Ainda não há consultas nem exames marcados.'),
        next.map(planCard), past.length > 0 && [h('h2', { class: 'x-h' }, 'Já passaram'), past.map(planCard)]];
    }
    root.replaceChildren(h('div', { class: 'stack' }, h('div', { class: 'seg' }, TABS.map(([k, l]) => chip(l, tab === k, () => { tab = k; draw(); }))), body));
  }
  draw().catch((e) => { console.error(e); toast('Não foi possível abrir as altas', 'danger'); });
  const off = onChange(['events'], draw);
  return () => { alive = false; off(); releaseUrls(urls); };
}
