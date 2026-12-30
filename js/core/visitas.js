// Visitas: as marcações vivem no script do Google, porque são feitas por outras pessoas. Aqui fica só a última cópia,
// para se verem sem rede. Nada disto entra nos registos nem no backup.
import { get, getKey, putKey } from './db.js';
import { getAuto } from './auto.js';
import { post } from './push.js';
import { today } from './util.js';

const MSG = {
  antigo: 'O script do Google é anterior a esta versão das visitas. Atualiza-o com os passos abaixo.',
  desapareceu: 'Essa marcação já não existe.',
  mudou: 'Essa marcação já tinha sido desmarcada ou cancelada.',
  repetido: 'Já há uma pessoa com esse nome. Junta o apelido, por exemplo.',
  sempessoa: 'O link dessa pessoa já tinha sido anulado.',
  muitos: 'Já tens 60 pessoas. Anula primeiro o link de alguém.',
  sobreposto: 'Essas horas sobrepõem-se a outro horário aberto ou com marcações nesse dia.',
  semlugar: 'Já não há lugares suficientes nesse horário.',
  formato: 'O script não aceitou estes dados. Confirma os horários.'
};
export const getVisits = async () => (await getKey('visitas')) || { id: 'visitas' };
export const active = m => m.estado === 'ok' || m.estado === 'pedido';
export const byTime = (a, b) => (a.dia + a.hora).localeCompare(b.dia + b.hora);
/** O script já conhece o QR code e as regras de entrada? */
export const hasEntry = v => !!v.config && v.config.regras !== undefined;
/** O script já conhece os horários especiais e as horas sugeridas? */
export const hasSpecial = v => Array.isArray(v.especiais);
/** O script já sabe mudar as horas de um só dia? */
export const hasHours = v => Array.isArray(v.horas);
/** O script já conhece a versão inglesa? */
export const hasEnglish = v => !!v.config && v.config.regrasEn !== undefined;
/** O script já sabe mostrar o mood do dia? */
export const hasMood = v => !!v.config && v.config.mood !== undefined;
/** O script já mostra no link a justificação de um cancelamento? */
export const hasReason = v => v.motivos === true;
export const linkOf = async guest => `${(await getAuto()).url}?v=${guest.codigo}`;

/** acao: '', 'config', 'semana', 'horas', 'especial', 'mood', 'reservar', 'pessoa', 'qr', 'mudar', 'eliminar'. Devolve sempre o estado completo e guarda-o. */
export async function visits(acao = '', msg = {}) {
  const { url } = await getAuto(), fuso = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let a;
  try { a = await post({ acao: 'visitas' + (acao && '-' + acao), url, fuso, ...msg }); }
  catch (e) {
    const code = e.code === 'formato' && !acao ? 'antigo' : e.code; // o script antigo responde 'formato' ao que não conhece
    throw MSG[code] ? Object.assign(new Error(MSG[code]), { code }) : e;
  }
  if (!a.convidados) throw Object.assign(new Error(MSG.antigo), { code: 'antigo' }); // script de antes dos links por pessoa
  const { ok, ...data } = a, v = { id: 'visitas', on: data.convidados.length + data.abertos.length + data.marcacoes.length > 0, at: Date.now(), ...data };
  await putKey(v);
  window.dispatchEvent(new CustomEvent('visitas:state'));
  return v;
}

/** A imagem do QR code de entrada, ou ''. Não fica guardada no telemóvel. */
export const entryCode = async () => (await post({ acao: 'visitas-qr-ver' })).imagem;

/** Ao abrir a app ou voltar a ela, só para quem já usa as visitas. */
export async function syncVisits(force = false) {
  const v = await getVisits();
  if (navigator.onLine === false) return;
  if (v.on && (force || Date.now() - v.at >= 60e3)) {
    try { await visits(); } catch (e) { console.warn('visitas', e); return; } // sem rede fica a última cópia
  }
  await shareMood();
}

let sharing = null;
/** Leva o mood de hoje à página das visitas, só com a opção ligada na Gestão. Sem rede, segue da próxima vez que a app abrir. */
export function shareMood() {
  return sharing || (sharing = (async () => {
    try {
      for (;;) { // se mudar enquanto vai a caminho, envia-se também o novo
        const v = await getVisits(), dia = today();
        if (!v.config || v.config.mood !== true || navigator.onLine === false) return;
        const nivel = (await get('days', dia))?.mood ?? null, there = x => x.mood && x.mood.dia === dia ? x.mood.nivel : null;
        if (there(v) === nivel || there(await visits('mood', { dia, nivel })) !== nivel) return;
      }
    } catch (e) { console.warn('mood', e); } finally { sharing = null; }
  })());
}

