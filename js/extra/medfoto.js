// Fotografias dos medicamentos e identificação por IA. A foto fica no telemóvel; só é enviada com um toque em Enviar.
import { all, get, put, del, uuid } from '../core/db.js';
import { nowTime, resizeImage, zoom } from '../core/util.js';
import { identify, hasKey } from '../core/ia.js';
import { setupKey } from '../views/ia.js';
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
const brand = (s) => plain(s).split(/\s*\d/)[0].trim();
/** Medicamento da lista que parece ser o mesmo. Dosagens diferentes nunca são o mesmo. */
export function sameMed(found, meds) {
  const a = strength(found.name);
  return meds.find((m) => {
    const b = strength(m.name);
    return m.name && !(a && b && a !== b) && (brand(m.name) === brand(found.name) || (!!found.substance && [plain(m.substance), brand(m.name)].includes(plain(found.substance))));
  }) || null;
}

/** O que ficou por ler em cada medicamento. */
const doubts = (m, noUse) => [!m.strength && 'Não li a dosagem.',
  !m.use && (noUse ? 'Não consegui agora ver para que serve. Tenta mais tarde.' : m.substance ? 'Não tenho a certeza para que serve esta substância.' : 'Não li a substância ativa, por isso não digo para que serve. Fotografa o lado onde ela está escrita.')].filter(Boolean).join(' ');
/**
 * Mostra a foto e, só com um toque em Enviar, pergunta à IA.
 * buttons(m, close): botões de cada medicamento encontrado. manual: botão para continuar sem IA (ou null).
 */
export function identifySheet({ blob, buttons, manual, onClose }) {
  const src = URL.createObjectURL(blob), out = h('div', { class: 'stack', role: 'status' }), ctl = new AbortController();
  let box;
  const ask = async () => {
    if (!await hasKey() && !await setupKey()) return;
    const step = h('p', { class: 'muted' });
    out.replaceChildren(step);
    try {
      const { list, unread, noUse } = await identify(blob, ctl.signal, (t) => { step.textContent = `${t} Ao todo, pode demorar um ou dois minutos.`; });
      out.replaceChildren(
        ...list.map((m) => { const d = doubts(m, noUse); return h('section', { class: 'card x-found' },
          h('h3', null, m.name), h('p', null, h('b', null, 'Na foto: '), m.qty), m.substance && h('p', { class: 'muted' }, `Substância ativa: ${m.substance}`),
          m.use && h('p', null, h('b', null, 'Para que serve: '), m.use),
          d && h('p', { class: 'note warn' }, d),
          h('div', { class: 'stack-s' }, buttons(m, () => box.close()))); }),
        ...(unread ? [h('p', { class: 'note warn', id: 'ia-unread' }, `${unread === 1 ? 'Há 1 medicamento que não reconheci' : `Há ${unread} medicamentos que não reconheci`}, porque não li o nome com certeza. Fotografa mais de perto o que falta na lista, com o nome direito.`)]
          : list.length ? [] : [h('p', { class: 'note warn' }, 'Não encontrei nenhum nome legível nesta foto. Comprimidos soltos, sem etiqueta, não dá para identificar.')]),
        ...(list.length ? [h('p', { class: 'note' }, 'A IA pode enganar-se, também a contar. Compara os nomes e as quantidades com o que tens à frente e tira dúvidas com a tua equipa ou farmacêutico. A dose e os horários são sempre os da prescrição.')] : [again()]));
    } catch (e) {
      if (ctl.signal.aborted) return;
      console.warn('ia', e.code || e.name);
      out.replaceChildren(h('p', { class: 'note warn' }, e.message), again(), ...(e.code === 'chave' || e.code === 'permissao' ? [btn('Trocar a chave', async () => { if (await setupKey()) await ask(); }, 'block')] : []));
    }
  };
  const again = () => btn('Enviar outra vez', ask, 'primary btn-block');
  out.append(h('p', null, 'Lê melhor de perto, com poucos medicamentos por foto e os nomes todos direitos, sem reflexos.'),
    h('p', { class: 'note' }, 'Ao tocar em Enviar, esta foto sai do telemóvel para a Groq, nos Estados Unidos. Por norma não a guarda, mas pode fazê-lo até 30 dias para investigar erros ou abusos, se não tiveres ligado Zero Data Retention. Antes de enviar, confirma que não se vê o teu nome nem outra etiqueta pessoal.'),
    btn('Enviar esta foto à IA', ask, 'primary btn-block'));
  box = sheet({
    title: 'Que medicamento é?', closeLabel: 'Fechar',
    content: h('div', { class: 'stack' }, h('img', { class: 'view-img', src, alt: 'Foto do medicamento', style: { maxHeight: '240px' }, onClick: () => zoom({ src, title: 'Foto' }) }), out,
      manual && btn('Escrever eu o nome', guard(async () => { box.close(); await manual(); }), 'block')),
    onClose: () => { ctl.abort(); setTimeout(() => URL.revokeObjectURL(src), 1000); onClose?.(); },
  });
  return box;
}
