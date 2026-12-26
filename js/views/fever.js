import { h, fmtNum } from '../core/util.js';
import { icons } from '../core/icons.js';
export const FEVER_NOTE = 'Alguns medicamentos, como a cortisona, podem esconder a febre. Se te sentires mal, avisa também, mesmo sem febre.';
export const telHref = p => { const n = String(p || '').replace(/[^\d+*#]/g, ''); return n ? 'tel:' + n.replace(/#/g, '%23') : null; };
export function feverAlarm(value, settings, when = '') {
  return new Promise(resolve => {
    const tel = telHref(settings.hospitalPhone);
    const done = () => { dlg.close(); dlg.remove(); resolve(); };
    const dlg = h('dialog', { class: 'alarm', role: 'alertdialog', 'aria-label': 'Aviso de febre' }, h('div', null,
      h('p', { class: 'temp' }, `Temperatura ${fmtNum(value)} °C${when ? ', ' + when : ''}`),
      h('h2', null, 'Chama já a enfermagem. Se estiveres em casa, liga já para o hospital.'),
      h('p', null, FEVER_NOTE),
      tel ? h('a', { class: 'btn', href: tel }, h('span', { html: icons.phone, style: { display: 'contents' } }), 'Ligar para o hospital') : null,
      h('button', { type: 'button', class: 'btn ' + (tel ? 'ghost' : ''), onClick: done }, 'Já avisei')));
    dlg.addEventListener('cancel', e => e.preventDefault());
    document.body.append(dlg);
    dlg.showModal();
  });
}
