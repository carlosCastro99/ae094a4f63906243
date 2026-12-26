// Lembretes diários: sem servidor, uma app web não consegue agendar notificações no iPhone.
// Por isso a app cria um ficheiro .ics e é o Calendário que avisa, mesmo com a app fechada e sem rede.
import { getSettings, saveSettings } from '../core/settings.js';
import { shareFile } from '../core/backup.js';
import { h, toast, errorText, localDate, addDays, plural } from '../core/util.js';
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

/** Horas locais sem fuso: o lembrete toca à hora do telemóvel, também depois da mudança de hora ou em viagem. */
export function buildIcs(list, now = new Date(), uid = () => crypto.randomUUID()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = localDate(now);
  const clock = now.toTimeString().slice(0, 5);
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MyHealthAdventure//Lembretes//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const r of list) {
    const first = r.time > clock ? day : addDays(day, 1);
    out.push('BEGIN:VEVENT', `UID:${uid()}`, `DTSTAMP:${stamp}`, `DTSTART:${first.replace(/-/g, '')}T${r.time.replace(':', '')}00`, 'DURATION:PT5M',
      'RRULE:FREQ=DAILY', `SUMMARY:Registar: ${r.label.toLowerCase()}`, 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:Registar: ${r.label.toLowerCase()}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  }
  return out.concat('END:VCALENDAR', '').join('\r\n');
}

export async function render(root) {
  const s = await getSettings(), list = merge(s.reminders);
  const old = h('p', { class: 'note warn', id: 'rem-old', hidden: !s.remindersAt }, 'Já criaste lembretes antes. Apaga primeiro os antigos no Calendário, para não receberes avisos a dobrar.');
  const save = async () => {
    try { await saveSettings({ reminders: Object.fromEntries(list.map(r => [r.id, { time: r.time, on: r.on }])) }); }
    catch (e) { toast(errorText(e), 'danger'); }
  };
  const rows = list.map(r => {
    const on = h('input', { type: 'checkbox', checked: r.on, id: 'rem-on-' + r.id, style: { width: '24px', height: '24px', flex: 'none', accentColor: 'var(--accent)' } });
    const time = h('input', { type: 'time', class: 'input', value: r.time, id: 'rem-' + r.id, 'aria-label': 'Hora: ' + r.label, style: { width: '7.5em', flex: 'none' } });
    on.addEventListener('change', () => { r.on = on.checked; draw(); save(); });
    time.addEventListener('change', () => { if (!TIME.test(time.value)) { time.value = r.time; return; } r.time = time.value; save(); });
    return h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: '12px', flex: '1', minWidth: '0', minHeight: '48px' } }, on, h('b', null, r.label)), time);
  });
  const go = h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'rem-go', onClick: async () => {
    const act = list.filter(r => r.on);
    const file = new File([buildIcs(act)], 'lembretes.ics', { type: 'text/calendar' });
    try {
      if (await shareFile(file) === 'cancelled') return;
      await saveSettings({ remindersAt: Date.now() });
      old.hidden = false;
      toast('Ficheiro criado. Falta adicioná-lo ao Calendário.', 'ok');
    } catch (e) { toast('Não foi possível criar os lembretes: ' + e.message, 'danger'); }
  } });
  const draw = () => { const n = list.filter(r => r.on).length; go.disabled = !n; go.textContent = n ? `Criar ${plural(n, 'lembrete', 'lembretes')}` : 'Escolhe pelo menos um'; };
  draw();
  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Lembretes')), h('div', { class: 'stack' },
    h('p', null, 'O Calendário do iPhone avisa-te todos os dias, mesmo com a app fechada e sem rede.'),
    h('section', { class: 'card stack' }, h('h2', null, 'Horas'), rows),
    old, go,
    h('section', { class: 'card stack-s' }, h('h2', null, 'Depois de tocares em criar'),
      h('ol', { style: { paddingLeft: '1.3em', margin: '0' } },
        h('li', null, 'Escolhe "Guardar em Ficheiros". Se aparecer "Calendário", podes escolhê-lo diretamente.'),
        h('li', null, 'Abre a app Ficheiros e toca em "lembretes".'),
        h('li', null, 'Toca em "Adicionar tudo" e escolhe o calendário.'))),
    h('section', { class: 'card stack-s' }, h('h2', null, 'Bom saber'),
      h('p', { class: 'small' }, 'O aviso aparece mesmo que já tenhas feito o registo. Para o veres, o Calendário tem de ter as notificações ligadas nas Definições do iPhone, e um modo de concentração pode silenciá-lo.'),
      h('p', { class: 'small' }, 'Para mudar uma hora ou parar, abre o lembrete no Calendário, toca em "Editar" ou "Apagar evento" e escolhe todos os eventos futuros. Mudar a hora só aqui não altera o que já está no Calendário.'))));
}
