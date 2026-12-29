// Textos "Dia N" coerentes em toda a app.
import { all } from './db.js';
import { dayNumber, treatmentDay, diffDays, plural } from './util.js';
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
export const dayTitles = async (date, s) => titles(date, s, await all('events'));
