// Registo de erros, para copiar e enviar a quem ajuda.
import { readLog, clearLog, copyText } from '../core/errlog.js';
import { readiness } from '../core/offline.js';
import { h, toast, localDate, fmtDate, confirmSheet, isStandalone } from '../core/util.js';
import { icons } from '../core/icons.js';

const when = t => { const d = new Date(t); return `${fmtDate(localDate(d), 'short')}, ${d.toTimeString().slice(0, 5)}`; };
const line = e => `${when(e.t)} [${e.at}]${e.n > 1 ? ` (${e.n} vezes)` : ''} ${e.msg}`;
const copy = async t => { const ok = await copyText(t); toast(ok ? 'Copiado' : 'Não foi possível copiar. Mantém o dedo no texto para o selecionar.', ok ? 'ok' : 'warn'); };

export async function render(root) {
  const v = (await readiness()).version || 'desconhecida', box = h('div', { class: 'stack' });
  const head = `MyHealthAdventure ${v}, ${isStandalone() ? 'app instalada' : 'navegador'}\n${navigator.userAgent}`;
  const draw = () => {
    const l = readLog();
    box.replaceChildren(...(l.length ? [
      h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'err-all', onClick: () => copy([head, ...l.map(line)].join('\n')) }, 'Copiar tudo'),
      ...l.map(e => h('section', { class: 'card stack-s err' }, h('div', { class: 'small muted' }, `${when(e.t)}, ecrã ${e.at}${e.n > 1 ? `, ${e.n} vezes` : ''}`), h('p', { class: 'selectable' }, e.msg),
        h('button', { type: 'button', class: 'btn-text', style: { alignSelf: 'flex-start' }, onClick: () => copy(line(e)) }, 'Copiar'))),
      h('button', { type: 'button', class: 'btn btn-block', id: 'err-clear', onClick: async () => { if (await confirmSheet({ title: 'Limpar o registo?', text: 'Só apaga esta lista de erros. Os teus registos ficam como estão.', ok: 'Limpar' })) { clearLog(); draw(); } } }, 'Limpar registo')
    ] : [h('div', { class: 'card empty' }, 'Sem erros registados.')]));
  };
  draw();
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Registo de erros')),
    h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Fica só neste telemóvel, sem o segredo do script. Lê-o antes de o partilhares: pode ter nomes de ficheiros.'), box));
}
