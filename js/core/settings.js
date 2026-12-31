import { get, update } from './db.js';
import { isDate, today } from './util.js';
export const DEFAULTS = { id: 'main', admissionDate: null, treatmentDate: null, feverLimit: 38, hospitalPhone: '', autoMinutes: 15, lastBackupAt: null };
// Só se grava o que o utilizador escolheu; os valores por omissão aplicam-se na leitura. Assim, ao restaurar
// num telemóvel novo, um valor por omissão nunca vence uma escolha guardada no backup.
export const rawSettings = () => get('settings', 'main');
/** treatmentDate vem do evento "Início do tratamento"; o valor gravado em settings é o das versões anteriores e só conta até passar a evento. */
export const getSettings = async () => {
  const [raw, start] = await Promise.all([rawSettings(), get('events', START)]);
  return { ...DEFAULTS, ...(raw || {}), treatmentDate: start ? start.date : oldStart(raw) };
};
export const saveSettings = (patch, opt) => update('settings', 'main', cur => ({ ...(cur || {}), ...patch }), opt);

// ---- início do tratamento: um só event, sempre com este id, para que dois backups nunca o dupliquem.
export const START = 'inicio-tratamento';
const oldStart = raw => (raw && !raw.treatmentEvent && isDate(raw.treatmentDate) ? raw.treatmentDate : null);
/** Passa a evento a data que estava nas Definições. Pode correr sempre: faz efeito uma vez, e a data antiga fica guardada. */
export async function moveStart() {
  const date = oldStart(await rawSettings());
  if (!date) return;
  // updatedAt mínimo: num restauro, ganha sempre um evento escrito ou corrigido à mão.
  await update('events', START, cur => (cur ? undefined : { id: START, date, time: '', type: 'inicio', title: '', note: '', marked: date > today(), updatedAt: 1 }), { touch: false });
  await update('settings', 'main', cur => cur && { ...cur, treatmentEvent: true });
}
