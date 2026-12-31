// Lembretes como notificações da app, também com ela fechada. O iOS só as aceita vindas de fora (Web Push), por isso
// quem as dispara é o script do utilizador no Google. O script recebe horas, fuso e endereço de envio, nunca registos nem textos:
// o texto é escolhido no telemóvel pelo sw.js. A chave privada também não sai daqui: seguem só assinaturas já feitas,
// para DAYS dias, renovadas sempre que a app é aberta.
import { getKey, putKey, delKey } from './db.js';
import { getAuto, validUrl } from './auto.js';

const DAYS = 90, SLOT = 43200, STALE = 20 * 36e5;
const SUB = 'mailto:app@example.com'; // a Apple exige um contacto com este formato; genérico para não identificar ninguém
const MSG = {
  semscript: 'Falta ligar o script do Google em Mais, Backup, Backup automático.',
  antigo: 'O script do Google ainda é o antigo. Atualiza-o com os passos abaixo e tenta outra vez.',
  resposta: 'O script do Google não respondeu como esperado. Confirma que correste a função setup, que a autorizaste e que publicaste uma nova versão.',
  gatilho: 'Falta correr a função setup no script do Google, para ele passar a verificar as horas.',
  segredo: 'O segredo do script não está certo. Volta a colá-lo em Backup.',
  rede: 'Sem ligação ao Google. Tenta outra vez quando tiveres rede.',
  recusada: 'As notificações estão bloqueadas. Liga-as em Definições do iPhone, Notificações, na app.',
  suporte: 'Este telemóvel só permite notificações na app instalada no ecrã principal, com iOS 16.4 ou mais recente.',
  expirou: 'O iPhone deixou de aceitar os avisos. Desliga e volta a ativar.',
  permissao: 'O script não tem todas as autorizações. No Google, corre a função setup e aceita todas, com todas as caixas marcadas.',
  envio: 'A Apple recusou o aviso.'
};
export class PushError extends Error { constructor(code, extra) { super((MSG[code] || `O script deu erro (${code}).`) + (extra ? ` (${extra})` : '')); this.code = code; } }

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const getPush = async () => (await getKey('push')) || { id: 'push' };
const patch = async p => { const n = { ...(await getPush()), ...p, id: 'push' }; await putKey(n); return n; };

const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = s => new TextEncoder().encode(s);

/** Assinaturas VAPID (ES256), uma por cada 12 horas. O script reconstrói exatamente o mesmo texto. */
export async function signatures(priv, aud, now = Date.now(), n = DAYS * 2) {
  const slot = Math.floor(now / 1000 / SLOT), head = b64u(text('{"typ":"JWT","alg":"ES256"}'));
  const sigs = await Promise.all(Array.from({ length: n }, async (_, i) => {
    const exp = (slot + i + 2) * SLOT - 60; // entre 12 e 24 h depois do envio: a Apple recusa mais de 24
    const body = `${head}.${b64u(text(`{"aud":"${aud}","exp":${exp},"sub":"${SUB}"}`))}`;
    return b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, text(body)));
  }));
  return { slot, sigs };
}

export async function post(msg) {
  const { url, secret } = await getAuto();
  if (!secret || !validUrl(url || '')) throw new PushError('semscript');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 60e3);
  let r, body;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal, body: JSON.stringify({ secret, ...msg }) });
    body = await r.text();
  } catch { throw new PushError('rede'); } finally { clearTimeout(t); }
  let a; try { a = JSON.parse(body); } catch { throw new PushError('resposta'); }
  if (a && a.ok === true) return a;
  throw new PushError(a && a.error === 'nome' ? 'antigo' : (a && a.error) || 'resposta', a && a.detalhe);
}

/** O que o sw.js precisa para escolher o texto, fora da base de dados. */
const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
const saveDated = async dated => (await caches.open('diario-lembretes')).put(new URL('marcacoes.json', document.baseURI).href, json(dated));
async function saveTexts(list) {
  const c = await caches.open('diario-lembretes');
  await c.put(new URL('lembretes.json', document.baseURI).href, json(list.filter(r => r.on).map(r => ({ label: r.label, time: r.time }))));
}

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  let k = await getPush(), sub = await reg.pushManager.getSubscription();
  if (!k.priv) {
    const p = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    k = await patch({ priv: p.privateKey, pub: await crypto.subtle.exportKey('raw', p.publicKey) });
    if (sub) { await sub.unsubscribe(); sub = null; } // feita com uma chave que já não existe
  }
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(k.pub) });
}

// Avisos com data (marcações): ao script só vão os instantes, sem dizer de quê. Um que acabou de passar fica mais
// meia hora, se já lá estava, porque o script pode ainda não o ter enviado.
const MAX_DATED = 60;
const current = (dated, k) => dated.filter(d => d.at > Date.now() || (d.at > Date.now() - 30 * 60e3 && (k.dates || []).includes(d.at)));
const instants = dated => [...new Set(dated.map(d => d.at))].sort((a, b) => a - b).slice(0, MAX_DATED);
const ahead = l => (l || []).filter(t => t > Date.now()).join();

async function send(list, dated) {
  const sub = await subscribe(), k = await getPush();
  const { slot, sigs } = await signatures(k.priv, new URL(sub.endpoint).origin);
  const times = [...new Set(list.filter(r => r.on).map(r => r.time))].sort();
  const now = current(dated, k), dates = instants(now);
  await saveTexts(list); await saveDated(now);
  const a = await post({ acao: 'lembretes', endpoint: sub.endpoint, chave: b64u(k.pub), fuso: Intl.DateTimeFormat().resolvedOptions().timeZone, horas: times, datas: dates, slot, sigs });
  await patch({ on: true, endpoint: sub.endpoint, times: times.join(), dates, dated: a.datas === true, syncAt: Date.now(), error: null });
}

/** Chamar diretamente de um toque: o iOS só mostra o pedido de autorização assim. */
export async function enable(list, dated = []) {
  if (!supported()) throw new PushError('suporte');
  if (await Notification.requestPermission() !== 'granted') throw new PushError('recusada');
  await send(list, dated);
}
/** Onde está cada aviso: agendamento, último envio e última receção neste telemóvel. problem: texto, ou null se estiver tudo bem. */
export async function status() {
  const a = await post({ acao: 'lembretes-estado' }).catch(e => { if (e.code === 'formato') return null; throw e; });
  if (!a) return { problem: 'O script do Google ainda não sabe dizer se envia os avisos. Atualiza-o com os passos abaixo.' };
  const r = await (await caches.open('diario-lembretes')).match(new URL('recebido.json', document.baseURI).href), got = r ? (await r.json()).t : null;
  const last = a.ultimo, wait = Date.now() - (a.verificou || 0);
  const problem = !a.gatilho || !a.verificou ? 'O Google ainda não verificou as horas. Se correste agora a função setup, espera 5 minutos. Se não, corre-a outra vez.'
    : wait > 20 * 60e3 ? 'O Google deixou de verificar as horas. Corre a função setup outra vez.'
    : !a.ligado ? MSG.expirou
    : last && !last.ok ? 'O último aviso falhou. ' + new PushError(last.erro, last.detalhe).message
    : last && (got || 0) < last.t - 60e3 && Date.now() - last.t > 60 * 60e3 ? 'O Google enviou o último aviso, mas ele não chegou a este iPhone. Vê as notificações da app e os modos de concentração.' : null;
  return { problem, checked: a.verificou, sent: last && last.ok ? last.t : null, got };
}
export async function test() { await post({ acao: 'lembretes-teste' }); }
export async function disable() {
  await post({ acao: 'lembretes-parar' }).catch(e => { if (e.code !== 'semscript') throw e; });
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) await sub.unsubscribe();
  await delKey('push');
}

/** Ao abrir a app e ao mudar horas: renova o que o script tem. -> texto do problema, ou null */
let queue = Promise.resolve(); // um de cada vez: o último a pedir é o que fica no script
export const sync = (list, dated = [], force = false) => (queue = queue.then(() => syncNow(list, dated, force)));
async function syncNow(list, dated, force) {
  const k = await getPush();
  if (!k.on) return null;
  const now = current(dated, k);
  await saveDated(now).catch(e => console.warn(e));
  try {
    if (!supported()) throw new PushError('suporte');
    if (Notification.permission !== 'granted') throw new PushError('recusada');
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!force && sub && sub.endpoint === k.endpoint && !k.error && ahead(k.dates) === ahead(instants(now)) && Date.now() - k.syncAt < STALE) return null;
    await send(list, dated);
    return null;
  } catch (e) {
    console.warn('lembretes', e);
    if (e.code === 'rede' && !force) return null; // tenta na próxima abertura; as assinaturas duram meses
    await patch({ error: e.message });
    return e.message;
  }
}
