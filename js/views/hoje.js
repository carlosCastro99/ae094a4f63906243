import { get, put, update, del, byDate, all, uuid } from '../core/db.js';
import { getSettings } from '../core/settings.js';
import { h, plural, today, nowTime, addDays, fmtDate, isDate, parseNum, fmtNum, toast, sheet, confirmSheet, resizeImage, errorText, releaseUrls } from '../core/util.js';
import { titles, dayNotes, OLD_NOTE } from '../core/days.js';
import { autosaver } from '../extra/common.js';
import { dayCard } from '../extra/labs.js';
import { dayMenuCard } from '../extra/ementa.js';
import { dayLeaveCard } from '../extra/altas.js';
import { plansCard } from '../extra/marcar.js';
import { trail } from '../core/trail.js';
import { MEASURES, fmtMeasure, doubt } from '../core/sanity.js';
import { icons } from '../core/icons.js';
import { feverAlarm, FEVER_NOTE } from './fever.js';
import { backupStatus, runBackup } from './backup.js';
import { getVisits, byTime, shareMood } from '../core/visitas.js';
import { painsOf, setPains } from '../core/dor.js';
import { MOODS, moodLabel, face, moodsOf, dayMood, setMoods } from '../core/mood.js';

export const SYMPTOMS = [
  ['dor', 'Dor', 'Sem dor', 'A pior possível'],
  ['nauseas', 'Náuseas', 'Nenhumas', 'As piores possíveis'],
  ['cansaco', 'Cansaço', 'Nenhum', 'O pior possível'],
  ['formigueiro', 'Formigueiro', 'Nenhum', 'O pior possível'],
  ['sono', 'Qualidade do sono', 'Não dormi', 'Dormi muito bem'],
  ['humor', 'Humor', 'Muito em baixo', 'Muito bem']
];
const TRANSIT = [['normal', 'Normal'], ['preso', 'Preso'], ['diarreia', 'Diarreia']];
export const AMOUNTS = [['nada', 'Nada'], ['metade', 'Metade'], ['tudo', 'Tudo']];
const amountLabel = a => (AMOUNTS.find(x => x[0] === a) || [])[1] || '';
const MEAL_TYPES = ['Pequeno-almoço', 'Almoço', 'Lanche', 'Jantar', 'Ceia', 'Outra'];
const WHOLE_DAY = 'Ao longo do dia';

const emptyDay = id => ({
  id, symptoms: { dor: null, nauseas: null, cansaco: null, sono: null, humor: null, formigueiro: null, transito: null },
  meals: [], fluidsMl: null, badDay: false, mood: null, moods: null, moodDay: null, dores: null, note: '', notes: []
});
const ico = n => h('span', { html: icons[n], style: { display: 'contents' } });

export async function render(root, [param] = []) {
  const now = today();
  const date = isDate(param) && param <= now ? param : now;
  const isToday = date === now;
  const settings = await getSettings();
  let day = await get('days', date) || emptyDay(date);
  let measures = await byDate('measures', date);
  const urls = [], stops = [];
  const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const go = d => { location.hash = d === today() ? '#hoje' : '#hoje/' + d; };

  // Cada alteração lê e escreve o registo atual na base: nada se perde se outro ecrã o tiver mudado.
  const change = async fn => {
    day = await update('days', date, cur => {
      const d = { ...emptyDay(date), ...(cur || {}) };
      d.symptoms = { ...emptyDay(date).symptoms, ...(d.symptoms || {}) };
      fn(d); return d;
    });
  };
  const safely = fn => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(errorText(e), 'danger'); } };
  const setSym = (k, v) => change(d => { d.symptoms[k] = v; });

  // ---- mood. Hoje, cada toque numa cara regista um momento, com a hora; num dia anterior, escolhe o mood desse dia.
  const FIX = 2 * 60e3; // mudar de cara logo a seguir corrige o toque, não é outro momento
  let lastTap = null;
  const faces = (val, onPick) => MOODS.map((l, i) => h('button', { type: 'button', 'aria-label': l, 'aria-pressed': String(val === i + 1), dataset: { mood: i + 1 }, html: face(i + 1), onClick: safely(() => onPick(i + 1)) }));
  const changeMoods = async fn => {
    await change(d => setMoods(d, fn(moodsOf(d))));
    drawMood();
    if (isToday) shareMood(); // só sai do telemóvel se a opção das visitas estiver ligada
  };
  const setDayMood = async v => { await change(d => { d.moodDay = v; }); drawMood(); };
  const shownMood = () => isToday ? day.mood ?? null : dayMood(day);
  const tapMood = async v => {
    if (v === shownMood()) return moodSheet(); // a mesma cara: ver, corrigir ou apagar
    if (!isToday) return setDayMood(v);
    const fix = lastTap && Date.now() - lastTap.at < FIX && moodsOf(day).some(m => m.id === lastTap.id) ? lastTap.id : null, id = fix || uuid();
    lastTap = { id, at: fix ? lastTap.at : Date.now() };
    await changeMoods(l => fix ? l.map(m => m.id === id ? { ...m, v } : m) : [...l, { id, time: nowTime(), v, note: '' }]);
  };
  const moodRow = h('div', { class: 'mood' }), moodLog = h('div', { class: 'mood-log' });
  const moodBox = h('div', { id: 'mood', role: 'group', 'aria-label': 'Mood' }, moodRow, moodLog);
  const drawMood = () => {
    const v = shownMood(), l = moodsOf(day), last = l[l.length - 1];
    moodRow.replaceChildren(h('button', { type: 'button', class: 'mood-l', id: 'mood-open', onClick: () => moodSheet() }, h('b', null, isToday ? 'Mood' : 'Mood do dia'), h('span', { 'aria-live': 'polite' }, moodLabel(v) || 'Por marcar')), ...faces(v, tapMood));
    moodLog.hidden = !l.length || (l.length === 1 && !last.time);
    moodLog.replaceChildren(...l.map(m => h('button', { type: 'button', 'aria-label': `${moodLabel(m.v)}${m.time ? ` às ${m.time}` : ''}. Ver o mood deste dia`, onClick: () => moodSheet() }, h('span', { html: face(m.v) }), m.time || 'antes')));
    moodLog.scrollLeft = moodLog.scrollWidth;
  };
  function moodSheet() {
    const box = h('div', { class: 'stack' });
    const draw = () => {
      const l = moodsOf(day);
      box.replaceChildren(
        h('div', { class: 'stack-s', id: 'mood-day' }, h('div', { class: 'label' }, 'Mood do dia'),
          h('div', { class: 'mood-pick' }, faces(dayMood(day), async v => { await setDayMood(v); draw(); })),
          h('p', { class: 'small muted' }, day.moodDay ? 'Escolhido por ti.' : l.length ? 'É a média dos momentos. Toca numa cara para escolheres tu.' : 'Toca numa cara para escolher.'),
          day.moodDay ? h('button', { type: 'button', class: 'btn-text', id: 'mood-auto', style: { alignSelf: 'flex-start', padding: '0' }, onClick: safely(async () => { await setDayMood(null); draw(); }) }, l.length ? 'Voltar à média dos momentos' : 'Limpar') : null),
        h('div', { class: 'stack-s' }, h('div', { class: 'label' }, 'Ao longo do dia'),
          l.length ? h('div', { class: 'list mood-list' }, l.map(m => h('button', { type: 'button', onClick: () => { s.close(); momentSheet(m); } }, h('span', { class: 'mood-i', html: face(m.v) }),
            h('span', { class: 'grow' }, h('b', null, moodLabel(m.v)), m.note ? h('span', { class: 'small muted sub' }, m.note) : null), h('span', { class: 'muted' }, m.time || 'Sem hora')))) : h('p', { class: 'muted' }, 'Ainda sem momentos.'),
          h('button', { type: 'button', class: 'btn btn-block', id: 'mood-add', onClick: () => { s.close(); momentSheet(); } }, ico('plus'), 'Juntar momento')));
    };
    const s = sheet({ title: isToday ? 'Mood de hoje' : 'Mood, ' + fmtDate(date), content: box });
    draw();
  }
  function momentSheet(edit) {
    let v = edit ? edit.v : null;
    const pick = h('div', { class: 'mood-pick' }), drawP = () => pick.replaceChildren(...faces(v, n => { v = n; drawP(); }));
    const time = h('input', { type: 'time', value: edit ? edit.time : isToday ? nowTime() : '' }), note = h('input', { type: 'text', value: edit ? edit.note || '' : '', autocomplete: 'off', maxlength: '200', placeholder: 'Opcional, por exemplo: depois do exame' });
    drawP();
    sheet({
      title: edit ? 'Editar momento' : 'Juntar momento', onClose: () => { if (!gone) moodSheet(); },
      content: h('div', { class: 'stack' }, pick, h('label', { class: 'field' }, h('span', null, 'Hora'), time), h('label', { class: 'field' }, h('span', null, 'O que aconteceu?'), note)),
      actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
        if (!v) { toast('Escolhe uma cara.', 'warn'); return false; }
        if (!time.value && !(edit && !edit.time)) { toast('Escolhe a hora.', 'warn'); return false; }
        const m = { id: edit ? edit.id : uuid(), time: time.value, v, note: note.value.trim() };
        lastTap = null;
        await changeMoods(l => [...l.filter(x => x.id !== m.id), m]);
      } }, edit && { label: 'Apagar', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este momento?', text: `${moodLabel(edit.v)}${edit.time ? `, às ${edit.time}` : ''}.`, ok: 'Apagar', danger: true })) return false;
        await changeMoods(l => l.filter(x => x.id !== edit.id));
      } }].filter(Boolean)
    });
  }
  drawMood();

  // ---- cabeçalho
  const dayTitle = h('div', { class: 'day-title' }), trailBox = h('div', { style: { display: 'contents' } });
  const drawTitle = async () => {
    const events = await all('events'), t = titles(date, settings, events);
    dayTitle.replaceChildren(h('strong', null, t.main), ...[t.paused, t.sub].filter(Boolean).map(x => h('span', null, x)));
    trailBox.replaceChildren(trail(date, settings, events));
  };
  await drawTitle();
  // Uma alta, um regresso ou adiar o início do tratamento mudam a contagem no cabeçalho.
  const onStart = e => { if (e.detail.store === 'events') getSettings().then(s => { settings.treatmentDate = s.treatmentDate; return gone || drawTitle(); }).catch(x => console.warn(x)); };
  window.addEventListener('db:change', onStart);
  const head = [h('header', { class: 'hero' },
    h('div', { class: 'hero-brand' }, h('img', { src: './icons/logo.svg', alt: '', width: 32, height: 32 }), h('b', null, 'MyHealthAdventure')),
    h('div', { class: 'day-head' },
      h('button', { type: 'button', 'aria-label': 'Dia anterior', html: icons.left, onClick: () => go(addDays(date, -1)) }),
      h('div', { class: 'date' }, (isToday ? 'Hoje, ' : '') + fmtDate(date)),
      h('button', { type: 'button', 'aria-label': 'Dia seguinte', html: icons.right, disabled: isToday, onClick: () => go(addDays(date, 1)) })),
    dayTitle, trailBox, moodBox)
  ];

  // ---- foto e backup
  const status = h('div', { class: 'status' });
  const drawStatus = async () => {
    const n = (await byDate('photos', date)).filter(p => p.kind === 'diaria').length;
    const b = await backupStatus();
    status.replaceChildren(
      h('a', { href: n || !isToday ? '#foto/' + date : '#foto', id: 'st-foto' }, ico('camera'), h('div', null, h('b', null, 'Foto do dia'), h('span', null, n ? plural(n, 'foto', 'fotos') : isToday ? 'Por fazer' : 'Adicionar'))),
      h('a', { href: '#backup', id: 'st-backup', class: b.warn ? 'warn' : '' }, ico('backup'), h('div', null, h('b', null, 'Backup'), h('span', null, b.text))));
    late.hidden = !b.late;
  };
  const late = h('div', { class: 'note warn stack-s', id: 'late', hidden: true }, h('p', null, 'Há mais de 2 dias que o envio automático não chega ao Drive.'),
    h('button', { type: 'button', class: 'btn btn-block', onClick: () => runBackup({}, drawStatus) }, 'Fazer backup manual'));
  const onAuto = () => { if (!gone) drawStatus(); };
  window.addEventListener('auto:state', onAuto);

  // ---- visitas de hoje, pela última cópia guardada
  const guests = h('div', { class: 'status', hidden: true });
  const drawGuests = async () => {
    const v = await getVisits(), l = v.marcacoes || [], who = l.filter(m => m.dia === date && m.estado === 'ok').sort(byTime), wait = l.filter(m => m.estado === 'pedido' && m.dia >= date).length;
    if (gone) return;
    guests.hidden = !isToday || !(who.length || wait);
    guests.replaceChildren(h('a', { href: '#visitas', id: 'st-visitas', style: { gridColumn: '1 / -1' } }, ico('people'), h('div', null, h('b', null, 'Visitas'),
      who.length ? h('span', null, 'Hoje: ' + who.map(m => `${m.nome}${m.n > 1 ? ` (${m.n})` : ''}, ${m.hora} às ${m.ate}`).join('; ')) : null,
      wait ? h('span', null, plural(wait, 'pedido por aprovar', 'pedidos por aprovar')) : null)));
  };
  window.addEventListener('visitas:state', drawGuests);
  drawGuests();

  // ---- ementa: o retângulo deste dia na folha da semana. Aparece depois do resto, para não atrasar o ecrã.
  const menuBox = h('div', { id: 'menu-today', hidden: true });
  const drawMenu = async () => {
    const el = await dayMenuCard(date, urls, null, 'Ementa');
    if (gone || !el) return;
    menuBox.replaceChildren(el); menuBox.hidden = false;
  };

  // ---- sintomas
  const pad = (key, val, onPick, last) => h('div', { class: 'pad', role: 'group', 'aria-label': key },
    Array.from({ length: 11 }, (_, n) => h('button', { type: 'button', 'aria-pressed': String(val === n), 'aria-label': `${key} ${n}`, onClick: safely(() => onPick(n)) }, n)),
    last || h('button', { type: 'button', class: 'clear', disabled: val == null, onClick: safely(() => onPick(null)) }, 'Limpar'));
  const ends = s => h('div', { class: 'ends' }, h('span', null, `0  ${s[2]}`), h('span', null, `10  ${s[3]}`));
  const seg = (label, opts, val, onPick) => h('div', { class: 'seg', role: 'group', 'aria-label': label },
    opts.map(([v, l]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(val === v), onClick: safely(() => onPick(val === v ? null : v)) }, l)));

  // ---- dor. Hoje, cada número tocado regista uma mudança, com a hora; o anterior fica guardado.
  let lastPain = null;
  const changePains = async fn => { await change(d => setPains(d, fn(painsOf(d)))); drawSymptoms(); if (day.badDay) drawBad(); };
  /** Devolve false se abriu um painel em vez de registar. */
  const tapPain = async v => {
    const l = painsOf(day);
    if (!isToday) { // num dia anterior não há hora certa: um só valor, sem hora, ou o painel para a escolher
      if (l.some(m => m.time)) { painSheet(null, v); return false; }
      await changePains(x => x.length ? [{ ...x[0], v }] : [{ id: uuid(), time: '', v, note: '' }]);
      return true;
    }
    if (v === day.symptoms.dor) { painList(); return false; } // o mesmo número: ver, corrigir ou apagar
    if (!lastPain || Date.now() - lastPain.at >= FIX) lastPain = { id: uuid(), at: Date.now() }; // logo a seguir corrige o toque
    const { id } = lastPain, time = nowTime();
    await changePains(x => x.some(m => m.id === id) ? x.map(m => m.id === id ? { ...m, v } : m) : [...x, { id, time, v, note: '' }]);
    return true;
  };
  const painMore = () => h('button', { type: 'button', class: 'clear', 'aria-label': 'Ver e corrigir a dor deste dia', onClick: () => painList() }, 'Ver');
  const painLog = () => {
    const l = painsOf(day);
    return l.length < 2 ? null : h('div', { class: 'pain-log', role: 'group', 'aria-label': 'Dor ao longo do dia' }, l.map(m =>
      h('button', { type: 'button', 'aria-label': `Dor ${m.v}${m.time ? ` às ${m.time}` : ', sem hora'}. Ver e corrigir`, onClick: () => painList() }, h('b', null, m.v), m.time || 'antes')));
  };
  const logEnd = box => { const x = box.querySelector('.pain-log'); if (x) x.scrollLeft = x.scrollWidth; };
  function painList() {
    const l = painsOf(day);
    const s = sheet({
      title: isToday ? 'Dor de hoje' : 'Dor, ' + fmtDate(date),
      content: h('div', { class: 'stack' },
        l.length ? h('div', { class: 'list', id: 'pain-list' }, l.map(m => h('button', { type: 'button', onClick: () => { s.close(); painSheet(m); } }, h('b', { class: 'pain-v' }, m.v),
          h('span', { class: 'grow' }, m.note || h('span', { class: 'muted' }, 'Sem nota')), h('span', { class: 'muted' }, m.time || 'Sem hora')))) : h('p', { class: 'muted' }, 'Ainda sem registos de dor neste dia.'),
        l.length ? h('p', { class: 'small muted' }, 'Toca numa linha para mudar o valor ou a hora, juntar uma nota ou apagar.') : null,
        h('button', { type: 'button', class: 'btn btn-block', id: 'pain-add', onClick: () => { s.close(); painSheet(); } }, ico('plus'), 'Juntar outra hora'))
    });
  }
  function painSheet(edit, start = null) {
    let v = edit ? edit.v : start;
    const pick = h('div'), drawP = () => pick.replaceChildren(pad('Dor', v, n => { v = n; drawP(); }, h('span')), ends(SYMPTOMS[0]));
    const time = h('input', { type: 'time', value: edit ? edit.time : isToday ? nowTime() : '' }), note = h('input', { type: 'text', value: edit ? edit.note || '' : '', autocomplete: 'off', maxlength: '200', placeholder: 'Opcional, por exemplo: depois do medicamento' });
    drawP();
    sheet({
      title: edit ? 'Editar dor' : 'Juntar dor', onClose: () => { if (!gone) painList(); },
      content: h('div', { class: 'stack' }, pick, h('label', { class: 'field' }, h('span', null, 'Hora'), time), h('label', { class: 'field' }, h('span', null, 'Nota'), note)),
      actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
        if (v == null) { toast('Escolhe um número.', 'warn'); return false; }
        if (!time.value && !(edit && !edit.time)) { toast('Escolhe a hora.', 'warn'); return false; }
        const m = { id: edit ? edit.id : uuid(), time: time.value, v, note: note.value.trim() };
        lastPain = null;
        await changePains(l => [...l.filter(x => x.id !== m.id), m]);
      } }, edit && { label: 'Apagar', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar este registo de dor?', text: `Dor ${edit.v}${edit.time ? `, às ${edit.time}` : ''}.`, ok: 'Apagar', danger: true })) return false;
        lastPain = null;
        await changePains(l => l.filter(x => x.id !== edit.id));
      } }].filter(Boolean)
    });
  }

  let openSym = null;
  const symBox = h('div');
  const drawSymptoms = () => {
    symBox.replaceChildren(...SYMPTOMS.map(s => {
      const [k, label] = s, v = day.symptoms[k] ?? null;
      return h('div', { class: 'sym', dataset: { sym: k } },
        h('button', { type: 'button', class: 'sym-row', 'aria-expanded': String(openSym === k), onClick: () => { openSym = openSym === k ? null : k; drawSymptoms(); } },
          h('span', { class: 'sym-l' }, label), v == null ? null : h('i', { class: 'meter', 'aria-hidden': 'true' }, h('i', { style: { width: v * 10 + '%' } })),
          h('span', { class: 'val' + (v == null ? ' none' : '') }, v == null ? 'Por preencher' : `${v} em 10`)),
        k === 'dor' ? painLog() : null,
        openSym === k ? [pad(label, v, async n => {
          if (k !== 'dor') await setSym(k, n); else if (!await tapPain(n)) return;
          // Seguir para o próximo por preencher: sete toques bastam para o registo completo.
          const i = SYMPTOMS.findIndex(x => x[0] === k);
          const next = SYMPTOMS.slice(i + 1).find(x => day.symptoms[x[0]] == null);
          openSym = n == null ? k : next ? next[0] : null;
          drawSymptoms();
        }, k === 'dor' ? painMore() : null), ends(s)] : null);
    }));
    logEnd(symBox);
  };
  const transitBox = h('div', { class: 'stack-s', style: { paddingTop: '14px' } });
  const drawTransit = () => transitBox.replaceChildren(h('div', { class: 'label' }, 'Trânsito intestinal'),
    seg('Trânsito intestinal', TRANSIT, day.symptoms.transito, async v => { await setSym('transito', v); drawTransit(); }));

  // ---- medições
  const lastOf = type => measures.filter(m => m.type === type).sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.updatedAt - b.updatedAt).pop();
  const tile = type => {
    const m = lastOf(type), d = MEASURES[type];
    const high = type === 'temp' && m && m.value >= settings.feverLimit;
    return h('button', { type: 'button', class: 'tile' + (high ? ' high' : ''), dataset: { m: type }, onClick: () => measureSheet(type) },
      h('span', null, d.label + (m ? ` às ${m.time}` : '')), h('b', { class: m ? '' : 'none' }, m ? fmtMeasure(m) : 'Registar'));
  };
  const tiles = h('div', { class: 'tiles' });
  const drawMeasures = () => tiles.replaceChildren(...(day.badDay && !showAll ? ['temp'] : Object.keys(MEASURES)).map(tile));
  const feverNote = () => h('p', { class: 'small muted' }, FEVER_NOTE);

  function measureSheet(type, edit) {
    const d = MEASURES[type], bp = type === 'tensao';
    const inp = (ph, aria, v) => h('input', { class: 'input big-num', inputmode: 'decimal', autocomplete: 'off', placeholder: ph, 'aria-label': aria, value: v ?? '', enterkeyhint: 'done' });
    const a = inp(bp ? '120' : d.ex, bp ? 'Máxima' : d.label, edit && fmtNum(edit.value));
    const b = bp ? inp('75', 'Mínima', edit && fmtNum(edit.value2)) : null;
    const time = h('input', { type: 'time', value: edit ? edit.time : nowTime(), 'aria-label': 'Hora' });
    const note = h('input', { type: 'text', value: edit ? edit.note || '' : '', autocomplete: 'off', placeholder: 'Opcional' });
    const err = h('p', { class: 'note warn', hidden: true, role: 'alert' });
    const others = edit ? [] : measures.filter(m => m.type === type).sort((x, y) => y.time.localeCompare(x.time));
    const s = sheet({
      title: edit ? `Editar ${d.label.toLowerCase()}` : d.label,
      content: h('div', { class: 'stack' },
        bp ? h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Máxima'), a), h('label', { class: 'field' }, h('span', null, 'Mínima'), b))
          : h('label', { class: 'field' }, h('span', null, `Valor em ${d.unit}`), a),
        err,
        h('label', { class: 'field' }, h('span', null, 'Hora'), time),
        h('label', { class: 'field' }, h('span', null, 'Nota'), note),
        type === 'temp' ? feverNote() : null,
        others.length ? h('div', { class: 'stack-s' }, h('div', { class: 'label' }, 'Já registado neste dia'),
          h('div', { class: 'list' }, others.map(m => h('button', { type: 'button', onClick: () => { s.close(); measureSheet(type, m); } }, h('span', { class: 'grow' }, fmtMeasure(m)), h('span', { class: 'muted' }, m.time))))) : null),
      actions: [
        {
          label: 'Guardar', kind: 'primary', onClick: async () => {
            const v = parseNum(a.value), v2 = bp ? parseNum(b.value) : null;
            if (v == null || (bp && v2 == null)) { err.textContent = 'Escreve um número, por exemplo ' + (bp ? '120 e 75.' : d.ex + '.'); err.hidden = false; a.focus(); return false; }
            let lastW = null;
            if (type === 'peso') lastW = (await all('measures')).filter(m => m.type === 'peso' && m.date <= date && (!edit || m.id !== edit.id)).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time)).pop()?.value ?? null;
            const q = doubt(type, v, v2, lastW);
            if (q && !await confirmSheet({ title: 'Confirma o valor', text: q, ok: 'Está certo, guardar', cancel: 'Corrigir' })) return false;
            const fever = type === 'temp' && v >= settings.feverLimit;
            const when = `${isToday ? 'hoje' : fmtDate(date, 'short')} às ${time.value || nowTime()}`;
            try {
              await put('measures', { ...(edit || { id: uuid(), date }), time: time.value || nowTime(), type, value: v, value2: v2, note: note.value.trim() });
            } catch (e) { if (fever) await feverAlarm(v, settings, when); throw e; } // o aviso não depende de a escrita correr bem
            if (fever) feverAlarm(v, settings, when); else toast('Guardado', 'ok');
            measures = await byDate('measures', date); drawMeasures();
          }
        },
        edit && {
          label: 'Apagar', kind: 'danger', onClick: async () => {
            if (!await confirmSheet({ title: 'Apagar esta medição?', text: `${d.label}: ${fmtMeasure(edit)}, às ${edit.time}.`, ok: 'Apagar', danger: true })) return false;
            await del('measures', edit.id); measures = await byDate('measures', date); drawMeasures();
          }
        }].filter(Boolean)
    });
    if (!edit) a.focus();
  }

  // ---- alimentação
  const mealBox = h('div'), fluidBox = h('div', { class: 'stack-s' });
  const drawMeals = async () => {
    const rows = [];
    for (const m of [...day.meals].sort((x, y) => (x.time || '').localeCompare(y.time || ''))) {
      const ph = m.photoId ? await get('photos', m.photoId) : null;
      rows.push(h('button', { type: 'button', class: 'meal', onClick: () => mealSheet(m) },
        ph && ph.blob ? h('img', { src: url(ph.blob), alt: '' }) : null,
        h('span', { class: 'grow' }, h('b', null, m.type), h('span', { class: 'muted small', style: { display: 'block' } },
          [m.time, m.tolerated === true ? 'tolerou bem' : m.tolerated === false ? 'não tolerou' : null, m.note].filter(Boolean).join(', '))),
        h('b', null, amountLabel(m.amount))));
    }
    mealBox.replaceChildren(...rows);
  };
  function mealSheet(edit) {
    const hr = +nowTime().slice(0, 2);
    const guess = hr < 11 ? 0 : hr < 15 ? 1 : hr < 18 ? 2 : hr < 22 ? 3 : 4;
    const m = edit ? { ...edit } : { id: uuid(), time: nowTime(), type: MEAL_TYPES[guess], amount: null, tolerated: null, note: '', photoId: null };
    let picked = null, pickedUrl = null;
    const type = h('select', { value: m.type }, [...new Set([...MEAL_TYPES, m.type])].map(x => h('option', { value: x }, x)));
    const time = h('input', { type: 'time', value: m.time || '' });
    const note = h('input', { type: 'text', value: m.note || '', placeholder: 'Opcional', autocomplete: 'off' });
    const amt = h('div'), tol = h('div'), pic = h('div', { class: 'stack-s' });
    const drawA = () => amt.replaceChildren(seg('Quantidade', AMOUNTS, m.amount, v => { m.amount = v; drawA(); }));
    const drawT = () => tol.replaceChildren(seg('Tolerância', [[true, 'Sim'], [false, 'Não']], m.tolerated, v => { m.tolerated = v; drawT(); }));
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: safely(async () => {
      if (!file.files[0]) return;
      picked = await resizeImage(file.files[0]); pickedUrl = url(picked.blob); drawP();
    }) });
    const drawP = async () => {
      const cur = !picked && m.photoId ? await get('photos', m.photoId) : null;
      const src = pickedUrl || (cur && cur.blob && url(cur.blob));
      pic.replaceChildren(src ? h('img', { class: 'view-img', src, alt: 'Fotografia da refeição', style: { maxHeight: '220px' } }) : '',
        h('button', { type: 'button', class: 'btn btn-block', onClick: () => file.click() }, ico('camera'), src ? 'Trocar foto' : 'Juntar foto (opcional)'), file);
    };
    drawA(); drawT(); drawP();
    sheet({
      title: edit ? 'Editar refeição' : 'Refeição',
      content: h('div', { class: 'stack' },
        h('div', { class: 'stack-s' }, h('div', { class: 'label' }, 'Quanto comeste?'), amt),
        h('div', { class: 'stack-s' }, h('div', { class: 'label' }, 'Caiu bem?'), tol),
        h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Refeição'), type), h('label', { class: 'field' }, h('span', null, 'Hora'), time)),
        h('label', { class: 'field' }, h('span', null, 'Nota'), note), pic),
      actions: [{
        label: 'Guardar', kind: 'primary', onClick: async () => {
          if (!m.amount) { toast('Escolhe quanto comeste: nada, metade ou tudo.', 'warn'); return false; }
          Object.assign(m, { type: type.value, time: time.value || nowTime(), note: note.value.trim() });
          if (picked) { const p = await put('photos', { id: uuid(), date, time: m.time, kind: 'refeicao', ...picked, backedUp: false, eyes: null }); m.photoId = p.id; picked = null; }
          await change(d => { const i = d.meals.findIndex(x => x.id === m.id); i < 0 ? d.meals.push(m) : (d.meals[i] = m); });
          await drawMeals(); if (day.badDay) drawBad();
        }
      }, edit && {
        label: 'Apagar', kind: 'danger', onClick: async () => {
          if (!await confirmSheet({ title: 'Apagar esta refeição?', text: m.photoId ? 'A fotografia da refeição também é apagada.' : 'O registo desta refeição desaparece.', ok: 'Apagar', danger: true })) return false;
          await change(d => { d.meals = d.meals.filter(x => x.id !== edit.id); });
          if (edit.photoId) await del('photos', edit.photoId);
          await drawMeals(); if (day.badDay) drawBad();
        }
      }].filter(Boolean)
    });
  }
  const drawFluids = () => {
    const addMl = n => safely(async () => { await change(d => { d.fluidsMl = Math.max(0, (d.fluidsMl || 0) + n); }); drawFluids(); });
    fluidBox.replaceChildren(
      h('div', { class: 'row' }, h('div', { class: 'label grow' }, 'Líquidos'),
        h('div', { class: 'fluid', id: 'fluids' }, day.fluidsMl == null ? h('span', { class: 'muted' }, 'Por preencher') : [h('b', null, fmtNum(day.fluidsMl)), ' ml'])),
      h('div', { class: 'seg' }, [100, 200, 330, 500].map(n => h('button', { type: 'button', class: 'chip', 'aria-label': `Juntar ${n} ml`, onClick: addMl(n) }, '+' + n))),
      h('button', { type: 'button', class: 'btn-text', style: { alignSelf: 'flex-start', padding: '0' }, onClick: fluidSheet }, 'Corrigir o total'));
  };
  function fluidSheet() {
    const i = h('input', { class: 'input big-num', inputmode: 'numeric', value: day.fluidsMl ?? '', 'aria-label': 'Total de líquidos em ml' });
    sheet({
      title: 'Total de líquidos', content: h('label', { class: 'field' }, h('span', null, 'Total deste dia, em ml'), i, h('span', { class: 'hint' }, 'Deixa vazio para ficar por preencher.')),
      actions: [{ label: 'Guardar', kind: 'primary', onClick: async () => {
        const v = i.value.trim() ? parseNum(i.value) : null;
        if (i.value.trim() && (v == null || v < 0)) { toast('Escreve um número em ml.', 'warn'); return false; }
        if (v > 6000 && !await confirmSheet({ title: 'Confirma o valor', text: `${fmtNum(v)} ml num dia está fora do que é habitual.`, ok: 'Está certo, guardar', cancel: 'Corrigir' })) return false;
        await change(d => { d.fluidsMl = v; }); drawFluids();
      } }]
    });
  }

  // ---- notas
  const noteBox = h('div', { id: 'notes' });
  const drawNotes = () => noteBox.replaceChildren(...dayNotes(day).map(n => h('button', { type: 'button', class: 'meal note-row', onClick: () => noteSheet(n) },
    h('span', { class: 'muted small' }, n.time || 'Sem hora'), h('span', { class: 'grow' }, n.text.trim()))));
  function noteSheet(edit) {
    const old = edit && edit.id === OLD_NOTE, id = edit ? edit.id : uuid();
    const text = h('textarea', { placeholder: 'O que quiseres lembrar ou contar ao médico', value: edit ? edit.text : '', rows: 5, 'aria-label': 'Nota' });
    const time = h('input', { type: 'time', value: edit ? edit.time : nowTime() }), start = { text: text.value, time: time.value };
    let removed = false;
    const write = n => change(d => {
      if (old) { d.note = n ? n.text : ''; return; }
      d.notes = d.notes.filter(x => x.id !== id);
      if (n) d.notes.push({ id, ...n });
    });
    // Grava enquanto se escreve, para nada se perder se a app fechar. Um texto vazio só apaga ao concluir.
    const save = async () => { if (!removed && text.value.trim()) await write({ text: text.value, time: time.value || start.time }); };
    const auto = autosaver(save);
    const remove = async () => { removed = true; try { await auto.flush(); await write(null); } catch (e) { removed = false; throw e; } };
    const sure = () => confirmSheet({ title: 'Apagar esta nota?', text: 'O texto desta nota desaparece.', ok: 'Apagar', danger: true });
    text.addEventListener('input', auto.touch); time.addEventListener('input', auto.touch);
    sheet({
      title: edit ? 'Editar nota' : 'Nova nota', closeLabel: null,
      content: h('div', { class: 'stack' }, h('div', { class: 'field' }, text), old ? null : h('label', { class: 'field' }, h('span', null, 'Hora'), time)),
      actions: [{
        label: 'Concluir', kind: 'primary', onClick: async () => {
          await auto.flush();
          if (text.value.trim()) return save(); // se a escrita falhar, o painel fica aberto com o texto
          if (!edit) return remove();
          if (await sure()) return remove();
          await write(start); text.value = start.text; return false;
        }
      }, {
        label: edit ? 'Apagar' : 'Cancelar', kind: edit ? 'danger' : '', onClick: async () => {
          if ((edit || text.value.trim()) && !await sure()) return false;
          await remove();
        }
      }],
      onClose: async () => { await auto.stop(); drawNotes(); }
    });
    if (!edit) text.focus();
  }
  const onHide = () => { if (document.hidden) stopRec && stopRec(); };
  document.addEventListener('visibilitychange', onHide);

  const audioBox = h('div', { class: 'stack-s' }), recBox = h('div');
  let stopRec = null, gone = false;
  const drawAudio = async () => {
    const list = (await byDate('audio', date)).sort((a, b) => a.time.localeCompare(b.time));
    audioBox.replaceChildren(...list.map(a => h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('div', { class: 'small muted' }, `Nota de voz às ${a.time}`), h('audio', { controls: true, preload: 'metadata', src: url(a.blob) })),
      h('button', { type: 'button', class: 'btn-text', 'aria-label': `Apagar nota de voz das ${a.time}`, onClick: safely(async () => {
        if (await confirmSheet({ title: 'Apagar esta nota de voz?', text: 'Não é possível recuperá-la, a não ser por um backup onde já esteja.', ok: 'Apagar', danger: true })) { await del('audio', a.id); await drawAudio(); }
      }) }, 'Apagar'))));
  };
  const drawRec = () => recBox.replaceChildren(h('button', { type: 'button', class: 'btn btn-block', id: 'rec', onClick: startRec }, ico('mic'), 'Gravar nota de voz'));
  async function startRec() {
    let stream;
    try {
      if (!window.MediaRecorder) throw new Error();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch { toast('Não foi possível usar o microfone. Podes escrever a nota, ou autorizar o microfone nas Definições do iPhone.', 'danger'); return; }
    if (gone) { stream.getTracks().forEach(x => x.stop()); return; }
    const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(m => MediaRecorder.isTypeSupported(m));
    let rec;
    try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined); }
    catch { stream.getTracks().forEach(x => x.stop()); toast('Este telemóvel não permitiu gravar. Podes escrever a nota.', 'danger'); return; }
    const chunks = [], time = nowTime(), t0 = Date.now(), clock = h('span', { class: 'grow' }, 'A gravar 0:00');
    const tick = setInterval(() => {
      const sec = Math.floor((Date.now() - t0) / 1000);
      clock.textContent = `A gravar ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      if (sec >= 300) stopRec && stopRec(); // 5 minutos por nota
    }, 500);
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    stopRec = () => { stopRec = null; if (rec.state !== 'inactive') rec.stop(); };
    rec.onstop = async () => {
      clearInterval(tick); stopRec = null; stream.getTracks().forEach(x => x.stop());
      const type = (rec.mimeType || mime || 'audio/mp4').split(';')[0], blob = new Blob(chunks, { type });
      if (blob.size) await safely(async () => { await put('audio', { id: uuid(), date, time, blob, mime: type, backedUp: false }); toast('Nota de voz guardada', 'ok'); })();
      else toast('A gravação ficou vazia e não foi guardada.', 'danger');
      if (!gone) { drawRec(); await drawAudio(); }
    };
    stream.getAudioTracks()[0].onended = () => stopRec && stopRec();
    rec.start(1000);
    recBox.replaceChildren(h('div', { class: 'rec' }, h('i'), clock, h('button', { type: 'button', class: 'btn btn-primary', id: 'rec-stop', onClick: () => stopRec && stopRec() }, 'Parar e guardar')));
  }

  // ---- dia mau
  let showAll = false;
  const badBox = h('section', { class: 'card stack', id: 'bad' });
  const drawBad = () => {
    const q = s => h('div', { dataset: { bad: s[0] } }, h('div', { class: 'label', style: { marginBottom: '8px' } }, s[1]), pad(s[1], day.symptoms[s[0]] ?? null, async n => { if (s[0] === 'dor') return void await tapPain(n); await setSym(s[0], n); drawBad(); drawSymptoms(); }, s[0] === 'dor' ? painMore() : null), s[0] === 'dor' ? painLog() : null, ends(s));
    const whole = day.meals.find(m => m.id === 'dia-' + date);
    badBox.replaceChildren(q(SYMPTOMS[0]), q(SYMPTOMS[1]), h('div', { class: 'stack-s', dataset: { bad: 'comeste' } }, h('div', { class: 'label' }, 'Comeste?'),
      seg('Comeste?', AMOUNTS, whole ? whole.amount : null, async v => {
        await change(d => {
          const i = d.meals.findIndex(m => m.id === 'dia-' + date);
          if (v == null) { if (i >= 0) d.meals.splice(i, 1); }
          else if (i >= 0) d.meals[i] = { ...d.meals[i], amount: v };
          else d.meals.push({ id: 'dia-' + date, time: nowTime(), type: WHOLE_DAY, amount: v, tolerated: null, note: '', photoId: null });
        });
        drawBad(); drawMeals();
      })));
    logEnd(badBox);
  };
  const badBtn = h('button', { type: 'button', class: 'btn btn-block', id: 'badday', onClick: safely(async () => { await change(d => { d.badDay = !d.badDay; }); showAll = false; layout(); }) });
  const moreBtn = h('button', { type: 'button', class: 'btn btn-block', onClick: () => { showAll = true; layout(); } }, 'Mostrar o registo completo');
  const symCard = h('section', { class: 'card' }, h('h2', null, 'Sintomas'), symBox, transitBox);
  const mealCard = h('section', { class: 'card stack' }, h('h2', null, 'Alimentação'), mealBox,
    h('button', { type: 'button', class: 'btn btn-block', id: 'add-meal', onClick: () => mealSheet() }, ico('plus'), 'Juntar refeição'), fluidBox);
  const measCard = h('section', { class: 'card stack-s' }, h('h2', null, 'Medições'), tiles, feverNote());
  const noteCard = h('section', { class: 'card stack' }, h('h2', null, 'Notas'), noteBox,
    h('button', { type: 'button', class: 'btn btn-block', id: 'add-note', onClick: () => noteSheet() }, ico('plus'), 'Juntar nota'), recBox, audioBox);
  const exams = dayCard(date), examBox = exams.el;
  const leave = dayLeaveCard(date), leaveBox = leave.el, marks = isToday ? plansCard() : null;
  const body = h('div', { class: 'stack' });
  const layout = () => {
    const bad = day.badDay;
    badBtn.textContent = bad ? 'Já não é um dia mau' : 'Dia mau: registar só o essencial';
    if (bad) drawBad();
    drawMeasures();
    // Reordenar por append mantém os nós vivos: uma gravação em curso não se perde.
    body.replaceChildren(...(bad ? [badBox, measCard, leaveBox, examBox, noteCard, ...(showAll ? [symCard, mealCard] : [moreBtn]), badBtn] : [badBtn, symCard, measCard, mealCard, leaveBox, examBox, noteCard]));
  };

  drawSymptoms(); drawTransit(); drawFluids(); drawNotes(); drawRec();
  await Promise.all([drawMeals(), drawAudio(), drawStatus()]);
  layout();
  root.append(...head, h('div', { class: 'stack' }, marks && marks.el, status, leave.top, guests, menuBox, late, body));

  drawMenu().catch(e => console.warn('ementa', e));

  return () => {
    gone = true;
    window.removeEventListener('auto:state', onAuto);
    window.removeEventListener('db:change', onStart);
    window.removeEventListener('visitas:state', drawGuests);
    document.removeEventListener('visibilitychange', onHide);
    stopRec && stopRec();
    exams.stop();
    leave.stop();
    marks && marks.stop();
    releaseUrls(urls);
  };
}
