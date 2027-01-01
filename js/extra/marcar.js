// O que está marcado para o futuro: exames, colheitas, consultas e outros. Fica no ecrã Hoje até acontecer; no dia,
// pede para confirmar, adiar ou juntar resultados. O estado de cada marcação está descrito em core/days.js.
import { all, get, update } from '../core/db.js';
import { nowTime, isDate } from '../core/util.js';
import { icons } from '../core/icons.js';
import { isPending, isDue, planName, byWhen } from '../core/days.js';
import { h, sheet, toast, today, addDays, btn, field, fmtDate, guard, onChange } from './common.js';
import { BLOOD, editExam } from './exams.js';
import { eye } from './docs.js';
import { openLab } from './labs.js';
import { editor, editorOf, area, base, day, hour } from './altas.js';

const isBlood = (e) => e.type === 'exame' && e.title === BLOOD;

/** Resultados ou documentos do que já aconteceu. e já tem done; enquanto não se escolher nada, fica à espera. */
function resultsSheet(e, done) {
  const had = JSON.stringify([e.photoIds || [], e.note || '']), set = (cur, touch, patch) => { Object.assign(cur, patch); touch(); };
  editor(e, base(e.type, {}, e), done, {
    heading: 'Resultados ou documentos', scan: 'Digitalizar resultado ou documento',
    fields: (c, touch) => [h('p', null, planName(c)), field('Resultado ou nota', area(c, 'note', touch))],
    extra: (c, box, leaveTo) => { if (isBlood(c)) box.append(btn('Escrever os valores das análises', () => leaveTo(() => openLab(done)(c.date)), 'block')); },
    actions: (c, touch) => [
      { label: 'Guardar', kind: 'primary', onClick: () => {
        if (JSON.stringify([c.photoIds, c.note.trim()]) === had) { toast('Ainda não juntaste nada. Se não há nada para juntar, escolhe essa opção.', 'warn'); return false; }
        set(c, touch, { wait: false });
      } },
      { label: 'Os resultados chegam mais tarde', onClick: () => set(c, touch, { wait: true }) },
      { label: 'Não há nada para juntar', onClick: () => set(c, touch, { wait: false }) },
      { label: 'Afinal ainda não aconteceu', onClick: () => set(c, touch, { done: false, wait: false }) }],
  });
}

async function happened(e, done) {
  if (e.type === 'inicio') { await update('events', e.id, (x) => x && { ...x, marked: true, done: true, wait: false }); toast('Registado', 'ok'); done?.(); return; } // não tem resultados
  const r = await update('events', e.id, (x) => x && { ...x, marked: true, done: true, wait: true });
  if (r) resultsSheet(r, done); else done?.();
}

function postpone(e, done) {
  const c = { date: e.date >= today() ? addDays(e.date, 1) : addDays(today(), 1), time: e.time || '' }, no = () => {};
  sheet({
    title: 'Adiar', closeLabel: 'Cancelar',
    content: h('div', { class: 'stack' }, h('p', null, planName(e)), h('div', { class: 'two' }, field('Novo dia', day(c, 'date', no, true)), field('Hora (opcional)', hour(c, 'time', no))),
      h('p', { class: 'hint small muted' }, 'Se foi cancelado, toca no nome da marcação e apaga o registo.')),
    actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
      if (!isDate(c.date) || c.date + (c.time || '99') <= today() + nowTime()) { toast('Escolhe um dia e uma hora que ainda não passaram.', 'warn'); return false; }
      const r = await update('events', e.id, (x) => x && { ...x, date: c.date, time: c.time, marked: true, done: false, wait: false, ...(c.date !== x.date ? { moved: x.date } : {}) });
      for (const id of r?.photoIds || []) if (await get('photos', id)) await update('photos', id, (p) => p && { ...p, date: c.date });
      toast('Adiado', 'ok'); done?.();
    } }],
  });
}

/** Os botões que uma marcação pede agora, ou null. */
export function askButtons(e, done) {
  if (isDue(e)) return h('div', { class: 'x-actions' }, btn('Já aconteceu', () => happened(e, done), 'primary'), btn('Adiar', () => postpone(e, done)));
  if (isPending(e)) return btn('Adiar', () => postpone(e, done));
  return e.done && e.wait ? btn('Juntar resultados', () => resultsSheet(e, done), 'primary') : null;
}

const shortWhen = (e) => {
  const t = today(), [d, , m] = fmtDate(e.date, 'medium').split(' ');
  return [e.date === t ? 'Hoje' : e.date === addDays(t, 1) ? 'Amanhã' : e.date === addDays(t, -1) ? 'Ontem' : `${d} ${m.slice(0, 3)}`, e.time].filter(Boolean).join(' ');
};
const FEW = 4;
/** Lista de tarefas no topo do Hoje: o que é para confirmar ou juntar tem um círculo para tocar; o que ainda vem, um calendário. */
export function plansCard() {
  const box = h('div'), el = h('section', { class: 'card', id: 'plans', hidden: true }, h('h2', null, 'A fazer'), box);
  let seq = 0, full = false;
  const open = (e) => { const f = editorOf(e) || (e.type === 'exame' && editExam); if (f) f(e, draw, { onResults: openLab(draw) }); else location.hash = '#tempo'; };
  const draw = async () => {
    const my = ++seq, [events, labs] = await Promise.all([all('events'), all('labs')]);
    if (my !== seq) return;
    const l = events.filter(isPending).sort(byWhen), due = l.filter(isDue), next = l.filter((e) => !isDue(e));
    // Uma colheita deixa de estar à espera quando as análises desse dia são escritas.
    const wait = events.filter((e) => e.done && e.wait && !(isBlood(e) && labs.some((x) => x.date === e.date))).sort(byWhen);
    const now = today() + nowTime(), late = (e) => isDue(e) && e.date + (e.time || '99') < now;
    // Uma linha por marcação. O resto (local, preparação completa) vê-se ao tocar no nome.
    const one = (e, tap, tick, end) => h('div', { class: 'x-todo' }, tick
      ? h('button', { type: 'button', class: 'x-tick', 'aria-label': `${tick}: ${planName(e)}`, onClick: guard(() => (e.done ? resultsSheet(e, draw) : happened(e, draw))) }, h('i'))
      : h('span', { class: 'x-soon', html: icons.today, 'aria-hidden': 'true' }),
    h('button', { type: 'button', class: 'x-line', onClick: tap }, h('span', null, h('b', null, planName(e)), e.prep && !e.done && ` · ${e.prep}`), h('span', { class: late(e) ? 'x-late' : '' }, e.done ? 'Juntar resultados' : shortWhen(e))), eye(e, planName(e)), end);
    el.hidden = !(l.length || wait.length);
    box.replaceChildren(...due.map((e) => one(e, () => open(e), 'Já aconteceu', h('button', { type: 'button', class: 'x-mini', 'aria-label': `Adiar: ${planName(e)}`, onClick: () => postpone(e, draw) }, 'Adiar'))),
      ...wait.map((e) => one(e, () => resultsSheet(e, draw), 'Juntar resultados')),
      ...(full ? next : next.slice(0, FEW)).map((e) => one(e, () => open(e))),
      ...(!full && next.length > FEW ? [h('button', { type: 'button', class: 'x-mini', onClick: () => { full = true; run(); } }, `Ver mais ${next.length - FEW}`)] : []));
  };
  const run = () => draw().catch((e) => console.error(e));
  run();
  const off = onChange(['events', 'labs'], run), tick = setInterval(run, 60e3); // a hora passa com a app aberta
  document.addEventListener('visibilitychange', run);
  return { el, stop: () => { seq++; off(); clearInterval(tick); document.removeEventListener('visibilitychange', run); } };
}
