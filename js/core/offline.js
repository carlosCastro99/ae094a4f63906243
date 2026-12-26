// Ligação ao service worker: a app tem de funcionar sem o site, que na maior parte do tempo não está publicado.
const ask = (sw, type) => new Promise((res, rej) => {
  const c = new MessageChannel(), t = setTimeout(() => rej(new Error('sem resposta')), 60000);
  c.port1.onmessage = e => { clearTimeout(t); res(e.data); };
  sw.postMessage({ type }, [c.port2]);
});
const scope = new URL('./', document.baseURI).href;
const reg = async () => {
  if (!('serviceWorker' in navigator)) return null;
  const r = await navigator.serviceWorker.getRegistration(scope);
  return r && r.scope === scope ? r : null; // a origem é partilhada: ignorar registos de outros projetos
};
const settled = w => new Promise(res => {
  const f = () => { if (['installed', 'activated', 'redundant'].includes(w.state)) { w.removeEventListener('statechange', f); res(w.state); } };
  w.addEventListener('statechange', f); f();
});
const emit = () => window.dispatchEvent(new CustomEvent('offline:state'));

export async function init() {
  if (!('serviceWorker' in navigator)) return;
  let r = await reg();
  // Já registado: não registar outra vez, para que um site em baixo nunca possa interferir.
  if (!r) { try { r = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }); } catch (e) { console.warn('sem service worker', e); emit(); return; } }
  if (!r) { emit(); return; }
  const watch = w => w && settled(w).then(emit);
  watch(r.installing); watch(r.waiting);
  r.addEventListener('updatefound', () => watch(r.installing));
}

/** {state:'none'|'installing'|'ready'|'broken', version, total, missing} */
export async function readiness() {
  try {
    const r = await reg();
    if (!r) return { state: 'none' };
    if (!r.active) return { state: r.installing || r.waiting ? 'installing' : 'none' };
    const v = await ask(r.active, 'verify');
    return { state: v.missing.length ? 'broken' : 'ready', ...v };
  } catch (e) { console.warn(e); return { state: 'none' }; }
}
export async function updateReady() { const r = await reg(); return !!(r && r.waiting && r.active); }

/** Procura manual. -> 'new' | 'same' | 'offline' | 'failed' | 'repaired' */
export async function checkUpdate() {
  let r = await reg();
  if (!r) { await init(); r = await reg(); if (!r) return 'offline'; }
  if (r.waiting && r.active) return 'new';
  try { await r.update(); } catch { return 'offline'; } // 404 ou sem rede: fica tudo como estava
  const w = r.installing || r.waiting;
  if (w) return await settled(w) === 'redundant' ? 'failed' : 'new';
  if (r.active && (await ask(r.active, 'verify')).missing.length) {
    const v = await ask(r.active, 'repair'); emit();
    return v.missing.length ? 'offline' : 'repaired';
  }
  return 'same';
}
/** Só por toque do utilizador. */
export async function applyUpdate() {
  const r = await reg();
  if (!r || !r.waiting) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  r.waiting.postMessage({ type: 'skip' });
}
