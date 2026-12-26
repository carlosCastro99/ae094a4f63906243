import { saveSettings } from '../core/settings.js';
import { h, isDate, isStandalone, isIOS, toast, errorText } from '../core/util.js';
import { readinessBox } from './mais.js';
import { restoreSheet } from './backup.js';

/** Primeiro arranque. done() quando houver datas gravadas. */
export function inicio(root, done, prev = {}) {
  let box = null;
  const install = () => root.replaceChildren(h('div', { class: 'stack' },
    h('h1', null, 'Primeiro, instala a app'),
    h('p', null, 'No iPhone, a app instalada e o Safari guardam os dados em sítios separados. O que registares aqui no Safari não aparece depois na app. Por isso, instala antes de registar.'),
    h('div', { class: 'card' }, h('ol', { class: 'steps' },
      h('li', null, 'Toca em Partilhar, o quadrado com a seta para cima. Pode estar dentro do menu dos três pontos.'),
      h('li', null, 'Escolhe "Adicionar ao ecrã principal" e toca em Adicionar.'),
      h('li', null, 'Fecha o Safari e abre a app Diário pelo ícone.'))),
    h('button', { type: 'button', class: 'btn btn-block', id: 'go-anyway', onClick: form }, 'Continuar no Safari mesmo assim')));

  function form() {
    const adm = h('input', { type: 'date', id: 'adm', value: prev.admissionDate || '' }), tr = h('input', { type: 'date', id: 'tr', value: prev.treatmentDate || '' });
    box = readinessBox();
    root.replaceChildren(h('div', { class: 'stack' },
      h('h1', null, 'Diário'),
      h('p', null, 'Um registo só teu, guardado neste telemóvel. Só precisas de uma ou duas datas para começar.'),
      h('div', { class: 'card stack' },
        h('label', { class: 'field' }, h('span', null, 'Primeiro dia de internamento'), adm),
        h('label', { class: 'field' }, h('span', null, 'Primeiro dia de tratamento'), tr, h('span', { class: 'hint' }, 'Opcional. Podes preencher ou mudar mais tarde.'))),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'start', onClick: async () => {
        if (!isDate(adm.value)) { toast('Escolhe o primeiro dia de internamento.', 'warn'); adm.focus(); return; }
        try { await saveSettings({ admissionDate: adm.value, treatmentDate: isDate(tr.value) ? tr.value : null }); } catch (e) { toast(errorText(e), 'danger'); return; }
        try { await navigator.storage?.persist?.(); } catch { /* informado em Definições */ }
        box.stop(); done();
      } }, 'Começar'),
      h('button', { type: 'button', class: 'btn btn-block', id: 'have-backup', onClick: () => restoreSheet(r => { if (r) { box.stop(); done(); } }) }, 'Já tenho um backup'),
      box.el));
  }
  isIOS() && !isStandalone() ? install() : form();
}
