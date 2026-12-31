import { getSettings, rawSettings, moveStart } from './core/settings.js';
import { install, logError } from './core/errlog.js';
import { h, errorText, today, isDate, debounce } from './core/util.js';
import { icons } from './core/icons.js';
import * as offline from './core/offline.js';
import { initAuto } from './core/auto.js';
import { render as hoje } from './views/hoje.js';
import { render as foto } from './views/foto.js';
import { render as tempo } from './views/tempo.js';
import { render as backup } from './views/backup.js';
import { mais, definicoes } from './views/mais.js';
import { render as erros } from './views/erros.js';
import { render as lembretes, syncReminders } from './views/lembretes.js';
import { render as visitas } from './views/visitas.js';
import { syncVisits, getVisits } from './core/visitas.js';
import { all } from './core/db.js';
import { isDue } from './core/days.js';
import { inicio } from './views/inicio.js';

install();
const app = document.getElementById('app'), nav = document.getElementById('nav'), banner = document.getElementById('banner'), upd = document.getElementById('update');

// ---- ecrã de abertura: sai quando o primeiro ecrã estiver desenhado (ou ao fim de 8 s, por CSS)
new MutationObserver((_, o) => {
  if (!app.childElementCount) return;
  o.disconnect();
  const s = document.getElementById('splash');
  if (s) { s.classList.add('off'); setTimeout(() => s.remove(), 300); }
}).observe(app, { childList: true });

// ---- erros sempre visíveis
function showError(text) {
  logError(text);
  banner.hidden = false;
  banner.replaceChildren(h('div', { role: 'alert' }, h('span', { class: 'grow' }, text), h('button', { type: 'button', class: 'btn-text', style: { color: 'inherit' }, onClick: () => { banner.hidden = true; } }, 'Fechar')));
}
window.addEventListener('db:error', e => showError(errorText(e.detail.error)));
window.addEventListener('unhandledrejection', e => console.error(e.reason));

// ---- rotas
const TABS = [['hoje', 'Hoje', 'today'], ['foto', 'Foto', 'camera'], ['tempo', 'Tempo', 'time'], ['visitas', 'Visitas', 'people'], ['mais', 'Mais', 'more']];
nav.append(h('div', null, TABS.map(([r, l, i]) => h('a', { href: '#' + r, dataset: { r } }, h('span', { html: icons[i], style: { display: 'contents' } }), l))));

// Pedidos de visita por aprovar, pela última cópia guardada.
const drawBadge = async () => {
  const n = ((await getVisits()).marcacoes || []).filter(m => m.estado === 'pedido' && m.dia >= today()).length, a = nav.querySelector('[data-r=visitas]');
  a.querySelector('.count')?.remove();
  if (n) a.append(h('i', { class: 'count', 'aria-label': n === 1 ? '1 pedido por aprovar' : `${n} pedidos por aprovar` }, n));
};
window.addEventListener('visitas:state', drawBadge);
// Marcações que chegaram ao dia e estão por confirmar: o número vê-se em todos os ecrãs.
const drawDue = async () => {
  const n = (await all('events')).filter(isDue).length, a = nav.querySelector('[data-r=hoje]');
  a.querySelector('.count')?.remove();
  if (n) a.append(h('i', { class: 'count', 'aria-label': n === 1 ? '1 marcação por confirmar' : `${n} marcações por confirmar` }, n));
};
const due = () => drawDue().catch(e => console.warn(e));
window.addEventListener('db:change', e => { if (e.detail.store === 'events') due(); });
document.addEventListener('visibilitychange', due);

// Data de início do tratamento de uma versão anterior, ou de um backup dela: passa a evento.
const start = () => moveStart().catch(e => console.warn(e));
window.addEventListener('db:change', e => { if (e.detail.store === 'settings' && !e.detail.id) start(); });

let extra = null, cleanup = null, seq = 0, shownDay = null;
async function route() {
  const my = ++seq;
  const [name = 'hoje', ...params] = (location.hash.slice(1) || 'hoje').split('/').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
  try { cleanup && cleanup(); } catch (e) { console.error(e); }
  cleanup = null;
  document.querySelectorAll('dialog').forEach(d => { d.close(); d.remove(); });
  const s = await rawSettings();
  if (my !== seq) return;
  if (!s || !isDate(s.admissionDate)) {
    nav.hidden = true; app.className = 'no-nav';
    return inicio(app, () => { history.replaceState(null, '', '#hoje'); route(); }, s || {});
  }
  nav.hidden = false; app.className = '';
  const views = { hoje, foto, tempo, backup, definicoes, lembretes, visitas, erros, mais: mais(extra) };
  const root = h('div', { class: 'view', dataset: { view: name } });
  const tab = TABS.some(t => t[0] === name) ? name : 'mais';
  nav.querySelectorAll('a').forEach(a => a.dataset.r === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  shownDay = name === 'hoje' && !params[0] ? today() : null;
  let c = null;
  try {
    if (views[name]) c = await views[name](root, params);
    else if (extra && extra[name]) {
      const inner = h('div');
      root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, extra[name].title)), inner);
      c = await extra[name].render(inner, params);
    } else { location.replace('#hoje'); return; }
  } catch (e) {
    console.error(e);
    root.replaceChildren(h('p', { class: 'note danger' }, 'Este ecrã não abriu: ' + (e.message || e) + '. Os teus dados não foram alterados. Fecha a app e volta a abri-la.'));
  }
  if (my !== seq) { typeof c === 'function' && c(); return; } // já se mudou de ecrã
  cleanup = typeof c === 'function' ? c : null;
  app.replaceChildren(root);
  scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
// Passou da meia-noite com a app aberta: o ecrã "Hoje" muda para o novo dia, mas nunca a meio de escrita ou gravação.
const midnight = () => {
  if (document.hidden || !shownDay || shownDay === today()) return;
  if (document.querySelector('dialog[open], #rec-stop') || /TEXTAREA|INPUT/.test(document.activeElement?.tagName || '')) return;
  route();
};
document.addEventListener('visibilitychange', midnight);
setInterval(midnight, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncVisits(); });
// Marcou, adiou ou confirmou: acertar os avisos. Sem rede, fica para quando houver.
const plans = debounce(() => syncReminders({ quiet: true }).catch(e => console.warn(e)), 2500);
window.addEventListener('db:change', e => { if (e.detail.store === 'events') plans(); });
window.addEventListener('online', plans);
document.addEventListener('visibilitychange', () => { document.hidden ? plans.flush() : plans(); });
// Tocar num aviso de visita com a app já aberta.
navigator.serviceWorker?.addEventListener('message', e => { if (e.data && e.data.type === 'visitas') { syncVisits(true); location.hash = '#visitas'; } else if (e.data && e.data.type === 'marcacoes') location.hash = '#hoje'; });

// ---- teclado do iOS por cima dos painéis
if (window.visualViewport) {
  const vv = window.visualViewport, f = () => document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) + 'px');
  vv.addEventListener('resize', f); vv.addEventListener('scroll', f);
}

// ---- versão nova: só por toque; ficheiros em falta: avisar
async function drawUpdate() {
  if (await offline.updateReady()) {
    upd.hidden = false;
    upd.replaceChildren(h('span', { class: 'grow' }, 'Há uma versão nova'), h('button', { type: 'button', class: 'btn-text', onClick: () => { upd.hidden = true; } }, 'Depois'), h('button', { type: 'button', class: 'btn-text', id: 'upd-now', onClick: offline.applyUpdate }, 'Atualizar'));
  }
  const r = await offline.readiness();
  if (r.state === 'broken') showError(`Faltam ${r.missing.length} ficheiros da app neste telemóvel. Os teus dados estão intactos. Faz já um backup e vê Definições, separador App.`);
}
window.addEventListener('offline:state', drawUpdate);

(async () => {
  try { await getSettings(); }
  catch (e) {
    console.error(e);
    app.replaceChildren(h('div', { class: 'stack' }, h('h1', null, 'A base de dados não abriu'), h('p', null, 'Não apagues a app nem os dados do Safari. Fecha a app por completo e volta a abri-la. Se estiveres em navegação privada, abre-a fora dela.'), h('p', { class: 'small muted' }, String(e.message || e)),
      h('button', { type: 'button', class: 'btn btn-primary', onClick: () => location.reload() }, 'Tentar outra vez')));
    return;
  }
  await start();
  try { extra = (await import('./extra/index.js')).views; } catch (e) { console.warn('módulos extra indisponíveis', e); }
  await route();
  if ((await rawSettings())?.admissionDate) navigator.storage?.persist?.().catch(() => {});
  initAuto();
  await offline.init();
  drawUpdate();
  drawBadge().catch(e => console.warn(e));
  due();
  syncReminders().catch(e => console.warn(e));
  syncVisits();
})();
