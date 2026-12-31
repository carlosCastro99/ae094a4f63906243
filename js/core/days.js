// Textos "Dia N" coerentes em toda a app.
import { all } from './db.js';
import { dayNumber, treatmentDay, diffDays, plural, fmtDate, nowTime, today } from './util.js';
/** Depois de uma alta (e até novo internamento) deixa de se dizer "de internamento". */
export function dischargedOn(date, events) {
  const ev = events.filter(e => (e.type === 'alta' || e.type === 'internamento') && e.date <= date).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const last = ev.pop();
  return !!last && last.type === 'alta' && last.date < date;
}
export function titles(date, s, events = []) {
  const n = dayNumber(date, s.admissionDate), tr = treatmentDay(date, s.treatmentDate);
  const main = !s.admissionDate ? 'Registo do dia' : n == null ? 'Antes do internamento' : dischargedOn(date, events) ? `Dia ${n} desde o internamento` : `Dia ${n} de internamento`;
  const to = s.treatmentDate ? diffDays(date, s.treatmentDate) : null;
  const sub = tr != null ? `Dia ${tr} de tratamento` : to != null ? (to === 1 ? 'Tratamento amanhã' : `Tratamento em ${plural(to, 'dia', 'dias')}`) : '';
  return { main, sub, n, tr };
}
/** Todas as notas escritas do dia, por hora. days.note é a nota única das versões anteriores: fica onde está, sem hora, em primeiro. */
export const OLD_NOTE = 'antiga';
export const dayNotes = d => [
  ...(d?.note?.trim() ? [{ id: OLD_NOTE, time: '', text: d.note }] : []),
  ...[...(d?.notes || [])].sort((a, b) => (a.time || '').localeCompare(b.time || ''))
];
// ---- altas, receitas e consultas. São events, sem mudar a base de dados:
//  alta: temp (volta ao hospital), back e backTime (regresso previsto), photoIds. O regresso é um event 'internamento'.
//  receita: o que fazer em casa, com altaId; date e to são o período. Sem to, vale até ao regresso.
//  consulta, ou exame com out: marcados fora do internamento, com place e prep.
const TYPES = { tratamento: 'Tratamento', exame: 'Exame', transfusao: 'Transfusão', internamento: 'Internamento', alta: 'Alta', receita: 'Receita', consulta: 'Consulta', outro: 'Outro' };
export const eventType = e => e.type === 'alta' && e.temp ? 'Alta temporária' : TYPES[e.type] || 'Outro';
export const eventName = e => e.title || eventType(e);
export const isPlan = e => e.type === 'consulta' || (e.type === 'exame' && !!e.out);
const at = (d, t) => fmtDate(d) + (t ? ` às ${t}` : '');
export const backText = e => e.back ? `Regresso previsto: ${at(e.back, e.backTime)}` : 'Regresso por marcar';
/** O que cada tipo tem a mais, seguido da nota. */
export const eventInfo = e => [e.type === 'alta' && e.temp ? backText(e) : null, e.type === 'receita' && e.to ? `até ${fmtDate(e.to)}` : null, e.place, e.prep, e.note].filter(Boolean);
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
export const dayTitles = async (date, s) => titles(date, s, await all('events'));
