// Registo dos últimos erros, só neste telemóvel. Em localStorage de propósito: tem de funcionar quando a base de dados falha.
// Nunca entra nos backups nem é enviado. Segredos e endereços do script são cortados antes de gravar.
const KEY = 'diario-pwa.erros', MAX = 60, SAME = 10 * 60e3;
const clean = s => String(s).replace(/script\.google\.com\/macros\/s\/[\w-]+/g, 'script.google.com/…').replace(/push\.apple\.com\/\S+/g, 'push.apple.com/…').replace(/[\w-]{32,}/g, '…').slice(0, 500);
export const readLog = () => { try { const l = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(l) ? l : []; } catch { return []; } };
export const clearLog = () => { try { localStorage.removeItem(KEY); } catch { /* sem registo */ } };

const text = x => x && typeof x === 'object' && 'message' in x ? `${x.name && x.name !== 'Error' ? x.name + ': ' : ''}${x.message}` : typeof x === 'string' ? x : '';
export function logError(...parts) {
  try {
    const msg = clean(parts.map(text).filter(Boolean).join(': '));
    if (!msg) return;
    const l = readLog(), now = Date.now(), at = (location.hash.slice(1) || 'hoje').split('/')[0];
    const same = l.find(e => e.msg === msg && e.at === at && now - e.t < SAME);
    if (same) { same.n = (same.n || 1) + 1; same.t = now; l.sort((a, b) => b.t - a.t); }
    else if (l[0] && now - l[0].t < 2000 && msg.includes(l[0].msg.replace(/^[^:]{1,40}: /, ''))) l[0] = { ...l[0], msg }; // o aviso no ecrã repete o erro técnico: fica o mais completo
    else l.unshift({ t: now, at, msg });
    localStorage.setItem(KEY, JSON.stringify(l.slice(0, MAX)));
  } catch { /* o registo nunca pode causar outro erro */ }
}

/** Apanha também os erros que a app trata sozinha e só escreve na consola. */
export function install() {
  for (const k of ['error', 'warn']) {
    const f = console[k].bind(console);
    console[k] = (...a) => { f(...a); if (a.some(x => x instanceof Error || x instanceof DOMException)) logError(...a); };
  }
  window.addEventListener('error', e => { if (e.message) logError(e.error || e.message); });
}

export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const a = document.createElement('textarea');
    a.value = t; a.readOnly = true; a.style.cssText = 'position:fixed;top:0;opacity:0';
    (document.querySelector('dialog[open]') || document.body).append(a); a.select(); a.setSelectionRange(0, t.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* sem acesso */ }
    a.remove(); return ok;
  }
}
