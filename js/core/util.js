// Datas locais, DOM e pequenos componentes partilhados.
import { logError, copyText } from './errlog.js';
const p2 = n => String(n).padStart(2, '0');
export const localDate = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const today = () => localDate(new Date());
export const nowTime = () => { const d = new Date(); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const isDate = s => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
// Contas em UTC sobre a data de calendário: imunes à mudança de hora.
export const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
export const addDays = (s, n) => {
  const t = new Date(utc(s) + n * 864e5);
  return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`;
};
const WD = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** fmtDate(d) -> "domingo, 5 de março"; 'short' -> "05.03.2023"; 'medium' -> "5 de março de 2023" */
export function fmtDate(s, style = 'long') {
  if (!isDate(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (style === 'short') return `${p2(d)}.${p2(m)}.${y}`;
  if (style === 'medium') return `${d} de ${MO[m - 1]} de ${y}`;
  return `${WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d} de ${MO[m - 1]}${y === new Date().getFullYear() ? '' : ` de ${y}`}`;
}
/** Dia de internamento: o próprio dia da entrada é 1. Antes da entrada, ou sem data definida: null. */
export const dayNumber = (date, admission) => { if (!isDate(admission) || !isDate(date)) return null; const n = diffDays(admission, date) + 1; return n >= 1 ? n : null; };
/** Dia de tratamento: o dia do início é 1. Antes, ou sem data definida: null. */
export const treatmentDay = (date, start) => { if (!isDate(start) || !isDate(date)) return null; const n = diffDays(start, date) + 1; return n >= 1 ? n : null; };

/** Aceita vírgula ou ponto. Vazio ou inválido -> null (nunca 0). */
export function parseNum(str) {
  const s = String(str ?? '').trim().replace(/\s/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$|^-?\.\d+$/.test(s) ? Number(s) : null;
}
export const fmtNum = (n, dec) => n == null ? '' : (dec == null ? String(n) : n.toFixed(dec)).replace('.', ',');

/** h('div', {class, style, onClick, dataset, html(só markup de confiança)}, ...filhos). Texto entra sempre como texto. */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class' || k === 'className') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) a.startsWith('--') ? el.style.setProperty(a, b) : (el.style[a] = b);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'srcObject' || k === 'muted') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, children);
  if (props && props.value != null && tag === 'select') el.value = props.value;
  return el;
}
function add(el, list) {
  for (const c of list) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) add(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

function toastHost() {
  let host = document.getElementById('toasts');
  if (!host) host = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' });
  const dialogs = document.querySelectorAll('dialog[open]');
  (dialogs[dialogs.length - 1] || document.body).append(host); // um <dialog> tapa tudo o que esteja fora dele
  return host;
}
/** toast('Guardado') ; kind: 'ok' | 'warn' | 'danger' */
export function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind }, h('span', { class: 'grow' }, msg));
  if (kind === 'danger') {
    logError(msg);
    const b = h('button', { type: 'button', class: 'btn-text', onClick: async () => { b.textContent = await copyText(msg) ? 'Copiado' : 'Não copiou'; } }, 'Copiar');
    t.append(b);
  }
  const host = toastHost();
  host.querySelectorAll('.toast:not(.danger)').forEach(x => x.remove()); // um aviso de cada vez, para não tapar botões
  host.append(t);
  setTimeout(() => t.remove(), kind === 'danger' ? 15000 : 3200);
  return t;
}

/**
 * Painel inferior. actions: [{label, kind:'primary'|'danger'|'', onClick(close)}].
 * O painel fecha depois de onClick, exceto se devolver (ou resolver) false ou lançar erro.
 * Tocar fora NÃO fecha, para não perder o que se escreveu.
 */
export function sheet({ title, content, actions = [], onClose, closeLabel = 'Fechar', className = '' }) {
  let closed = false;
  const close = result => {
    if (closed) return;
    closed = true;
    const host = document.getElementById('toasts');
    if (host && dlg.contains(host)) document.body.append(host);
    dlg.close(); dlg.remove();
    onClose && onClose(result);
  };
  const buttons = actions.map(a => {
    const b = h('button', {
      type: 'button', class: 'btn ' + (a.kind ? 'btn-' + a.kind : ''),
      onClick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        try { if (!a.onClick || await a.onClick(close) !== false) close(a.label); }
        catch (e) { console.error(e); toast(errorText(e), 'danger'); }
        finally { b.disabled = false; }
      }
    }, a.label);
    return b;
  });
  const dlg = h('dialog', { class: 'sheet ' + className, 'aria-label': title || 'Painel' },
    h('div', { class: 'sheet-in' },
      h('div', { class: 'sheet-head' }, h('h2', { tabindex: '-1' }, title || ''),
        closeLabel && h('button', { type: 'button', class: 'btn-text', onClick: () => close() }, closeLabel)),
      h('div', { class: 'sheet-body' }, content),
      buttons.length ? h('div', { class: 'sheet-actions' }, buttons) : null));
  dlg.addEventListener('cancel', e => { e.preventDefault(); if (closeLabel) close(); });
  document.body.append(dlg);
  dlg.showModal();
  dlg.querySelector('h2').focus({ preventScroll: true }); // não abrir logo o teclado
  return { el: dlg, close, buttons };
}
/** Foto em ecrã inteiro. Fecha ao tocar na foto. options: ação extra, depois de fechar. */
export function zoom({ src, title, alt = '', options, onClose }) {
  const close = () => { if (!dlg.isConnected) return; dlg.close(); dlg.remove(); onClose && onClose(); };
  const dlg = h('dialog', { class: 'zoom', 'aria-label': title },
    h('img', { src, alt, onClick: close }),
    h('div', { class: 'zoom-bar' }, h('b', { class: 'grow' }, title),
      options && h('button', { type: 'button', class: 'btn', onClick: () => { close(); options(); } }, 'Opções'),
      h('button', { type: 'button', class: 'btn', onClick: close }, 'Fechar')));
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
export function confirmSheet({ title, text, ok = 'Confirmar', cancel = 'Cancelar', danger = false }) {
  return new Promise(resolve => {
    let yes = false;
    sheet({
      title, closeLabel: null, content: h('p', null, text),
      actions: [
        { label: ok, kind: danger ? 'danger' : 'primary', onClick: () => { yes = true; } },
        { label: cancel }],
      onClose: () => resolve(yes)
    });
  });
}

export function errorText(e) {
  if (e && e.name === 'QuotaExceededError') return 'Não foi guardado: o iPhone está sem espaço para a app. Faz um backup e liberta espaço no telemóvel.';
  return 'Não foi guardado: ' + ((e && e.message) || 'erro desconhecido') + '. Tenta outra vez.';
}

/** Descodifica qualquer imagem respeitando a orientação EXIF e reduz. -> {blob,w,h} */
export async function resizeImage(file, max = 1600, q = 0.88) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { throw new Error('não foi possível abrir esta imagem'); }
    const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, max / Math.max(W, H));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); // <img> já vem com a orientação EXIF aplicada
    const blob = await canvasBlob(c, q);
    const out = { blob, w: c.width, h: c.height };
    c.width = c.height = 0; // liberta memória no iOS
    return out;
  } finally { URL.revokeObjectURL(url); }
}
export const canvasBlob = (c, q = 0.88) => new Promise((res, rej) =>
  c.toBlob(b => b && b.size ? res(b) : rej(new Error('a imagem não pôde ser gerada')), 'image/jpeg', q));

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const debounce = (fn, ms = 400) => {
  let t = null, args;
  const f = (...a) => { args = a; clearTimeout(t); t = setTimeout(() => { t = null; fn(...args); }, ms); };
  f.flush = () => { if (t) { clearTimeout(t); t = null; return fn(...args); } };
  return f;
};
export const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Liberta endereços de imagens só depois de os pedidos em curso acabarem. */
export const releaseUrls = urls => { const l = [...urls]; setTimeout(() => l.forEach(u => URL.revokeObjectURL(u)), 8000); };
