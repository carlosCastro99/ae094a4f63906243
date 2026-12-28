// Fotografias dos medicamentos e identificação por IA. A foto fica no telemóvel; só é enviada com um toque em Enviar.
import { all, get, put, del, uuid } from '../core/db.js';
import { nowTime, resizeImage, zoom, confirmSheet } from '../core/util.js';
import { identify, hasKey, saveKey, removeKey, validKey } from '../core/ia.js';
import { h, sheet, toast, today, btn, field, guard } from './common.js';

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

/** Ligar a IA: o utilizador cola uma chave sua. Resolve true se ficou ligada. */
export function setupKey() {
  return new Promise((resolve) => {
    let ok = false;
    const key = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', id: 'ia-key' });
    sheet({
      title: 'Ligar a IA', closeLabel: 'Fechar',
      content: [
        h('p', null, 'A identificação usa a Groq, com uma conta tua. O plano grátis tem um limite de fotos por dia.'),
        h('ol', { class: 'x-steps' },
          h('li', null, 'Abre console.groq.com no Safari e cria conta.'),
          h('li', null, 'Em Settings, Data Controls, liga Zero Data Retention, para a Groq não guardar as fotos.'),
          h('li', null, 'Em API Keys, cria uma chave e copia-a.'),
          h('li', null, 'Cola-a aqui em baixo.')),
        field('Chave', key, 'Fica só neste iPhone. Não vai para o backup nem para o site.')],
      actions: [{ label: 'Guardar chave', kind: 'primary', onClick: async () => {
        const v = key.value.trim();
        if (!validKey(v)) { toast('Isto não parece uma chave. Começa por gsk_', 'warn'); return false; }
        await saveKey(v); ok = true; toast('IA ligada', 'ok');
      } }],
      onClose: () => resolve(ok),
    });
  });
}
/** Cartão no fim do ecrã, para ligar ou desligar. */
export async function aiCard(redraw) {
  const on = await hasKey();
  return h('details', { class: 'card x-details' }, h('summary', null, `Identificar por IA: ${on ? 'ligado' : 'desligado'}`),
    h('div', { class: 'stack-s' },
      h('p', { class: 'muted small' }, 'Só é enviada a foto que escolheres, e só depois de tocares em Enviar. O resto dos teus registos nunca sai do telemóvel por aqui.'),
      on ? btn('Desligar e apagar a chave', async () => {
        if (!await confirmSheet({ title: 'Desligar a IA?', text: 'A chave é apagada deste iPhone. Os medicamentos e as fotos ficam.', ok: 'Desligar' })) return;
        await removeKey(); redraw();
      }, 'block') : btn('Ligar a IA', async () => { if (await setupKey()) redraw(); }, 'block')));
}

const SURE = { alta: 'Nome bem legível', media: 'Leitura incompleta: confirma o nome', baixa: 'Com dúvidas: confirma bem o nome' };
/**
 * Mostra a foto e, só com um toque em Enviar, pergunta à IA.
 * buttons(m, close): botões de cada medicamento encontrado. manual: botão para continuar sem IA (ou null).
 */
export function identifySheet({ blob, buttons, manual, onClose }) {
  const src = URL.createObjectURL(blob), out = h('div', { class: 'stack', role: 'status' }), ctl = new AbortController();
  let box;
  const ask = async () => {
    if (!await hasKey() && !await setupKey()) return;
    out.replaceChildren(h('p', { class: 'muted' }, 'A IA está a ler a foto. Pode demorar até um minuto.'));
    try {
      const { list, note } = await identify(blob, ctl.signal);
      out.replaceChildren(
        ...(list.length ? list.map((m) => h('section', { class: 'card x-found' },
          h('h3', null, m.name), m.substance && h('p', { class: 'muted' }, `Substância ativa: ${m.substance}`),
          m.use && h('p', null, h('b', null, 'Para que serve: '), m.use),
          h('p', { class: m.sure === 'alta' ? 'muted small' : 'note warn' }, SURE[m.sure], m.read && `. Leu: "${m.read}"`),
          h('div', { class: 'stack-s' }, buttons(m, () => box.close())))) : [h('p', { class: 'note warn' }, 'Não encontrei nenhum medicamento legível nesta foto.')]),
        note && h('p', { class: 'note' }, note),
        ...(list.length ? [h('p', { class: 'note' }, 'A IA pode enganar-se. Compara com a embalagem e tira dúvidas com a tua equipa ou farmacêutico. A dose e os horários são sempre os da prescrição.')] : [again()]));
    } catch (e) {
      if (ctl.signal.aborted) return;
      console.warn('ia', e.code || e.name);
      out.replaceChildren(h('p', { class: 'note warn' }, e.message), again(), ...(e.code === 'chave' || e.code === 'permissao' ? [btn('Trocar a chave', async () => { if (await setupKey()) await ask(); }, 'block')] : []));
    }
  };
  const again = () => btn('Enviar outra vez', ask, 'primary btn-block');
  out.append(h('p', { class: 'note' }, 'Ao tocar em Enviar, esta foto sai do telemóvel para a Groq, nos Estados Unidos. Por norma não a guarda, mas pode fazê-lo até 30 dias para investigar erros ou abusos, se não tiveres ligado Zero Data Retention. Antes de enviar, confirma que não se vê o teu nome nem outra etiqueta pessoal.'),
    btn('Enviar esta foto à IA', ask, 'primary btn-block'));
  box = sheet({
    title: 'Que medicamento é?', closeLabel: 'Fechar',
    content: h('div', { class: 'stack' }, h('img', { class: 'view-img', src, alt: 'Foto do medicamento', style: { maxHeight: '240px' }, onClick: () => zoom({ src, title: 'Foto' }) }), out,
      manual && btn('Escrever eu o nome', guard(async () => { box.close(); await manual(); }), 'block')),
    onClose: () => { ctl.abort(); setTimeout(() => URL.revokeObjectURL(src), 1000); onClose?.(); },
  });
  return box;
}
