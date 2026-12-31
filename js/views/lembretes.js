// Lembretes diários: horas escolhidas aqui, notificações enviadas pelo script do utilizador (ver core/push.js).
import { all } from '../core/db.js';
import { notices } from '../core/days.js';
import { getSettings, saveSettings } from '../core/settings.js';
import { getPush, enable, disable, test, sync, status } from '../core/push.js';
import { h, toast, errorText, debounce, confirmSheet, today, localDate, fmtDate } from '../core/util.js';
import { logError } from '../core/errlog.js';
import { icons } from '../core/icons.js';

export const REMINDERS = [
  { id: 'pequeno', label: 'Pequeno-almoço', time: '08:00' },
  { id: 'foto', label: 'Foto e peso', time: '10:00' },
  { id: 'almoco', label: 'Almoço', time: '12:30' },
  { id: 'jantar', label: 'Jantar', time: '19:00' }];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Junta as escolhas guardadas aos valores por omissão. */
export const merge = saved => REMINDERS.map(r => {
  const v = (saved && saved[r.id]) || {};
  return { ...r, time: TIME.test(v.time) ? v.time : r.time, on: v.on !== false };
});
const dated = async () => notices(await all('events'));
/** Ao abrir a app, e quando muda uma marcação. quiet: o problema fica só no ecrã Lembretes. */
export async function syncReminders({ quiet } = {}) {
  const p = await sync(merge((await getSettings()).reminders), await dated());
  if (p && !quiet) toast('Lembretes: ' + p, 'danger');
}

export async function render(root) {
  const s = await getSettings(), list = merge(s.reminders), box = h('section', { class: 'card stack', id: 'rem-state' });
  let gone = false;
  const push = debounce(async () => {
    if (!(await getPush()).on) return;
    const p = await sync(list, await dated(), true);
    toast(p || 'Horas atualizadas', p ? 'danger' : 'ok'); draw();
  }, 1200);
  const save = async () => {
    try { await saveSettings({ reminders: Object.fromEntries(list.map(r => [r.id, { time: r.time, on: r.on }])) }); push(); }
    catch (e) { toast(errorText(e), 'danger'); }
  };
  const rows = list.map(r => {
    const on = h('input', { type: 'checkbox', checked: r.on, id: 'rem-on-' + r.id, style: { width: '24px', height: '24px', flex: 'none', accentColor: 'var(--accent)' } });
    const time = h('input', { type: 'time', class: 'input', value: r.time, id: 'rem-' + r.id, 'aria-label': 'Hora: ' + r.label, style: { width: '7.5em', flex: 'none' } });
    on.addEventListener('change', () => { r.on = on.checked; save(); });
    time.addEventListener('change', () => { if (!TIME.test(time.value)) { time.value = r.time; return; } r.time = time.value; save(); });
    return h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: '12px', flex: '1', minWidth: '0', minHeight: '48px' } }, on, h('b', null, r.label)), time);
  });
  const btn = (id, label, fn, kind = '') => {
    const b = h('button', { type: 'button', class: `btn btn-block ${kind}`, id, onClick: async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { console.warn(e); toast(e.message || String(e), 'danger'); }
      b.disabled = false; draw();
    } }, label);
    return b;
  };
  const flow = h('div', { class: 'stack-s small', id: 'rem-flow', role: 'status' });
  const at = t => { if (!t) return 'ainda nenhum'; const d = new Date(t), k = localDate(d); return `${k === today() ? 'hoje' : fmtDate(k, 'short')} às ${d.toTimeString().slice(0, 5)}`; };
  async function drawFlow() {
    flow.replaceChildren(h('p', { class: 'muted' }, 'A perguntar ao Google como estão os avisos'));
    let c;
    try {
      const st = await status();
      if (st.problem) logError('Lembretes: ' + st.problem);
      c = [st.problem ? h('p', { class: 'note warn' }, st.problem) : null,
        'checked' in st ? h('p', { class: 'muted' }, `Última verificação das horas: ${at(st.checked)}. Último aviso enviado à hora: ${at(st.sent)}. Último recebido neste iPhone, testes incluídos: ${at(st.got)}.`) : null];
    } catch (e) { console.warn('estado dos lembretes', e); c = [h('p', { class: 'muted' }, 'Não consegui ver o estado. ' + e.message)]; }
    flow.replaceChildren(...c.filter(Boolean));
  }
  async function draw() {
    const p = await getPush();
    if (gone) return;
    if (p.on && !p.error) drawFlow();
    box.replaceChildren(h('h2', null, 'Notificações'), ...(p.on ? [
      h('p', { class: p.error ? 'note danger' : '', id: 'rem-status' }, p.error || 'Ligadas. Recebes o aviso mesmo com a app fechada.'),
      p.error ? h('a', { class: 'btn btn-block', href: '#erros' }, 'Ver e copiar o erro') : null,
      p.error ? null : p.dated ? h('p', { class: 'small', id: 'rem-dated' }, 'Exames, colheitas e consultas marcados: recebes aviso na véspera às 18:00, uma hora antes, e depois da hora para confirmares.')
        : h('p', { class: 'note warn', id: 'rem-dated' }, 'Para receberes avisos dos exames e consultas marcados, atualiza o script do Google com os passos abaixo. Os lembretes diários continuam a funcionar.'),
      p.error ? null : flow,
      btn('rem-test', 'Enviar notificação de teste', async () => { await test(); toast('Enviada. Deve chegar em segundos.', 'ok'); }),
      btn('rem-off', 'Desligar', async () => { if (await confirmSheet({ title: 'Desligar os lembretes?', text: 'Deixas de receber os avisos diários.', ok: 'Desligar' })) await disable(); })
    ].filter(Boolean) : [
      h('p', { id: 'rem-status' }, 'Desligadas.'),
      btn('rem-go', 'Ativar notificações', async () => { await enable(list, await dated()); toast('Notificações ligadas', 'ok'); }, 'btn-primary')]));
  }
  await draw();
  // Se o script ainda não sabia de datas, perguntar outra vez: pode ter sido atualizado agora.
  getPush().then(async p => { if (p.on && !p.dated) { await sync(list, await dated(), true); if (!gone) draw(); } }).catch(e => console.warn(e));
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Lembretes')), h('div', { class: 'stack' },
    h('section', { class: 'card stack' }, h('h2', null, 'Horas'), rows), box,
    s.remindersAt ? h('p', { class: 'note warn', id: 'rem-old' }, 'Se chegaste a pôr os lembretes no Calendário, apaga-os lá para não receberes avisos a dobrar.') : null,
    h('section', { class: 'card stack-s' }, h('h2', null, 'Preparar o script do Google'),
      h('p', { class: 'small' }, 'Só é preciso uma vez, de preferência num computador. É o mesmo script do backup automático.'),
      h('ol', { class: 'steps' },
        h('li', null, 'Copia os dois ficheiros em ', h('a', { href: '#backup' }, 'Backup'), ', na configuração do backup automático, e substitui os que tens em script.google.com.'),
        h('li', null, 'Escolhe a função setup, carrega em Executar e autoriza.'),
        h('li', null, 'Implementar, Gerir implementações, lápis, Versão: Nova versão, Implementar. O endereço e o segredo mantêm-se.'),
        h('li', null, 'Volta aqui e toca em "Ativar notificações".'))),
    h('section', { class: 'card stack-s' }, h('h2', null, 'Bom saber'),
      h('p', { class: 'small' }, 'O aviso precisa de rede e pode chegar uns minutos depois da hora. Aparece mesmo que já tenhas feito o registo.'),
      h('p', { class: 'small' }, 'Abre a app pelo menos uma vez a cada 3 meses, para os avisos continuarem. O script recebe os dias e as horas dos avisos, mas nunca os teus registos nem o nome dos exames.'))));
  return () => { gone = true; push.flush(); };
}
