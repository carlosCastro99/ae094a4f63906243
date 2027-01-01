// Textos "Dia N" coerentes em toda a app.
import { dayNumber, treatmentDay, diffDays, plural, fmtDate, nowTime, today, addDays, localDate } from './util.js';
/** Depois de uma alta (e até novo internamento) deixa de se dizer "de internamento". */
export function dischargedOn(date, events) {
  const ev = events.filter(e => (e.type === 'alta' || e.type === 'internamento') && e.date <= date).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const last = ev.pop();
  return !!last && last.type === 'alta' && last.date < date;
}
/** As altas temporárias: { from, time, to }. to é o dia em que acabou (regresso ou alta definitiva), ou null se ainda dura. */
function leaves(events) {
  const out = [];
  let open = null;
  for (const e of moves(events)) {
    if (e.type === 'alta' && e.temp) { if (!open) out.push(open = { from: e.date, time: e.time || '', to: null }); } else if (open) { open.to = e.date; open = null; }
  }
  return out;
}
/** Dia passado fora, em alta temporária: desde o dia da saída até à véspera do regresso. Uma alta só marcada ainda não conta. */
export const awayOn = (date, events) => date <= today() && leaves(events).some(l => l.from <= date && (!l.to || date < l.to) && l.from + l.time <= today() + nowTime());
/** Dias de internamento até este dia. Os dias inteiros em alta temporária não contam; o da saída e o do regresso contam. */
export function stayDay(date, admission, events) {
  const n = dayNumber(date, admission);
  if (n == null) return null;
  return n - leaves(events).reduce((sum, l) => {
    const a = l.from < admission ? admission : addDays(l.from, 1), b = l.to && l.to <= date ? addDays(l.to, -1) : date;
    return sum + Math.max(0, diffDays(a, b) + 1);
  }, 0);
}
/** n: dias desde a entrada; away: está fora em alta temporária; paused: em que dia parou a contagem, nos dias inteiros fora. */
export function titles(date, s, events = []) {
  const n = dayNumber(date, s.admissionDate), tr = treatmentDay(date, s.treatmentDate), stay = stayDay(date, s.admissionDate, events);
  const out = n != null && leaves(events).some(l => l.from < date && (!l.to || date < l.to));
  const main = !s.admissionDate ? 'Registo do dia' : n == null ? 'Antes do internamento' : out ? 'Alta temporária' : dischargedOn(date, events) ? `Dia ${n} desde o internamento` : `Dia ${stay} de internamento`;
  const to = s.treatmentDate ? diffDays(date, s.treatmentDate) : null;
  const sub = tr != null ? `Dia ${tr} de tratamento` : to != null ? (to === 1 ? 'Tratamento amanhã' : `Tratamento em ${plural(to, 'dia', 'dias')}`) : '';
  return { main, sub, n, tr, away: awayOn(date, events), paused: out && stay > 0 ? `Internamento parado no dia ${stay}` : '' };
}
/** Todas as notas escritas do dia, por hora. days.note é a nota única das versões anteriores: fica onde está, sem hora, em primeiro. */
export const OLD_NOTE = 'antiga';
export const dayNotes = d => [
  ...(d?.note?.trim() ? [{ id: OLD_NOTE, time: '', text: d.note }] : []),
  ...[...(d?.notes || [])].sort((a, b) => (a.time || '').localeCompare(b.time || ''))
];
// ---- altas, receitas e consultas. São events, sem mudar a base de dados:
//  alta: temp (volta ao hospital), back e backTime (regresso previsto), photoIds. Dessas páginas, as que não são do documento de alta estão também em otherIds. docs junta as páginas em documentos (ver extra/docs.js). O regresso é um event 'internamento'.
//  receita: o que fazer em casa, com altaId; date e to são o período. Sem to, vale até ao regresso.
//  consulta, ou exame com out: marcados fora do internamento, com place e prep.
const TYPES = { inicio: 'Início do tratamento', tratamento: 'Tratamento', exame: 'Exame', transfusao: 'Transfusão', internamento: 'Internamento', alta: 'Alta', receita: 'Receita', consulta: 'Consulta', outro: 'Outro' };
export const eventType = e => e.type === 'alta' && e.temp ? 'Alta temporária' : TYPES[e.type] || 'Outro';
export const eventName = e => e.title || eventType(e);
export const isPlan = e => e.type === 'consulta' || (e.type === 'exame' && !!e.out);
const at = (d, t) => fmtDate(d) + (t ? ` às ${t}` : '');
export const backText = e => e.back ? `Regresso previsto: ${at(e.back, e.backTime)}` : 'Regresso por marcar';
/** O que cada tipo tem a mais, seguido da nota. */
export const eventInfo = e => [e.type === 'alta' && e.temp ? backText(e) : null, e.type === 'receita' && e.to ? `até ${fmtDate(e.to)}` : null, e.place, e.prep, e.note, planState(e)].filter(Boolean);
export const byWhen = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));
const moves = events => events.filter(e => e.type === 'alta' || e.type === 'internamento').sort(byWhen);
/** O internamento que se seguiu a uma alta, se já houve. */
export const returnOf = (alta, events) => { const l = moves(events), n = l[l.findIndex(e => e.id === alta.id) + 1]; return n && n.type === 'internamento' ? n : null; };
/** A alta em curso agora, ou null se estiver internado. */
export const currentLeave = (events, now = today() + nowTime()) => { const last = moves(events).filter(e => e.date + (e.time || '') <= now).pop(); return last && last.type === 'alta' ? last : null; };
/** A receita vale neste dia? */
export function inForce(r, date, events) {
  if (r.type !== 'receita' || date < r.date) return false;
  if (r.to) return date <= r.to;
  const a = events.find(e => e.id === r.altaId), b = a && returnOf(a, events);
  return !b || date <= b.date;
}
// ---- inicio: o primeiro dia de tratamento, de onde se contam os dias. É um só, com o id START (core/settings.js).
// ---- marcações: o que se escreve antes de acontecer. marked: foi marcado para o futuro; done: já aconteceu;
//  wait: aconteceu e faltam os resultados; moved: o dia em que estava antes de ser adiado.
const PLANS = ['exame', 'consulta', 'transfusao', 'inicio', 'tratamento', 'outro'];
// Sem marked, é de uma versão anterior: conta como marcação se foi escrito antes do dia.
const isMarked = e => e.marked ?? ((e.type === 'exame' || e.type === 'consulta') && !!e.updatedAt && localDate(new Date(e.updatedAt)) < e.date);
/** Marcado e ainda por confirmar. */
export const isPending = e => PLANS.includes(e.type) && !e.done && (e.date > today() || isMarked(e));
/** Chegou o dia: falta dizer se aconteceu. */
export const isDue = e => isPending(e) && e.date <= today();
export const planName = e => (e.type === 'consulta' && e.title ? `Consulta: ${e.title}` : eventName(e));
function planState(e) {
  return [isDue(e) ? 'Por confirmar' : e.done && e.wait ? 'À espera dos resultados' : null, e.moved && `Adiado, estava para ${fmtDate(e.moved)}`].filter(Boolean).join('. ');
}
/** O registo a gravar, já com o estado de marcação. old: como estava ao abrir; plan: veio de "marcar", e hoje sem hora também conta. */
export function stamp(cur, old, plan) {
  if (!PLANS.includes(cur.type)) return cur;
  const t = today(), ahead = cur.date > t || (cur.date === t && (cur.time ? cur.time > nowTime() : !!plan && !old));
  if (ahead && (!old?.done || cur.date !== old.date || (cur.time || '') !== (old.time || ''))) return { ...cur, marked: true, done: false, wait: false };
  const added = old && ((cur.photoIds || []).length > (old.photoIds || []).length || (cur.note || '').trim() !== (old.note || ''));
  return { ...cur, marked: old ? isMarked(old) : false, wait: !!cur.wait && !added };
}
/** Avisos no iPhone: na véspera, antes da hora e, depois, a perguntar se aconteceu. -> [{ at, text }] por ordem */
export function notices(events) {
  const ms = (d, t) => new Date(`${d}T${t}:00`).getTime(), out = [];
  for (const e of events.filter(isPending)) {
    const { date: d, time: t } = e, name = planName(e), when = t ? ` às ${t}` : '';
    out.push({ at: ms(addDays(d, -1), '18:00'), text: `Amanhã${when}: ${name}` });
    if (!t) out.push({ at: ms(d, '09:00'), text: `Hoje: ${name}` });
    else if (t >= '09:00') out.push({ at: ms(d, t) - 36e5, text: `Hoje${when}: ${name}` }); // mais cedo do que isso, basta o da véspera
    out.push({ at: !t ? ms(d, '18:00') : t < '08:00' ? ms(d, '09:00') : t > '20:30' ? ms(addDays(d, 1), '09:00') : ms(d, t) + 36e5, text: `Já aconteceu? ${name}. Confirma, adia ou junta os resultados.` });
  }
  return out.sort((a, b) => a.at - b.at);
}
