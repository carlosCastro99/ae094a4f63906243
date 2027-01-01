// Fotografias dos medicamentos e identificação por IA. A foto fica no telemóvel e é lida nele; à IA só vão as palavras lidas.
import { all, get, put, del, uuid } from '../core/db.js';
import { nowTime, resizeImage, canvasBlob } from '../core/util.js';
import { zoom } from '../core/zoom.js';
import { identify } from '../core/ia.js';
import { setupKey } from '../views/ia.js';
import { copyText } from '../core/errlog.js';
import { readiness } from '../core/offline.js';
import { h, sheet, toast, today, btn, guard } from './common.js';

/** Botão que abre a câmara ou a galeria (o iPhone pergunta qual). onPhoto recebe {blob, w, h}. */
export function photoButton(label, onPhoto, kind = '') {
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    try { await onPhoto(await resizeImage(f, 2000, 0.86)); } // resolução suficiente para ler letras pequenas
    catch (e) { console.error(e); toast(`A fotografia não foi guardada: ${e.message}`, 'danger'); }
  } });
  return h('div', null, file, btn(label, () => file.click(), kind || 'block'));
}
export const savePhoto = async (img) => (await put('photos', { id: uuid(), date: today(), time: nowTime(), kind: 'medicamento', ...img, backedUp: false, eyes: null })).id;
/** Apaga a foto, exceto se outro medicamento a usar: uma foto pode mostrar várias caixas. */
export async function dropPhoto(id, medId) {
  if (id && !(await all('meds')).some((m) => m.photoId === id && m.id !== medId)) await del('photos', id);
}

/** Endereços das fotos já abertas, para não as voltar a ler a cada desenho. */
export function photoUrls() {
  const urls = new Map();
  return {
    async load(ids) {
      for (const id of ids) if (id && !urls.has(id)) { const p = await get('photos', id); if (p?.blob) urls.set(id, URL.createObjectURL(p.blob)); }
    },
    get: (id) => urls.get(id),
    free() { urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear(); },
  };
}
export const thumb = (src, name) => h('button', { type: 'button', class: 'x-thumb', 'aria-label': `Ver a foto de ${name}`, onClick: () => zoom({ src, title: name, alt: `Embalagem de ${name}` }) }, h('img', { src, alt: '' }));

const plain = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const strength = (s) => (plain(s).replace(/(\d)[.\s](?=\d{3}\b)/g, '$1').replace(/,/g, '.').match(/\d+(\.\d+)?\s*(mg|mcg|µg|g|ml|ui|%)/g) || []).map((x) => x.replace(/\s/g, '')).join('+');
/** Nome com a dosagem da embalagem, para distinguir medicamentos com o mesmo nome. */
export const fullName = (m) => [m.name, m.strength].filter(Boolean).join(' ');
/** "Nome 20 mg" -> {name, strength}, ou null se o nome não acaba numa dosagem. */
export function splitName(s) {
  const n = '\\d+(?:[.,\\s]\\d+)*', u = '(?:mg|mcg|µg|g|ml|ui|%)';
  const r = (s || '').trim().match(new RegExp(`^(.*[^\\d\\s.,/+-])\\s+(${n}\\s*${u}(?:\\s*[/+]\\s*(?:${n}\\s*)?${u})*)$`, 'i'));
  return r && { name: r[1].trim(), strength: r[2] };
}
const brand = (s) => plain(s).split(/\s*\d/)[0].trim();
/** Medicamento da lista que parece ser o mesmo. Dosagens diferentes nunca são o mesmo. */
export function sameMed(found, meds) {
  const a = strength(fullName(found));
  return meds.find((m) => {
    const b = strength(fullName(m));
    return m.name && !(a && b && a !== b) && (brand(m.name) === brand(found.name) || (!!found.substance && [plain(m.substance), brand(m.name)].includes(plain(found.substance))));
  }) || null;
}

/** O que ficou por saber de cada medicamento. */
const doubts = (m, off) => [m.maybe && 'Li este nome, mas a IA não o conhece. Confirma na etiqueta se é um medicamento.', !m.strength && 'Não li a dosagem.', m.without > 0 && `Em ${m.without} ${m.without === 1 ? 'etiqueta' : 'etiquetas'} não li a dosagem: confirma se é igual.`,
  !m.use && !off && !m.maybe && 'Não tenho a certeza para que serve.'].filter(Boolean).join(' ');
async function copyLog(log, v) { // sem nada à espera antes de copiar: o Safari só deixa logo a seguir ao toque
  const ok = await copyText(`Leitura de medicamentos, versão ${v}\n${navigator.userAgent}\n${log}`);
  toast(ok ? 'Registo copiado' : 'Não foi possível copiar', ok ? 'ok' : 'warn');
}
/** Cópia da foto com uma marca em cada nome lido: verde com o número da ficha; laranja se está por confirmar. A foto guardada não muda. */
async function marked(src, { list, W, H }) {
  const img = new Image(), c = h('canvas', { width: W, height: H });
  img.src = src; await img.decode();
  const g = c.getContext('2d'), u = Math.max(W, H) / 1000;
  g.drawImage(img, 0, 0, W, H);
  list.forEach((m, i) => m.at.forEach((p) => {
    const w = p.w + 12 * u, k = p.h + 6 * u, r = 14 * u, color = m.maybe ? '#b45309' : '#0b7a4b';
    g.save(); g.translate(p.x, p.y); g.rotate(-p.a);
    for (const [line, style] of [[5 * u, 'rgba(255,255,255,.6)'], [2.5 * u, color]]) { g.lineWidth = line; g.strokeStyle = style; g.strokeRect(-w / 2, -k / 2, w, k); }
    g.translate(-w / 2 - r, 0); g.rotate(p.a); // ao lado do nome, para não o tapar, e sempre direito
    g.beginPath(); g.arc(0, 0, r, 0, 7); g.fillStyle = color; g.fill(); g.lineWidth = 2.5 * u; g.strokeStyle = '#fff'; g.stroke();
    g.fillStyle = '#fff'; g.font = `bold ${20 * u}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), 0, u);
    g.restore();
  }));
  const blob = await canvasBlob(c, 0.86);
  c.width = c.height = 0;
  return URL.createObjectURL(blob);
}
/**
 * Mostra a foto e, com um toque em Ler, lê as etiquetas. Com a IA ligada, também diz para que servem.
 * buttons(m, close): botões de cada medicamento encontrado. manual: botão para continuar sem IA (ou null).
 */
export function identifySheet({ blob, buttons, manual, onClose }) {
  const src = URL.createObjectURL(blob), out = h('div', { class: 'stack', role: 'status' }), ctl = new AbortController(), memo = {};
  let box, shown = src, version = '';
  const pic = h('img', { class: 'view-img', src, alt: 'Foto do medicamento', style: { maxHeight: '240px' }, onClick: () => zoom({ src: shown, title: 'Foto' }) });
  const show = (url) => { if (shown !== src) URL.revokeObjectURL(shown); shown = pic.src = url; pic.style.maxHeight = url === src ? '240px' : '56dvh'; };
  const ask = async () => {
    const step = h('p', { class: 'muted' }, 'A preparar a leitura. Deixa a app aberta.');
    out.replaceChildren(step);
    try {
      const got = await identify(blob, ctl.signal, (t) => { step.textContent = `${t} Deixa a app aberta. Pode demorar um minuto.`; }, memo), { list, unread, off } = got;
      try { show(list.length ? await marked(src, got) : src); } catch (e) { console.warn('marcas', e.name); } // sem marcas, os resultados aparecem na mesma
      const v = (await readiness().catch(() => ({}))).version || 'desconhecida';
      if (ctl.signal.aborted) { show(src); return; }
      out.replaceChildren(...[
        list.length > 0 && h('p', { class: 'muted', id: 'ia-marks' }, `Marquei na foto o que encontrei, com o número de cada ficha. Toca na foto para a ver maior.${list.some((m) => m.maybe) ? ' A laranja está o que falta confirmar.' : ''}`),
        ...list.map((m, i) => { const d = doubts(m, off); return h('section', { class: 'card x-found' },
          h('h3', null, `${i + 1}. ${m.name}`), m.strength && h('p', null, h('b', null, 'Dosagem na etiqueta: '), m.strength), h('p', null, h('b', null, 'Na foto: '), m.qty), m.substance && h('p', { class: 'muted' }, `Substância ativa: ${m.substance}`),
          m.use && h('p', null, h('b', null, 'Para que serve: '), m.use),
          d && h('p', { class: 'note warn' }, d),
          h('div', { class: 'stack-s' }, buttons(m, () => box.close()))); }),
        unread > 0 && h('p', { class: 'note warn', id: 'ia-unread' }, `${unread === 1 ? 'Há 1 etiqueta' : `Há ${unread} etiquetas`} com dosagem mas sem nome que eu reconheça. Fotografa mais de perto o que falta na lista.`),
        !list.length && !unread && h('p', { class: 'note warn' }, 'Não encontrei nenhum nome legível nesta foto. Comprimidos soltos, sem etiqueta, não dá para identificar.'),
        off && h('p', { class: 'note warn', id: 'ia-off-note' }, `${off === 'sem-chave' ? 'A IA está desligada.' : off} Sem ela só mostro nomes muito bem lidos, e não digo para que servem.`),
        off === 'sem-chave' && btn('Ligar a IA', async () => { if (await setupKey()) await ask(); }, 'block'),
        list.length > 0 && h('p', { class: 'note' }, 'Conto as etiquetas com o mesmo nome. Num blister inteiro ou numa caixa, acerta tu a quantidade. A leitura e a IA podem enganar-se: compara com as etiquetas e tira dúvidas com a tua equipa ou farmacêutico. A dose e os horários são sempre os da prescrição.'),
        (off || !list.length) && again(),
        btn('Copiar registo da leitura', () => copyLog(got.log, v), 'block', { id: 'ia-log' }),
        h('p', { class: 'muted small' }, 'O registo tem os textos lidos nas etiquetas. Só sai do telemóvel se o colares noutro sítio.')].filter(Boolean));
    } catch (e) {
      if (ctl.signal.aborted) return;
      console.error('leitura', e);
      out.replaceChildren(h('p', { class: 'note warn' }, 'Não consegui ler a foto neste telemóvel. Tenta outra vez ou escreve tu o nome.'), again());
    }
  };
  const again = () => btn('Ler outra vez', ask, 'primary btn-block');
  out.append(h('p', null, 'As etiquetas podem estar viradas para qualquer lado. Lê melhor de perto e sem reflexos.'),
    h('p', { class: 'note' }, 'A foto é lida neste telemóvel e não sai dele. Com a IA ligada, as palavras lidas nas etiquetas vão para a Groq, nos Estados Unidos, para saber quais são medicamentos e para que servem. Se houver um nome de pessoa numa etiqueta, tapa-o.'),
    btn('Ler esta foto', ask, 'primary btn-block'));
  box = sheet({
    title: 'Que medicamento é?', closeLabel: 'Fechar',
    content: h('div', { class: 'stack' }, pic, out,
      manual && btn('Escrever eu o nome', guard(async () => { box.close(); await manual(); }), 'block')),
    onClose: () => { ctl.abort(); setTimeout(() => { URL.revokeObjectURL(src); URL.revokeObjectURL(shown); }, 1000); onClose?.(); },
  });
  return box;
}
