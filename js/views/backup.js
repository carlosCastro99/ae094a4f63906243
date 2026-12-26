import { all, STORES } from '../core/db.js';
import { getSettings } from '../core/settings.js';
import { logError } from '../core/errlog.js';
import { h, toast, sheet, confirmSheet, plural, localDate, today, diffDays } from '../core/util.js';
import { icons } from '../core/icons.js';
import { storedKey, setPhrase, checkPhrase, normPhrase, planBackup, buildPart, confirmPart, shareFile, restore, exportZip, pendingBlobs, PhraseError } from '../core/backup.js';
import { autoStatus, isRunning, trigger, testAndEnable, disable, getAuto, validUrl } from '../core/auto.js';

const when = t => {
  const d = new Date(t), n = diffDays(localDate(d), today()), hour = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return n <= 0 ? `hoje às ${hour}` : n === 1 ? `ontem às ${hour}` : `há ${n} dias`;
};
const cap = s => s[0].toUpperCase() + s.slice(1);

/** Estado curto para o ecrã Hoje. warn: 2 dias sem backup, ou envio automático parado há mais de 2 dias. */
export async function backupStatus() {
  const { lastBackupAt: t } = await getSettings(), a = await autoStatus();
  const text = t ? cap(when(t)) : 'Ainda não feito';
  if (a.on) {
    return {
      warn: a.late, late: a.late, last: t,
      text: isRunning() ? 'A enviar para o Drive' : a.late ? `Por enviar. ${t ? 'Último: ' + when(t) : 'Nenhum chegou ao Drive'}` : a.pending ? 'Por enviar' + (t ? `, último ${when(t)}` : '') : `Tudo guardado, ${when(a.at || t)}`
    };
  }
  if (t) return { warn: Date.now() - t > 2 * 864e5, last: t, text };
  let any = false;
  for (const s of STORES) if (s !== 'settings' && (await all(s)).length) { any = true; break; }
  return { warn: any, last: null, text };
}
const pw = (label, hint) => {
  const i = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  return { i, el: h('label', { class: 'field' }, h('span', null, label), i, hint ? h('span', { class: 'hint' }, hint) : null) };
};
const size = n => n > 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1000))} kB`;
const btn = (id, label, onClick, cls = '') => h('button', { type: 'button', class: `btn btn-block ${cls}`, id, onClick }, label);

export function phraseSheet(change = false) {
  return new Promise(resolve => {
    let ok = false;
    const a = pw('Frase do backup', 'Pelo menos 10 caracteres. Quatro ou cinco palavras que só tu juntarias.'), b = pw('Escreve-a outra vez');
    sheet({
      title: change ? 'Mudar a frase' : 'Escolhe uma frase', closeLabel: 'Cancelar', onClose: () => resolve(ok),
      content: h('div', { class: 'stack' },
        h('div', { class: 'note warn' }, h('b', null, 'Sem esta frase, o backup não abre. '), 'Ninguém a consegue recuperar, nem esta app. Escreve-a num papel ou dá-a a alguém de confiança. Não a guardes só neste telemóvel.'),
        change ? h('p', { class: 'small' }, 'Os backups antigos continuam a precisar da frase antiga. O próximo backup volta a levar todas as fotos.') : null, a.el, b.el),
      actions: [{ label: 'Já a guardei fora do telemóvel', kind: 'primary', onClick: async () => {
        if (normPhrase(a.i.value).length < 10) { toast('A frase tem de ter pelo menos 10 caracteres.', 'warn'); return false; }
        if (normPhrase(a.i.value) !== normPhrase(b.i.value)) { toast('As duas frases não são iguais.', 'warn'); return false; }
        await setPhrase(a.i.value); ok = true;
      } }]
    });
  });
}

/** Backup manual, parte a parte. Só marca como guardado o que o utilizador confirmar. */
export async function runBackup({ full = false } = {}, done = () => {}) {
  if (!await storedKey() && !await phraseSheet()) return;
  const box = h('div', { class: 'stack' });
  let closed = false;
  const s = sheet({ title: 'Backup', content: box, onClose: () => { closed = true; done(); } });
  const say = (...n) => box.replaceChildren(...n.filter(Boolean));
  const wait = () => say(h('p', { role: 'status' }, 'A preparar o ficheiro cifrado'), h('progress'));
  try {
    wait();
    const plan = await planBackup({ full });
    for (let i = 0; i < plan.parts.length; i++) {
      wait();
      const file = await buildPart(plan, i);
      if (closed) return;
      const title = plan.parts.length > 1 ? `Ficheiro ${i + 1} de ${plan.parts.length} pronto` : 'Ficheiro pronto';
      // navigator.share exige um toque: prepara-se primeiro, partilha-se no toque seguinte.
      await new Promise((next, fail) => {
        const ready = () => say(h('h3', null, title),
          h('p', null, `${size(file.size)}. No total: todos os registos${plan.count ? ` e ${plural(plan.count, 'foto ou nota de voz', 'fotos e notas de voz')}` : ''}. Na janela que abre, escolhe o Google Drive ou "Guardar em Ficheiros".`),
          plan.full ? null : h('p', { class: 'small muted' }, 'Leva só as fotos novas. Guarda este ficheiro junto dos anteriores e não apagues nenhum.'),
          btn('bk-share', 'Guardar no Drive ou em Ficheiros', async () => {
            let r;
            try { r = await shareFile(file); } catch (e) { toast('Não foi possível abrir a partilha: ' + e.message, 'danger'); return; }
            if (r === 'cancelled') { toast('Partilha cancelada. O backup ainda não ficou guardado.', 'warn'); return; }
            ask();
          }, 'btn-primary'));
        const ask = () => say(h('h3', null, 'Ficou guardado?'), h('p', null, 'A app não consegue ver se o ficheiro chegou ao destino. Confirma só se o viste ficar guardado.'),
          h('p', { class: 'small muted' }, file.name),
          btn('bk-yes', 'Sim, ficou guardado', () => confirmPart(plan, i).then(next, fail), 'btn-primary'),
          btn('bk-no', 'Não, tentar outra vez', ready));
        ready();
      });
    }
    s.close(); toast('Backup concluído', 'ok');
  } catch (e) { console.error(e); say(h('p', { class: 'note danger', role: 'alert' }, 'O backup não foi feito: ' + (e.message || e) + '. Os teus dados continuam no telemóvel.')); }
}

export function restoreSheet(done = () => {}) {
  let files = [], result = null;
  const p = pw('Frase do backup', 'Deixa vazio se for a mesma que está em uso neste telemóvel.');
  const names = h('div', { class: 'small muted' }, 'Nenhum ficheiro escolhido'), out = h('div', { role: 'status' });
  // Sem "accept": o iOS mostraria os ficheiros .diario a cinzento.
  const input = h('input', { type: 'file', multiple: true, hidden: true, id: 'restore-files', onChange: () => {
    files = [...input.files];
    names.textContent = !files.length ? 'Nenhum ficheiro escolhido' : files.length > 4 ? plural(files.length, 'ficheiro escolhido', 'ficheiros escolhidos') : files.map(f => f.name).join(', ');
  } });
  return sheet({
    title: 'Restaurar', onClose: () => done(result),
    content: h('div', { class: 'stack' }, h('p', null, 'Escolhe todos os ficheiros de backup que tiveres, ao mesmo tempo. O restauro junta tudo ao que já está aqui e não apaga nada.'),
      btn('pick-files', 'Escolher ficheiros', () => input.click()), input, names, p.el, out),
    actions: [{ label: 'Restaurar', kind: 'primary', onClick: async () => {
      if (!files.length) { toast('Escolhe os ficheiros de backup.', 'warn'); return false; }
      const bar = h('progress', { max: 1 }); bar.value = 0;
      out.className = ''; out.replaceChildren(h('p', null, 'A abrir e a verificar. Mantém a app aberta.'), bar);
      try { result = await restore(files, p.i.value.trim() ? p.i.value : null, x => { bar.value = x; }); }
      catch (e) { console.warn(e); out.className = 'note danger'; out.textContent = e instanceof PhraseError ? e.message : (e.message || String(e)) + '. O que já tinhas mantém-se.'; return false; }
      out.className = 'note' + (result.missing || result.missingParts ? ' warn' : '');
      out.textContent = `Restauro concluído: ${plural(result.added, 'registo novo', 'registos novos')}, ${plural(result.updated, 'atualizado', 'atualizados')}, ${plural(result.kept, 'já estava', 'já estavam')}.`
        + (result.missing ? ` Faltam ${plural(result.missing, 'foto ou nota de voz', 'fotos ou notas de voz')}: estão noutros backups. Escolhe também esses ficheiros.` : '')
        + (result.missingParts ? ` Falta escolher ${plural(result.missingParts, 'parte', 'partes')} do backup.` : '');
      return false;
    } }]
  });
}

// ---- configuração do envio automático
async function autoSheet(done) {
  if (!await storedKey() && !await phraseSheet()) return;
  const cur = await getAuto();
  const read = async f => { const r = await fetch(new URL('../../drive/' + f, import.meta.url)); if (!r.ok) throw new Error(f); return r.text(); };
  let code = '', manifest = '';
  try { [code, manifest] = await Promise.all([read('Code.gs'), read('appsscript.json')]); } catch (e) { console.warn(e); }
  const copy = (get, what) => async () => {
    try { if (!get()) throw new Error(); await navigator.clipboard.writeText(get()); toast(`${what} copiado`, 'ok'); }
    catch { toast('Não foi possível copiar neste telemóvel.', 'danger'); }
  };
  const url = h('input', { type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', value: cur.url || '', placeholder: 'https://script.google.com/macros/s/…/exec', id: 'auto-url' });
  const secret = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', value: '', placeholder: cur.secret ? 'Já guardado. Escreve só para mudar.' : '', id: 'auto-secret' });
  const out = h('div', { role: 'status' });
  const li = (...c) => h('li', null, ...c);
  sheet({
    title: 'Backup automático', onClose: done,
    content: h('div', { class: 'stack' },
      h('p', null, 'Um pequeno script na tua conta Google recebe os ficheiros já cifrados e guarda-os no teu Drive. Configura-se uma vez, de preferência num computador.'),
      h('ol', { class: 'steps' },
        li('Abre script.google.com com a tua conta e cria um projeto novo.'),
        li('Nas definições do projeto, liga "Mostrar o ficheiro de manifesto appsscript.json no editor".'),
        li('Substitui o conteúdo dos dois ficheiros por estes:', h('div', { class: 'two', style: { marginTop: '8px' } },
          h('button', { type: 'button', class: 'btn', id: 'copy-code', onClick: copy(() => code, 'Code.gs') }, 'Copiar Code.gs'),
          h('button', { type: 'button', class: 'btn', onClick: copy(() => manifest, 'Manifesto') }, 'Copiar manifesto'))),
        li('Escolhe a função setup, carrega em Executar e autoriza. O Google avisa que a app não foi verificada: é o teu próprio script. O segredo aparece no registo de execução.'),
        li('Implementar, Nova implementação, Aplicação Web. Executar como: Eu. Quem pode aceder: Qualquer pessoa.'),
        li('Cola aqui o endereço, que termina em /exec, e o segredo.')),
      h('label', { class: 'field' }, h('span', null, 'Endereço'), url), h('label', { class: 'field' }, h('span', null, 'Segredo'), secret, h('span', { class: 'hint' }, 'Quem tiver o endereço e o segredo pode pôr ficheiros nessa pasta, mas não os consegue ler nem apagar.')), out),
    actions: [{ label: 'Testar e ligar', kind: 'primary', onClick: async () => {
      const u = url.value.trim(), k = secret.value.trim() || cur.secret || '';
      const bad = t => { logError(t); out.className = 'note danger'; out.textContent = t; out.scrollIntoView({ block: 'nearest' }); return false; };
      if (!validUrl(u)) return bad('O endereço tem de ser como https://script.google.com/macros/s/…/exec.');
      if (k.length < 32) return bad('O segredo está incompleto.');
      out.className = 'note'; out.textContent = 'A enviar um ficheiro de teste cifrado'; out.scrollIntoView({ block: 'nearest' });
      try { await testAndEnable(u, k); } catch (e) { return bad('O teste falhou. ' + e.message); }
      toast('Teste confirmado pelo Drive. Backup automático ligado.', 'ok');
      trigger();
    } }]
  });
}

export async function render(root) {
  const box = h('div', { class: 'stack' });
  let gone = false;
  async function draw() {
    const [st, n, key, a] = await Promise.all([backupStatus(), pendingBlobs(), storedKey(), autoStatus()]);
    if (gone) return;
    box.replaceChildren(
      h('section', { class: 'card stack' },
        h('div', null, h('h2', null, 'Último backup'), h('p', { id: 'bk-status', style: st.warn ? { color: 'var(--warn)', fontWeight: 600 } : null }, st.last ? cap(when(st.last)) : 'Ainda não feito'),
          h('p', { class: 'small muted' }, n ? `${plural(n, 'foto ou nota de voz', 'fotos e notas de voz')} ainda fora de qualquer backup.` : 'Não há fotos nem notas de voz fora do backup.')),
        btn('bk-new', 'Fazer backup agora', () => runBackup({}, draw), a.on && !a.late ? '' : 'btn-primary'),
        btn('bk-full', 'Backup completo, com todas as fotos', () => runBackup({ full: true }, draw)),
        h('p', { class: 'small muted' }, 'O ficheiro vai cifrado. O normal leva todos os registos e só as fotos novas, por isso guarda sempre todos os ficheiros. De vez em quando, faz um completo.')),
      h('section', { class: 'card stack', id: 'auto-card' }, h('h2', null, 'Backup automático'),
        a.on ? [
          h('p', { id: 'auto-state' }, isRunning() ? 'A enviar para o teu Drive.' : a.pending ? 'Há alterações por enviar.' : `Tudo guardado. Último envio confirmado ${when(a.at)}.`),
          a.error && a.pending ? h('p', { class: 'note ' + (a.late ? 'danger' : 'warn'), id: 'auto-error' }, a.error + (a.late ? ' Já passaram mais de 2 dias: faz um backup manual com o botão acima.' : '')) : null,
          h('p', { class: 'small muted' }, 'Envia ao abrir a app, ao voltar a ela, depois de cada foto e de tempos a tempos enquanto está aberta. Com a app fechada não envia: o iPhone não deixa. O que faltar segue na próxima vez que a abrires.'),
          btn('auto-now', 'Enviar agora', () => trigger().then(draw)),
          btn('auto-cfg', 'Mudar a configuração', () => autoSheet(draw)),
          btn('auto-off', 'Desligar', async () => { if (await confirmSheet({ title: 'Desligar o envio automático?', text: 'Os ficheiros que já estão no Drive ficam lá. Passas a fazer o backup à mão.', ok: 'Desligar' })) { await disable(); draw(); } })
        ] : [
          h('p', { class: 'small' }, 'Envia sozinho para o teu Google Drive, já cifrado, sempre que abres a app e enquanto ela está aberta.'),
          btn('auto-cfg', 'Configurar', () => autoSheet(draw))]),
      h('section', { class: 'card stack' }, h('h2', null, 'Restaurar'), h('p', { class: 'small' }, 'Para um telemóvel novo ou se algo desaparecer. Junta os dados, nunca apaga.'),
        btn('bk-restore', 'Restaurar de um backup', () => restoreSheet(draw))),
      h('section', { class: 'card stack' }, h('h2', null, 'Frase do backup'),
        h('p', { class: 'small' }, key ? 'Sem a frase, os backups não abrem num telemóvel novo. Confirma de vez em quando que a sabes.' : 'Vais escolhê-la no primeiro backup.'),
        key ? btn('bk-check', 'Confirmar que sei a frase', check) : null,
        key ? btn('bk-change', 'Mudar a frase', async () => { await phraseSheet(true); draw(); }) : null),
      h('section', { class: 'card stack' }, h('h2', null, 'Exportação legível'),
        h('p', { class: 'small' }, 'Um ZIP com fotos em JPEG, tabelas CSV e todos os dados em JSON. Abre em qualquer computador. Não serve para restaurar.'),
        h('p', { class: 'note warn small' }, 'Este ficheiro não é cifrado. Quem o abrir vê tudo.'),
        btn('zip', 'Preparar ZIP', zip)));
  }
  function check() {
    const p = pw('Escreve a frase');
    sheet({ title: 'Confirmar a frase', content: p.el, actions: [{ label: 'Confirmar', kind: 'primary', onClick: async () => {
      if (await checkPhrase(p.i.value)) toast('A frase está certa', 'ok');
      else { toast('Não é esta a frase. Se não te lembrares, muda-a já e faz um backup completo.', 'danger'); return false; }
    } }] });
  }
  async function zip() {
    if (!await confirmSheet({ title: 'Exportar sem cifra?', text: 'As fotos e os registos de saúde ficam legíveis para quem tiver o ficheiro.', ok: 'Exportar' })) return;
    const c = h('div', { class: 'stack' }, h('p', { role: 'status' }, 'A preparar o ZIP'), h('progress'));
    const s = sheet({ title: 'Exportação', content: c });
    try {
      const f = await exportZip();
      c.replaceChildren(h('p', null, `Pronto: ${size(f.size)}, sem cifra.`), btn('zip-share', 'Guardar ou partilhar', async () => {
        try { if (await shareFile(f) !== 'cancelled') s.close(); } catch (e) { toast('Não foi possível partilhar: ' + e.message, 'danger'); }
      }, 'btn-primary'));
    } catch (e) { c.replaceChildren(h('p', { class: 'note danger' }, 'A exportação falhou: ' + e.message)); }
  }
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Backup')), box);
  await draw();
  window.addEventListener('auto:state', draw);
  return () => { gone = true; window.removeEventListener('auto:state', draw); };
}
