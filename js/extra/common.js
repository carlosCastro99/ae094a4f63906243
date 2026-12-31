// Peças partilhadas pelos ecrãs de js/extra.
import { get, update, all } from '../core/db.js';
import { getSettings } from '../core/settings.js';
import { h, sheet, toast, fmtDate, addDays, today, diffDays, dayNumber, treatmentDay, debounce, errorText, isDate } from '../core/util.js';

export const LAB_FIELDS = [
  { key: 'neutrofilos', label: 'Neutrófilos', unit: '×10³/µL', hint: 'Valor absoluto, não a percentagem. ×10⁹/L é o mesmo número. Se vier em /µL, divide por 1000.' },
  { key: 'leucocitos', label: 'Leucócitos', unit: '×10³/µL', hint: '×10⁹/L é o mesmo número.' },
  { key: 'hemoglobina', label: 'Hemoglobina', unit: 'g/dL', hint: 'Se vier em g/L, divide por 10.' },
  { key: 'plaquetas', label: 'Plaquetas', unit: '×10³/µL', hint: '×10⁹/L é o mesmo número.' },
  { key: 'creatinina', label: 'Creatinina', unit: 'mg/dL', hint: 'Se vier em µmol/L, divide por 88,4.' },
  { key: 'acidoUrico', label: 'Ácido úrico', unit: 'mg/dL' },
  { key: 'ldh', label: 'LDH', unit: 'U/L' },
  { key: 'potassio', label: 'Potássio', unit: 'mmol/L', hint: 'mEq/L é o mesmo número.' },
  { key: 'pcr', label: 'Proteína C reativa (PCR)', short: 'PCR', unit: 'mg/L', hint: 'Se vier em mg/dL, multiplica por 10.' },
];
export const MEASURES = {
  temp: { label: 'Temperatura', unit: '°C' },
  peso: { label: 'Peso', unit: 'kg' },
  tensao: { label: 'Tensão arterial', unit: 'mmHg' },
  pulso: { label: 'Pulso', unit: 'bpm' },
  oxigenio: { label: 'Oxigénio', unit: '%' },
  glicemia: { label: 'Glicemia', unit: 'mg/dL' },
};
// Mesmos nomes e ordem do ecrã Hoje. 3.º valor: o que significa o 10.
export const SYMPTOMS = [
  ['dor', 'Dor', '10 = a pior'], ['nauseas', 'Náuseas', '10 = as piores'], ['cansaco', 'Cansaço', '10 = o pior'],
  ['formigueiro', 'Formigueiro', '10 = o pior'],
  ['sono', 'Qualidade do sono', '10 = muito bem'], ['humor', 'Humor', '10 = muito bem'],
];

const DEFAULTS = { admissionDate: null, treatmentDate: null, feverLimit: 38 };
/** As duas datas podem faltar: ficam null e nada é inventado a partir delas. */
export const settings = async () => {
  const s = { ...DEFAULTS, ...await getSettings() };
  for (const k of ['admissionDate', 'treatmentDate']) if (!isDate(s[k])) s[k] = null;
  return s;
};
// Preferências de js/extra em registos próprios de settings, para não colidir com o registo 'main'.
export const pref = async (id) => (await get('settings', id)) || { id };
export const setPref = (id, patch) => update('settings', id, (cur) => ({ ...(cur || {}), ...patch }), { touch: true });

const svg = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const ICONS = {
  meds: svg('<rect x="2.5" y="8" width="19" height="8" rx="4" transform="rotate(-40 12 12)"/><path d="M9.4 9l5.2 6"/>'),
  labs: svg('<path d="M9 3h6M10 3v6.5L5 18a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-8.5V3M7.7 14.500h8.600"/>'),
  altas: svg('<path d="M3.500 11.500 12 4l8.500 7.500M6 9.500V20h12V9.500M10 20v-5.500h4V20"/>'),
  questions: svg('<path d="M4 5h16v11H10l-4 4v-4H4z"/><path d="M8 9h8M8 12h5"/>'),
  ementa: svg('<path d="M7 3v7a2.500 2.500 0 0 1-5 0V3M4.500 3v18M20 21V3c-3 1-4.500 4-4.500 8.500H20"/>'),
  report: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
  timelapse: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10 9l5 3-5 3z"/>'),
  left: svg('<path d="M15 5l-7 7 7 7"/>'), right: svg('<path d="M9 5l7 7-7 7"/>'), plus: svg('<path d="M12 5v14M5 12h14"/>'),
  share: svg('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/>'),
};
export const icon = (name) => { const t = document.createElement('template'); t.innerHTML = ICONS[name]; return t.content.firstChild; };

export const btn = (label, onClick, kind = '', extra = {}) =>
  h('button', { type: 'button', class: `btn ${kind ? `btn-${kind}` : ''}`, ...extra, onClick: guard(onClick) }, label);

/** Evita toques repetidos enquanto a ação corre e mostra os erros de escrita. */
export function guard(fn) {
  let busy = false;
  return async (ev) => {
    if (busy) return;
    busy = true;
    try { await fn(ev); } catch (e) { if (e?.name !== 'AbortError') { console.error(e); toast(errorText(e), 'danger'); } } finally { busy = false; }
  };
}

let fid = 0;
/** Campo com rótulo. input: elemento. */
export function field(label, input, hint) {
  const id = `x-f${++fid}`;
  input.id = id;
  const hintEl = hint ? h('span', { class: 'hint', id: `${id}h` }, hint) : null;
  if (hintEl) input.setAttribute('aria-describedby', hintEl.id);
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, hintEl);
}
export const chip = (label, on, onClick, extra = {}) =>
  h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!on), onClick, ...extra }, label);

/** Barra para andar de dia em dia; nunca passa de hoje. */
export function dayNav(date, onChange, sub) {
  const t = today();
  return h('div', { class: 'day-head' },
    h('button', { type: 'button', 'aria-label': 'Dia anterior', onClick: () => onChange(addDays(date, -1)) }, icon('left')),
    h('div', null, h('div', { class: 'x-day' }, date === t ? 'Hoje' : date === addDays(t, -1) ? 'Ontem' : fmtDate(date, 'long')),
      h('div', { class: 'date small' }, sub ?? fmtDate(date, 'medium'))),
    h('button', { type: 'button', 'aria-label': 'Dia seguinte', disabled: date >= t, onClick: () => onChange(addDays(date, 1)) }, icon('right')));
}

/**
 * Formulário que grava a cada alteração. save(rec) é chamado com atraso curto e de novo ao fechar ou ao sair da app.
 * Devolve {touch, flush, stop}.
 */
export function autosaver(save) {
  let chain = Promise.resolve();
  const run = () => { chain = chain.then(save).catch((e) => { console.error(e); toast(errorText(e), 'danger'); }); return chain; };
  const d = debounce(run, 350);
  const now = () => { d.flush(); return chain; };
  const onHide = () => { if (document.visibilityState === 'hidden') now(); };
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', now);
  return { touch: d, flush: now, stop: async () => { document.removeEventListener('visibilitychange', onHide); removeEventListener('pagehide', now); await now(); } };
}

/** 0 a 10 em botões grandes. */
export function scale(value, onPick) {
  const wrap = h('div', { class: 'pad' });
  const draw = (v) => wrap.replaceChildren(...Array.from({ length: 11 }, (_, i) =>
    h('button', { type: 'button', 'aria-pressed': String(v === i), onClick: () => { draw(i); onPick(i); } }, i)));
  draw(value);
  return wrap;
}

/** Volta a desenhar quando os dados destes stores mudam noutro sítio. */
export function onChange(stores, fn) {
  const run = debounce(fn, 60);
  const l = (e) => { if (stores.includes(e.detail.store)) run(); };
  addEventListener('db:change', l);
  return () => removeEventListener('db:change', l);
}

/** Dia de internamento, ou contagem desde a entrada quando já houve alta sem novo internamento. */
export function dayLabels(date, s, events = []) {
  const n = s.admissionDate ? dayNumber(date, s.admissionDate) : null, t = s.treatmentDate ? treatmentDay(date, s.treatmentDate) : null;
  const moves = events.filter((e) => (e.type === 'alta' || e.type === 'internamento') && e.date < date)
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const home = moves.at(-1)?.type === 'alta';
  return {
    stay: n == null ? null : home ? `Dia ${n} desde o internamento` : `Dia ${n} de internamento`,
    treat: t == null ? null : `Dia ${t} de tratamento`,
  };
}

/** Partilhar um ficheiro já preparado. Tem de ser chamado diretamente por um toque. */
export async function shareFile(file, title) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return true; } catch (e) {
      if (e.name === 'AbortError') return false;
      throw new Error('a partilha não abriu');
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
export const fmtSize = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
export { h, sheet, toast, fmtDate, addDays, today, diffDays, all };
