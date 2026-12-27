// Visitas: as marcações vivem no script do Google, porque são feitas por outras pessoas. Aqui fica só a última cópia,
// para se verem sem rede. Nada disto entra nos registos nem no backup.
import { getKey, putKey } from './db.js';
import { getAuto } from './auto.js';
import { post } from './push.js';

const MSG = {
  antigo: 'O script do Google ainda não conhece as visitas. Atualiza-o com os passos abaixo.',
  desapareceu: 'Essa marcação já não existe.',
  mudou: 'Essa marcação já tinha sido desmarcada ou cancelada.',
  semlugar: 'Já não há lugares suficientes nesse horário.',
  formato: 'O script não aceitou estes dados. Confirma os horários.'
};
export const getVisits = async () => (await getKey('visitas')) || { id: 'visitas' };
export const active = m => m.estado === 'ok' || m.estado === 'pedido';
export const byTime = (a, b) => (a.dia + a.hora).localeCompare(b.dia + b.hora);
export const linkOf = async v => { const { url } = await getAuto(); return v.codigo && url ? `${url}?v=${v.codigo}` : ''; };

/** acao: '', 'config', 'semana', 'reservar', 'link', 'mudar', 'eliminar'. Devolve sempre o estado completo e guarda-o. */
export async function visits(acao = '', msg = {}) {
  const { url } = await getAuto(), fuso = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let a;
  try { a = await post({ acao: 'visitas' + (acao && '-' + acao), url, fuso, ...msg }); }
  catch (e) {
    if (acao === 'eliminar' && e.code === 'formato') return visits('mudar', { ...msg, estado: 'cancelada' }); // script de antes de haver 'eliminar'
    const code = e.code === 'formato' && !acao ? 'antigo' : e.code; // o script antigo responde 'formato' ao que não conhece
    throw MSG[code] ? Object.assign(new Error(MSG[code]), { code }) : e;
  }
  const { ok, ...data } = a, v = { id: 'visitas', on: !!data.codigo, at: Date.now(), ...data };
  await putKey(v);
  window.dispatchEvent(new CustomEvent('visitas:state'));
  return v;
}

/** Ao abrir a app ou voltar a ela, só para quem já usa as visitas. */
export async function syncVisits(force = false) {
  const v = await getVisits();
  if (!v.on || navigator.onLine === false || (!force && Date.now() - v.at < 60e3)) return;
  try { await visits(); } catch (e) { console.warn('visitas', e); } // sem rede fica a última cópia
}

