// Envio automático de backups cifrados para o script do próprio utilizador no Google Drive.
// Só existe depois de configurado. Os outros pedidos para fora da app estão em push.js, visitas.js e ia.js.
// Regra: nada é marcado como guardado sem o SHA-256 devolvido coincidir com o do ficheiro enviado.
import { getKey, putKey, delKey, all, markBackedUp } from './db.js';
import { planBackup, buildPart, currentFingerprint, pendingBlobs, storedKey, setLastBackup } from './backup.js';
import { getSettings } from './settings.js';

export const PART = 7 * 1024 * 1024;           // antes de base64; os registos em JSON somam-se a isto
const SETTLE = 5e3, TIMEOUT = 150e3, OLD = 2 * 864e5;
const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;
export const validUrl = u => URL_RE.test(u);

export const getAuto = async () => (await getKey('auto')) || { id: 'auto' };
const patchAuto = async p => { const n = { ...(await getAuto()), ...p, id: 'auto' }; await putKey(n); return n; };
const emit = () => window.dispatchEvent(new CustomEvent('auto:state'));

const MSG = {
  rede: 'Sem ligação ao Google. Volta a tentar sozinho.',
  resposta: 'O endereço respondeu, mas não como esperado. Confirma no script "Quem pode aceder: Qualquer pessoa" e que o endereço termina em /exec.',
  segredo: 'O segredo não está certo. Volta a colá-lo.',
  verificacao: 'O ficheiro chegou, mas o Drive ainda não o confirmou. Volta a tentar sozinho.',
  hash: 'O ficheiro que ficou no Drive não é igual ao enviado. Vai ser enviado de novo.',
  ocupado: 'O script está ocupado. Volta a tentar sozinho.',
  transferencia: 'O ficheiro chegou danificado. Vai ser enviado de novo.',
  interno: 'O script deu erro. Confirma que correste a função setup.'
};
export class SendError extends Error { constructor(code) { super(MSG[code] || `O script recusou o ficheiro (${code}).`); this.code = code; } }

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async buf => hex(await crypto.subtle.digest('SHA-256', buf));
const toB64 = buf => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => rej(r.error);
  r.readAsDataURL(new Blob([buf]));
});
const newName = (t, kind) => {
  const d = new Date(t), p = n => String(n).padStart(2, '0');
  return `diario-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${kind}-${hex(crypto.getRandomValues(new Uint8Array(4)))}.diario`;
};

async function send({ url, secret }, item) {
  if (!validUrl(url)) throw new SendError('resposta');
  const ctl = new AbortController(); flight = { ctl, at: Date.now() };
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  let text;
  try {
    // text/plain: evita o pedido prévio de CORS, a que o Apps Script não responde.
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal,
      body: JSON.stringify({ secret, name: item.name, sha256: item.sha, data: await toB64(item.buf) })
    });
    if (!r.ok) throw new SendError(r.status >= 500 || r.status === 429 ? 'ocupado' : 'resposta');
    text = await r.text();
  } catch (e) { if (e instanceof SendError) throw e; throw new SendError('rede'); }
  finally { clearTimeout(t); flight = null; }
  let a;
  try { a = JSON.parse(text); } catch { throw new SendError('resposta'); }
  if (!a || a.ok !== true) throw new SendError((a && a.error) || 'resposta');
  if (a.name !== item.name || a.size !== item.buf.byteLength || a.sha256 !== item.sha) throw new SendError('hash');
}

/** Envia um pequeno ficheiro cifrado, sem dados. Se correr bem, grava a configuração e liga o automático. */
export async function testAndEnable(url, secret) {
  if (!await storedKey()) throw new Error('Escolhe primeiro a frase do backup.');
  const now = Date.now();
  const f = await buildPart({ set: 'teste', createdAt: now, data: {}, deleted: {}, parts: [{ ids: [] }], full: false }, 0, newName(now, 'teste'));
  const buf = await f.arrayBuffer();
  await send({ url, secret }, { name: f.name, buf, sha: await sha256(buf) });
  const cur = await getAuto();
  if (cur.url !== url) { // destino novo: tem de ficar completo por si só
    for (const s of ['photos', 'audio']) await markBackedUp(s, (await all(s)).map(r => r.id), false);
    await delKey('outbox');
  }
  await putKey({ id: 'auto', url, secret, enabled: true, enabledAt: now, lastOkAt: null, lastFp: cur.url === url ? cur.lastFp || null : null, error: null, errorCode: null });
  emit();
}
export async function disable() { await putKey({ id: 'auto' }); await delKey('outbox'); emit(); }

let running = false, again = false, timer = null, fails = 0, lastRun = 0, flight = null;
export const isRunning = () => running;
const later = ms => { clearTimeout(timer); timer = setTimeout(() => { timer = null; trigger(); }, ms); };
export const EVERY = [5, 15, 30, 60];

async function nextItem() {
  const q = await getKey('outbox');
  if (q) return q; // repetir exatamente os mesmos bytes, com o mesmo nome: o script não duplica
  const plan = await planBackup({ partBytes: PART });
  const only = { ...plan, parts: [plan.parts[0]], full: plan.full && plan.parts.length === 1 };
  const f = await buildPart(only, 0, newName(plan.createdAt, 'auto')), buf = await f.arrayBuffer();
  const item = { id: 'outbox', name: f.name, buf, sha: await sha256(buf), marks: only.parts[0].ids, createdAt: plan.createdAt, last: plan.parts.length === 1, fp: plan.fp };
  try { await putKey(item); } catch (e) { console.warn('fila só em memória', e); }
  return item;
}

/** Envia o que houver por enviar. Sem alterações não cria ficheiro nenhum. Nunca há dois envios ao mesmo tempo. */
export function trigger() {
  if (running) { again = true; return Promise.resolve(); }
  running = true;
  const go = navigator.locks ? navigator.locks.request('diario-pwa-auto', { ifAvailable: true }, l => l && cycle()) : cycle();
  return Promise.resolve(go).catch(e => console.warn(e)).finally(() => {
    running = false; emit();
    if (again) { again = false; later(1000); }
  });
}

async function cycle() {
  lastRun = Date.now();
  try {
    const c = await getAuto();
    if (!c.enabled || !await storedKey()) return;
    if (navigator.onLine === false) return;
    for (let guard = 0; guard < 500; guard++) {
      if (!await getKey('outbox') && !await pendingBlobs({ readable: true }) && await currentFingerprint() === (await getAuto()).lastFp) {
        if (c.error) await patchAuto({ error: null, errorCode: null });
        break;
      }
      emit();
      const item = await nextItem();
      try { await send(c, item); }
      catch (e) {
        // Nomes ou bytes que o script não aceita, ou cópia diferente: refazer o ficheiro na próxima vez.
        if (['hash', 'conflito', 'formato', 'nome', 'tamanho', 'transferencia'].includes(e.code)) await delKey('outbox');
        throw e;
      }
      if (!(await getAuto()).enabled) return; // desligado a meio
      for (const s of ['photos', 'audio']) {
        const m = item.marks.filter(x => x[0] === s).map(x => [x[1], x[2]]);
        if (m.length) await markBackedUp(s, m); // só os que não mudaram entretanto
      }
      if (item.last) await setLastBackup(item.createdAt);
      await patchAuto({ lastOkAt: Date.now(), error: null, errorCode: null, ...(item.last ? { lastFp: item.fp } : {}) });
      await delKey('outbox');
      fails = 0;
      if (item.last) { if (await currentFingerprint() !== item.fp) again = true; break; } // mudou durante o envio: segue no próximo
    }
  } catch (e) {
    console.warn('backup automático', e);
    try { await patchAuto({ error: e.message || String(e), errorCode: e.code || 'app' }); } catch { /* fica para a próxima */ }
    later(Math.min(15 * 60e3, 30e3 * 2 ** fails++));
  }
}

/** {on, pending, error, late, at}. late: há mais de 2 dias com alterações por enviar. */
export async function autoStatus() {
  const c = await getAuto();
  if (!c.enabled) return { on: false };
  const pending = !!await getKey('outbox') || await pendingBlobs() > 0 || await currentFingerprint() !== c.lastFp;
  const { lastBackupAt } = await getSettings();
  return { on: true, pending, error: c.error, code: c.errorCode, late: pending && Date.now() - Math.max(lastBackupAt || 0, c.enabledAt || 0) > OLD, at: c.lastOkAt };
}

/**
 * Disparos: abrir a app, voltar a primeiro plano, recuperar a rede, segundos depois de uma foto, e a cada X minutos
 * com a app aberta. O iOS não deixa correr nada disto em segundo plano.
 */
export function initAuto() {
  let settle = null;
  window.addEventListener('db:change', e => {
    if (e.detail.store !== 'photos' || !e.detail.id) return;
    clearTimeout(settle); settle = setTimeout(trigger, SETTLE);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    // Envio que ficou pendurado enquanto o iOS suspendeu a app: cortar e repetir os mesmos bytes (o script não duplica).
    if (flight && Date.now() - flight.at > 20e3) flight.ctl.abort();
    trigger();
  });
  window.addEventListener('online', () => trigger());
  setInterval(async () => {
    const { autoMinutes } = await getSettings();
    if (Date.now() - lastRun >= (EVERY.includes(autoMinutes) ? autoMinutes : 15) * 60e3) trigger();
  }, 15e3);
  trigger();
}
