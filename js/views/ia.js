// Ligar e desligar a IA que identifica medicamentos por foto. Usado nas Definições e na Medicação.
import { hasKey, saveKey, removeKey, validKey } from '../core/ia.js';
import { h, sheet, toast, confirmSheet, errorText } from '../core/util.js';

const site = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

/** O utilizador cola uma chave sua. Resolve true se ficou ligada. */
export function setupKey() {
  return new Promise(resolve => {
    let ok = false;
    const key = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', id: 'ia-key' });
    sheet({
      title: 'Ligar a IA', closeLabel: 'Fechar',
      content: [
        h('p', null, 'A explicação dos medicamentos usa a Groq, com uma conta tua. O plano grátis tem um limite de pedidos por dia.'),
        h('ol', { class: 'x-steps' },
          h('li', null, 'Abre ', site('https://console.groq.com', 'console.groq.com'), ' e cria conta.'),
          h('li', null, 'Em ', site('https://console.groq.com/settings/data-controls', 'Data Controls'), ', liga Zero Data Retention, para a Groq não guardar o que recebe.'),
          h('li', null, 'Em ', site('https://console.groq.com/keys', 'API Keys'), ', cria uma chave e copia-a.'),
          h('li', null, 'Cola-a aqui em baixo.')),
        h('label', { class: 'field' }, h('span', null, 'Chave'), key, h('span', { class: 'hint' }, 'Fica só neste iPhone. Não vai para o backup nem para o site.'))],
      actions: [{ label: 'Guardar chave', kind: 'primary', onClick: async () => {
        const v = key.value.trim();
        if (!validKey(v)) { toast('Isto não parece uma chave. Começa por gsk_', 'warn'); return false; }
        await saveKey(v); ok = true; toast('IA ligada', 'ok');
      } }],
      onClose: () => resolve(ok)
    });
  });
}

/** Cartão das Definições. */
export function iaCard() {
  const card = h('section', { class: 'card stack', id: 'ia-card' });
  const act = (id, label, fn, kind = '') => {
    const b = h('button', { type: 'button', class: 'btn btn-block ' + kind, id, onClick: async () => {
      b.disabled = true;
      try { await fn(); await draw(); } catch (e) { console.error(e); toast(errorText(e), 'danger'); }
      b.disabled = false;
    } }, label);
    return b;
  };
  const draw = async () => {
    const on = await hasKey();
    card.replaceChildren(h('h2', null, 'Identificar medicamentos por foto'),
      h('p', { id: 'ia-state' }, on ? 'Ligado, com a tua chave da Groq.' : 'Desligado. As etiquetas leem-se na mesma, sem dizer para que servem.'),
      h('p', { class: 'muted small' }, 'As fotos nunca saem do telemóvel por aqui. À Groq só chegam as palavras lidas nas etiquetas, depois de tocares em Ler.'),
      ...(on ? [act('ia-change', 'Trocar a chave', setupKey), act('ia-off', 'Desligar e apagar a chave', async () => {
        if (await confirmSheet({ title: 'Desligar a IA?', text: 'A chave é apagada deste iPhone. Os medicamentos e as fotos ficam.', ok: 'Desligar' })) await removeKey();
      })] : [act('ia-on', 'Ligar a IA', setupKey, 'btn-primary')]));
  };
  draw().catch(e => { console.error(e); card.replaceChildren(h('p', { class: 'note warn' }, 'Não consegui ver o estado da IA. Fecha a app e volta a abri-la.')); });
  return card;
}
