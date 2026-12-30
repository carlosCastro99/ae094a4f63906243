// Visitas: aprovar pedidos, abrir horários semana a semana, reservar lugares e dar um link a cada pessoa. Quem visita usa uma página à parte, servida pelo script do Google.
import { getVisits, visits, linkOf, active, byTime, hasEntry, hasMood, shareMood, hasEnglish, hasHours, hasSpecial, hasReason, entryCode } from '../core/visitas.js';
import { getAuto } from '../core/auto.js';
import { h, toast, sheet, confirmSheet, diffDays, today, nowTime, addDays, fmtDate, plural, errorText } from '../core/util.js';
import { copyText } from '../core/errlog.js';
import { readEntryCode } from '../core/qr.js';
import { icons } from '../core/icons.js';

const STATE = { ok: 'Aprovada', pedido: 'Ficou por aprovar', desmarcada: 'Desmarcada pela pessoa' };
const MAX_WEEKS = 8; // semanas para a frente
const people = n => plural(n, 'pessoa', 'pessoas');
const chev = () => h('span', { class: 'chev', html: icons.right });
const box = on => h('input', { type: 'checkbox', checked: on, style: { width: '24px', height: '24px', flex: 'none', accentColor: 'var(--accent)' } });
const tick = (input, label) => h('label', { class: 'row' }, input, h('b', { class: 'grow' }, label));
const monday = d => addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
const clash = (a, b) => a.dia === b.dia && a.de < b.ate && a.ate > b.de;
/** O horário já acabou. O que está a decorrer ainda conta, como na página das visitas. */
const over = x => x.dia < today() || (x.dia === today() && x.ate <= nowTime());
const slotOf = m => ({ dia: m.dia, de: m.hora, ate: m.ate });
const slotKey = x => x.dia + x.de + x.ate;
/** 'Chegada prevista: Ana às 11:30, Rui às 13:00', ou '' se ninguém a indicou. */
const arrivals = m => { const l = (m.pessoas || []).filter(p => p.chegada); return l.length ? 'Chegada prevista: ' + (m.n > 1 ? l.map(p => `${p.nome} às ${p.chegada}`).join(', ') : l[0].chegada) : ''; };
/** Horas sugeridas pelo dono: 'das 16:00 às 17:00', ou só 'às 16:00'. */
const hint = s => s.ate ? `das ${s.de} às ${s.ate}` : `às ${s.de}`;
/** Uma linha por dia, com o dia à esquerda como no calendário. */
const dayRow = (d, content, month) => h('div', { class: 'day-r' + (d === today() ? ' now' : ''), role: 'group', 'aria-label': fmtDate(d) },
  h('div', { class: 'day-n', 'aria-hidden': 'true' }, h('span', null, fmtDate(d).slice(0, 3)), h('b', null, Number(d.slice(8))), month ? h('span', null, fmtDate(d, 'medium').split(' ')[2].slice(0, 3)) : null), h('div', { class: 'grow' }, content));
const dayLabel = d => d === today() ? 'Hoje' : d === addDays(today(), 1) ? 'Amanhã' : fmtDate(d);

export async function render(root, [param] = []) {
  let v = await getVisits();
  if (v.config && !v.convidados) v = { id: 'visitas' }; // cópia de uma versão anterior
  let gone = false, problem = '', old = false, dirty = false, week = monday(today()), draft = null, calWeek = null, detail = null, part = null, tab = ['pedidos', 'marcacoes', 'gestao'].includes(param) ? param : null;
  const note = h('div', { id: 'vis-note', role: 'status' }), tabs = h('div', { class: 'seg', id: 'vis-tabs', role: 'group', 'aria-label': 'Visitas' }), ask = h('section', { class: 'card stack', id: 'vis-ask' }), list = h('section', { class: 'card stack', id: 'vis-list' }), link = h('section', { class: 'card stack', id: 'vis-link' }),
    agenda = h('section', { class: 'card stack', id: 'vis-week' }), entry = h('section', { class: 'card stack', id: 'vis-entry' }), conf = h('section', { class: 'card stack', id: 'vis-conf' }), moodCard = h('section', { class: 'card stack', id: 'vis-mood' }), help = h('section', { class: 'card stack-s', id: 'vis-help' }),
    menu = h('div', { class: 'list', id: 'vis-menu' }), back = h('button', { type: 'button', class: 'btn-text back-t', id: 'vis-back', onClick: () => { part = null; show(); scrollTo(0, menuAt); } }, h('span', { html: icons.left }), 'Gestão');
  let menuAt = 0; // onde a Gestão estava, para voltar ao mesmo sítio
  const { url, secret } = await getAuto();

  const btn = (label, fn, kind = '', id) => {
    const b = h('button', { type: 'button', class: 'btn ' + kind, id, onClick: async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { console.warn(e); toast(e.message || String(e), 'danger'); }
      b.disabled = false;
    } }, label);
    return b;
  };
  const act = async (acao, msg, done) => { v = await visits(acao, msg); problem = ''; old = false; if (detail) { detail.close(); detail = null; } if (done) toast(done, 'ok'); draw(); };

  // ---- separadores: abre nos pedidos, se houver algum à espera
  const pending = () => (v.marcacoes || []).filter(m => m.estado === 'pedido' && m.dia >= today()).sort(byTime);
  const TABS = [['pedidos', 'Pedidos'], ['marcacoes', 'Marcações'], ['gestao', 'Gestão']];
  const show = () => {
    const ready = !!v.config && !old, cur = tab || (pending().length ? 'pedidos' : 'marcacoes'), n = pending().length;
    tabs.hidden = !ready;
    tabs.replaceChildren(...TABS.map(([k, l]) => h('button', { type: 'button', class: 'chip', id: 'vis-tab-' + k, 'aria-pressed': String(k === cur), onClick: () => { tab = k; part = null; show(); scrollTo(0, 0); } }, k === 'pedidos' && n ? `${l} (${n})` : l)));
    ask.hidden = !ready || cur !== 'pedidos'; list.hidden = !ready || cur !== 'marcacoes';
    // A Gestão mostra a semana e um menu; pessoas, QR code e regras abrem cada um no seu ecrã.
    const at = !ready || cur !== 'gestao' ? '' : part || 'semana';
    for (const [s, k] of [[agenda, 'semana'], [menu, 'semana'], [link, 'pessoas'], [entry, 'entrada'], [conf, 'regras'], [moodCard, 'mood']]) s.hidden = at !== k;
    back.hidden = !at || at === 'semana';
    if (ready) menu.replaceChildren(...[['pessoas', 'Pessoas e links', v.convidados.length ? plural(v.convidados.length, 'pessoa', 'pessoas') : 'Ainda sem pessoas'],
      ...(hasEntry(v) ? [['entrada', 'QR code de entrada', v.qr ? 'Guardado' : 'Por juntar']] : []),
      ['regras', 'Horário habitual e regras', v.config.janelas.map(j => `${j.de} às ${j.ate}`).join(', ')],
      ['mood', 'Mood do dia', v.config.mood ? 'As visitas veem' : 'As visitas não veem']].map(([k, t, sub]) =>
      h('button', { type: 'button', id: 'vis-go-' + k, onClick: () => { menuAt = scrollY; part = k; show(); scrollTo(0, 0); } }, h('span', { class: 'grow' }, h('b', null, t), h('span', { class: 'small muted sub' }, sub)), chev())));
  };

  // ---- pedidos e marcações
  /** Cancela uma visita, ou recusa um pedido, de quem tem link. A justificação vai na mensagem e aparece no link. */
  function cancel(m) {
    const refuse = m.estado === 'pedido', g = guestOf(m), en = g.lingua === 'en';
    const why = h('textarea', { id: 'vis-why', maxlength: '300', rows: '3', placeholder: 'Opcional', lang: en ? 'en' : 'pt-PT' });
    sheet({ title: refuse ? 'Recusar pedido' : 'Cancelar visita', closeLabel: 'Voltar', content: h('div', { class: 'stack' },
      h('p', null, `${m.nome} (${people(m.n)}), ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}. O lugar fica livre.`),
      h('label', { class: 'field' }, h('span', null, 'Justificação'), why, h('span', { class: 'hint' }, `${en ? `Escreve em inglês: ${g.nome} recebe a mensagem nessa língua. ` : ''}${hasReason(v) ? 'Vai na mensagem e aparece no link da pessoa.' : 'Vai na mensagem. Para aparecer também no link, atualiza o script do Google.'}`))),
    actions: [{ label: refuse ? 'Recusar pedido' : 'Cancelar visita', kind: 'danger', onClick: async () => {
      const motivo = why.value.trim(), url = await linkOf(g);
      try { await act('eliminar', { id: m.id, motivo }); } catch (e) { toast(e.message, 'danger'); return false; }
      sheet({ title: refuse ? 'Pedido recusado' : 'Visita cancelada', closeLabel: 'Agora não', content: h('p', null, `${g.nome} só vê a mudança se abrir o link. Envia-lhe uma mensagem a avisar.`),
        actions: [{ label: refuse ? 'Enviar resposta' : 'Enviar cancelamento', kind: 'primary', onClick: () => tellCancel(m, g, url, motivo) }] }); // fica aberto se desistir de partilhar
    } }] });
  }
  const tellCancel = (m, g, url, why) => {
    const refuse = m.estado === 'pedido';
    if (g.lingua === 'en') {
      const day = new Date(m.dia + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      return send(`Hello, ${g.nome}. ${refuse ? 'Your request to visit' : 'Your visit'} on ${day}, from ${m.hora} to ${m.ate}, ${refuse ? 'could not be accepted' : 'has been cancelled'}.${why ? `\nReason: ${why}` : ''}\nYou can choose another time in your link: ${url}`);
    }
    return send(`Olá, ${g.nome}. ${refuse ? 'O teu pedido de visita' : 'A tua visita'} de ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}, ${refuse ? 'não pôde ser aceite' : 'foi cancelada'}.${why ? `\nMotivo: ${why}` : ''}\nPodes escolher outra hora no teu link: ${url}`);
  };
  const remove = async m => {
    if (active(m) && m.dia >= today() && guestOf(m)) { cancel(m); return; }
    const refuse = m.estado === 'pedido', gone = !active(m) || m.dia < today();
    if (!await confirmSheet({ title: refuse ? 'Recusar este pedido?' : 'Eliminar esta marcação?', danger: true, ok: refuse ? 'Recusar' : 'Eliminar', cancel: 'Voltar',
      text: `${m.nome}, ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}. ${gone ? 'Só sai da tua lista.' : m.reserva ? 'O lugar fica livre.' : 'O lugar fica livre. A pessoa só vê a mudança se abrir o link dela: avisa-a tu também.'}` })) return;
    await act('eliminar', { id: m.id }, refuse ? 'Pedido recusado. Avisa a pessoa.' : gone || m.reserva ? 'Marcação eliminada' : 'Marcação eliminada. Avisa a pessoa.');
  };
  // ---- aprovar e avisar a pessoa
  const guestOf = m => v.convidados.find(x => x.id === m.convite);
  const send = async text => {
    if (!navigator.share) { toast(await copyText(text) ? 'Mensagem copiada' : 'Não foi possível copiar', 'ok'); return true; }
    try { await navigator.share({ text }); return true; } catch (e) { if (e.name !== 'AbortError') throw e; return false; }
  };
  const tell = async m => {
    const g = guestOf(m), url = await linkOf(g), rules = v.config.regras || v.config.regrasEn;
    if (g.lingua === 'en') {
      const day = new Date(m.dia + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      const what = [v.qr ? 'the QR code to get in' : '', rules ? 'the entry rules' : ''].filter(Boolean).join(' and ');
      await send(`Hello, ${g.nome}. Your visit is confirmed: ${day}, from ${m.hora} to ${m.ate}. ${m.sugestao ? `Please come ${m.sugestao.ate ? `from ${m.sugestao.de} to ${m.sugestao.ate}` : `at ${m.sugestao.de}`}. ` : ''}${what ? `Your link has ${what}` : 'See the details in your link'}: ${url}`);
      return;
    }
    const what = [v.qr ? 'o QR code para entrar' : '', rules ? 'as regras de entrada' : ''].filter(Boolean).join(' e ');
    await send(`Olá, ${g.nome}. A tua visita está confirmada: ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}. ${m.sugestao ? `Vem ${hint(m.sugestao)}. ` : ''}${what ? `No teu link tens ${what}` : 'Vê os detalhes no teu link'}: ${url}`);
  };
  /** As horas mudaram: uma mensagem para cada pessoa, na língua dela. */
  const tellChange = async m => {
    const g = guestOf(m), url = await linkOf(g), wait = m.estado === 'pedido';
    if (g.lingua === 'en') {
      const day = new Date(m.dia + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      await send(`Hello, ${g.nome}. The time of your visit on ${day} has changed: it is now from ${m.hora} to ${m.ate}.${wait ? ' Your request is still waiting for confirmation.' : ''} See it in your link: ${url}`);
    } else await send(`Olá, ${g.nome}. A hora da tua visita de ${fmtDate(m.dia)} mudou: passa a ser das ${m.hora} às ${m.ate}.${wait ? ' O teu pedido ainda está por confirmar.' : ''} Vê no teu link: ${url}`);
  };
  const offer = (id, title, text) => {
    const n = v.marcacoes.find(x => x.id === id);
    if (!n || !guestOf(n)) { toast(title, 'ok'); return; }
    sheet({ title, closeLabel: 'Agora não', content: h('p', null, `${guestOf(n).nome} ${text}`), actions: [{ label: 'Enviar confirmação', kind: 'primary', onClick: () => tell(n) }] });
  };
  /** Aprova, ou muda a hora sugerida de uma visita já aprovada. A sugestão é opcional. */
  async function approve(m) {
    const first = m.estado === 'pedido', done = () => offer(m.id, first ? 'Visita aprovada' : 'Hora sugerida guardada', first ? 'só vê a confirmação no link. Envia-lhe uma mensagem a avisar.' : 'só vê a mudança no link. Envia-lhe uma mensagem a avisar.');
    if (!hasSpecial(v)) { await act('mudar', { id: m.id, estado: 'ok' }); done(); return; }
    const time = (id, value) => h('input', { type: 'time', class: 'input', id, value: value || '' }), from = time('vis-sde', m.sugestao?.de), to = time('vis-sate', m.sugestao?.ate), same = others(m);
    sheet({ title: first ? 'Aprovar visita' : 'Hora sugerida', content: h('div', { class: 'stack' },
      h('p', null, `${m.nome} (${people(m.n)}), ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}.`),
      arrivals(m) ? h('p', { class: 'small' }, arrivals(m)) : null,
      same.length ? h('div', { class: 'note', id: 'vis-same' }, 'No mesmo horário:', same.map(x => h('div', null, h('b', null, x.nome), ` (${people(x.n)})`, x.sugestao ? `, ${hint(x.sugestao)}` : ', sem hora sugerida', x.estado === 'pedido' ? ', por aprovar' : ''))) : null,
      h('div', { class: 'stack-s' }, h('b', null, 'A que horas deve vir (opcional)'), h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Das'), from), h('label', { class: 'field' }, h('span', null, 'Às'), to)),
        h('p', { class: 'small muted' }, 'Aparece no link e na mensagem de confirmação. Podes indicar só o início.'),
        h('button', { type: 'button', class: 'btn-text', id: 'vis-sclear', onClick: () => { from.value = to.value = ''; } }, 'Limpar horas'))),
    actions: [{ label: first ? 'Aprovar' : 'Guardar', kind: 'primary', onClick: async () => {
      const de = from.value, ate = to.value;
      if (ate && !de) { toast('Falta a hora de início.', 'warn'); return false; }
      if (de && (de < m.hora || de >= m.ate || (ate && (ate <= de || ate > m.ate)))) { toast(`As horas têm de estar entre as ${m.hora} e as ${m.ate}, com o fim depois do início.`, 'warn'); return false; }
      try { await act('mudar', { id: m.id, estado: 'ok', sugestao: de ? { de, ate } : null }); } catch (e) { toast(e.message, 'danger'); return false; }
      done();
    } }] });
  }
  // Só se diz de quem é o link quando a marcação está em nome de outra pessoa.
  const via = m => { const g = v.convidados.find(x => x.id === m.convite); return g && !m.nome.toLowerCase().includes(g.nome.toLowerCase()) ? g.nome : ''; };
  /** Outras marcações no mesmo horário: em horários especiais, reservadas por ti, ou feitas antes de cada horário ser de uma só. */
  const others = m => active(m) && m.dia >= today() ? v.marcacoes.filter(x => x.id !== m.id && active(x) && clash({ dia: m.dia, de: m.hora, ate: m.ate }, { dia: x.dia, de: x.hora, ate: x.ate })) : [];
  const inSpecial = m => (v.especiais || []).some(x => clash(x, { dia: m.dia, de: m.hora, ate: m.ate }));
  const card = m => h('div', { class: 'stack-s visit', dataset: { visita: m.id } },
    h('div', null, h('b', null, m.nome), ` (${people(m.n).replace(' ', '\u00a0')})`), h('div', { class: active(m) ? '' : 'muted' }, h('div', null, dayLabel(m.dia)), h('div', null, `Das ${m.hora} às ${m.ate}`)),
    arrivals(m) ? h('div', { class: 'small' }, arrivals(m)) : null,
    via(m) ? h('div', { class: 'small muted' }, `Pelo link de ${via(m)}`) : null,
    m.sugestao ? h('div', { class: 'small' }, `Hora sugerida: ${hint(m.sugestao)}`) : null,
    others(m).length ? h('div', { class: 'note small' + (inSpecial(m) ? '' : ' warn') }, `No mesmo horário: ${others(m).map(x => x.nome + (x.sugestao ? `, ${hint(x.sugestao)}` : '') + (x.estado === 'pedido' ? ' (por aprovar)' : '')).join('; ')}`) : null,
    m.estado === 'pedido' ? null : h('div', { class: 'small muted' }, m.reserva && m.estado === 'ok' ? 'Reservada por ti' : STATE[m.estado]),
    m.estado === 'pedido' && m.dia >= today() ? h('div', { class: 'two' }, btn('Aprovar', () => approve(m), 'btn-primary'), btn('Recusar', () => remove(m)))
      : null,
    m.estado === 'ok' && m.dia >= today() && guestOf(m) ? btn('Enviar confirmação', () => tell(m), 'btn-primary btn-block') : null,
    m.estado === 'ok' && m.dia >= today() && hasSpecial(v) ? btn(m.sugestao ? 'Mudar hora sugerida' : 'Sugerir hora', () => approve(m), 'btn-block') : null,
    m.estado === 'pedido' && m.dia >= today() ? null : btn(active(m) && m.dia >= today() && guestOf(m) ? 'Cancelar visita' : 'Eliminar marcação', () => remove(m), 'btn-danger btn-block'));
  const openVisit = m => { detail = sheet({ title: m.estado === 'pedido' ? 'Pedido de visita' : 'Visita', content: card(m), onClose: () => { detail = null; } }); };
  /** Lista compacta: uma linha por visita. Os botões estão no painel que abre ao tocar. */
  const compact = l => [...new Set(l.map(m => m.dia))].map(d => dayRow(d, l.filter(m => m.dia === d).map(m => h('button', { type: 'button', class: 'slot-b', dataset: { visita: m.id }, onClick: () => openVisit(m) },
    h('span', { class: 'grow' }, h('b', { class: active(m) ? '' : 'muted' }, m.nome + (m.n > 1 && !(m.pessoas || []).length ? ` (${m.n})` : '')),
      h('span', { class: 'small muted sub' }, m.sugestao ? `Vem ${hint(m.sugestao)}` : `${m.hora} às ${m.ate}`), m.estado !== 'ok' ? h('span', { class: 'small muted sub' }, STATE[m.estado]) : null,
      others(m).length && !inSpecial(m) ? h('span', { class: 'small sub wait' }, `No mesmo horário: ${others(m).map(x => x.nome).join('; ')}`) : null), chev())), true));
  // ---- horários já passados: escondidos, salvo se o dono os quiser ver
  let hiding = null;
  const hide = () => { if (hiding === null) { hiding = true; try { hiding = localStorage.getItem('visitas-passados') !== 'ver'; } catch { /* sem memória */ } } return hiding; };
  const hideRow = id => {
    const b = box(hide());
    b.id = id;
    b.addEventListener('change', () => { hiding = b.checked; calWeek = null; try { localStorage.setItem('visitas-passados', hiding ? 'ocultar' : 'ver'); } catch { /* só desta vez */ } drawList(); drawWeek(); });
    return h('label', { class: 'row hide-r' }, b, h('span', { class: 'grow' }, 'Ocultar horários já passados'));
  };
  /** Horários habituais de um dia, com as horas que tiverem sido mudadas só nesse dia. */
  const usual = dia => v.config.janelas.map(j => { const o = (v.horas || []).find(y => y.dia === dia && y.base.de === j.de && y.base.ate === j.ate) || j; return { dia, de: o.de, ate: o.ate }; });
  const dayOver = d => d < today() || (d === today() && [...usual(d), ...v.abertos, ...v.marcacoes.filter(active).map(slotOf)].every(x => x.dia !== d || over(x)));
  // ---- calendário: uma linha por dia, uma coluna por horário habitual
  let chosenView = null;
  const view = () => { if (!chosenView) { try { chosenView = localStorage.getItem('visitas-vista'); } catch { /* sem memória */ } } return chosenView === 'lista' ? 'lista' : 'calendario'; };
  const setView = k => { chosenView = k; try { localStorage.setItem('visitas-vista', k); } catch { /* só desta vez */ } };
  function calendar(all) {
    const now = today(), first = monday(hide() ? now : addDays(now, -7)), last = addDays(monday(now), MAX_WEEKS * 7), l = all.filter(m => active(m) && !(hide() && over(slotOf(m))));
    if (!calWeek) { const next = l.find(m => m.dia >= now); calWeek = monday(next ? next.dia : now); }
    const n = diffDays(monday(now), calWeek) / 7, go = k => { calWeek = addDays(calWeek, k * 7); drawList(); };
    const cols = v.config.janelas.length <= 3 ? v.config.janelas : [{ de: '00:00', ate: '23:59' }], one = cols.length !== v.config.janelas.length;
    // Uma marcação feita com outras horas fica na coluna que mais se aproxima, com a hora escrita.
    const colOf = x => { const i = cols.findIndex(c => c.de < x.ate && c.ate > x.de); return i >= 0 ? i : Math.max(0, cols.filter(c => c.de <= x.de).length - 1); };
    const cell = (dia, i) => {
      const here = l.filter(m => m.dia === dia && colOf({ de: m.hora, ate: m.ate }) === i), free = v.abertos.find(x => x.dia === dia && !over(x) && colOf(x) === i);
      return h('td', null, here.length ? here.map(m => h('button', { type: 'button', class: 'cal-v' + (m.estado === 'pedido' ? ' wait' : ''), dataset: { visita: m.id },
        'aria-label': `${m.nome}, ${fmtDate(m.dia)}, das ${m.hora} às ${m.ate}${m.estado === 'pedido' ? ', por aprovar' : ''}`,
        onClick: () => openVisit(m) },
      m.sugestao ? h('small', null, m.sugestao.ate ? `${m.sugestao.de} às ${m.sugestao.ate}` : `às ${m.sugestao.de}`) : one || cols[i].de !== m.hora || cols[i].ate !== m.ate ? h('small', null, `${m.hora} às ${m.ate}`) : null, m.nome, m.n > 1 && !(m.pessoas || []).length ? ` (${m.n})` : '')) : free ? h('span', { class: 'cal-free' }, one || free.de !== cols[i].de || free.ate !== cols[i].ate ? h('small', null, `${free.de} às ${free.ate}`) : null, 'Livre') : '');
    };
    const days = Array.from({ length: 7 }, (_, i) => addDays(calWeek, i)).filter(d => !hide() || !dayOver(d));
    return [h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', 'aria-label': 'Semana anterior', disabled: calWeek <= first, html: icons.left, id: 'cal-prev', onClick: () => go(-1) }),
      h('div', { class: 'grow', style: { textAlign: 'center' } }, h('b', null, n === 0 ? 'Esta semana' : n === 1 ? 'Próxima semana' : n === -1 ? 'Semana passada' : `Daqui a ${n} semanas`), h('div', { class: 'small muted' }, `${fmtDate(calWeek, 'short').slice(0, 5)} a ${fmtDate(addDays(calWeek, 6), 'short').slice(0, 5)}`)),
      h('button', { type: 'button', class: 'btn', 'aria-label': 'Semana seguinte', disabled: calWeek >= last, html: icons.right, id: 'cal-next', onClick: () => go(1) })),
    !days.length ? h('p', { class: 'muted' }, 'Os horários desta semana já passaram.') : h('table', { class: 'cal' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Dia')), cols.map(c => h('th', { scope: 'col' }, one ? 'Visitas' : `${c.de} às ${c.ate}`)))),
      h('tbody', null, days.map(d => h('tr', { class: d === now ? 'now' : d < now ? 'past' : '' },
        h('th', { scope: 'row', 'aria-label': fmtDate(d) }, h('span', null, fmtDate(d).slice(0, 3)), h('b', null, Number(d.slice(8)))), cols.map((_, i) => cell(d, i)))))),
    h('p', { class: 'small muted' }, 'Toca num nome para veres os detalhes ou eliminares. A tracejado: pedidos por aprovar.'), hideRow('cal-hide')];
  }

  function drawList() {
    const l = (v.marcacoes || []).filter(m => m.estado !== 'cancelada').sort(byTime), wait = pending();
    const next = l.filter(m => !over(slotOf(m)) && m.estado !== 'pedido'), past = l.filter(m => over(slotOf(m)) && (m.dia < today() || m.estado !== 'pedido')).reverse();
    ask.replaceChildren(h('h2', null, 'Por aprovar'), ...(wait.length ? wait.map(card) : [h('p', { class: 'muted' }, 'Não tens pedidos por aprovar.')]));
    const mode = view(), pick = h('div', { class: 'seg', role: 'group', 'aria-label': 'Vista' }, [['calendario', 'Calendário'], ['lista', 'Lista']].map(([k, t]) =>
      h('button', { type: 'button', class: 'chip', id: 'vis-view-' + k, 'aria-pressed': String(k === mode), onClick: () => { setView(k); drawList(); } }, t)));
    if (mode === 'calendario') { list.replaceChildren(pick, ...calendar(l)); return; }
    list.replaceChildren(pick, h('h2', null, 'Próximas visitas'), ...(next.length ? [h('div', null, compact(next))] : [h('p', { class: 'muted' }, 'Ainda não há visitas marcadas.')]),
      ...(past.length && !hide() ? [h('h2', null, 'Já passaram'), h('div', null, compact(past))] : []), hideRow('list-hide'));
  }

  // ---- pessoas: um link para cada uma
  const share = async g => {
    const url = await linkOf(g);
    await send(g.lingua === 'en' ? `Hello, ${g.nome}. Book your visit here. This link is yours only: ${url}` : `Olá, ${g.nome}. Marca aqui a tua visita. Este link é só teu: ${url}`);
  };
  function guest(id) {
    const g = v.convidados.find(x => x.id === id);
    if (!g) return;
    const s = sheet({ title: g.nome, content: h('div', { class: 'stack' },
      h('p', null, 'Quem abrir este link vê as visitas desta pessoa e os horários livres.'),
      hasEnglish(v) ? h('div', { class: 'stack-s' }, h('b', { id: 'vis-glang' }, 'Língua desta pessoa'), h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'vis-glang' },
        [['pt', 'Português'], ['en', 'Inglês']].map(([k, t]) => h('button', { type: 'button', class: 'chip', id: 'vis-glang-' + k, 'aria-pressed': String(k === (g.lingua || 'pt')), onClick: async e => {
          const all = [...e.currentTarget.parentNode.children];
          all.forEach(b => { b.disabled = true; });
          try { await act('pessoa', { op: 'lingua', id, lingua: k }); s.close(); guest(id); } catch (x) { toast(x.message, 'danger'); all.forEach(b => { b.disabled = false; }); }
        } }, t)))) : null,
      btn('Enviar link', () => share(g), 'btn-primary btn-block', 'vis-gsend'),
      btn('Copiar link', async () => { const ok = await copyText(await linkOf(g)); toast(ok ? 'Link copiado' : 'Não foi possível copiar', ok ? 'ok' : 'danger'); }, 'btn-block', 'vis-gcopy'),
      btn('Trocar por um link novo', async () => {
        if (!await confirmSheet({ title: 'Trocar o link?', text: `O link que ${g.nome} tem deixa de funcionar. As visitas mantêm-se. Tens de lhe enviar o novo.`, ok: 'Trocar' })) return;
        await act('pessoa', { op: 'renovar', id }, 'Link novo criado'); s.close(); guest(id);
      }, 'btn-block', 'vis-gnew'),
      btn('Anular link', async () => {
        if (!await confirmSheet({ title: 'Anular o link?', text: `${g.nome} deixa de poder ver ou marcar visitas. As já marcadas ficam na tua lista.`, ok: 'Anular', danger: true })) return;
        await act('pessoa', { op: 'anular', id }, 'Link anulado'); s.close();
      }, 'btn-danger btn-block', 'vis-gdel')) });
  }
  const addGuest = async nome => { await act('pessoa', { op: 'criar', nome }); return v.convidados.find(g => g.nome.toLowerCase() === nome.toLowerCase()); };
  const nameOk = t => t.trim().replace(/\s+/g, ' ');
  function drawLink() {
    const typed = link.querySelector('#vis-gname')?.value || '', name = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', id: 'vis-gname', value: typed });
    link.replaceChildren(h('h2', null, 'Pessoas e links'),
      h('p', { class: 'small' }, 'Só marca quem tiver um link teu. Cada pessoa usa sempre o mesmo, em qualquer telemóvel.'),
      v.convidados.length ? h('div', null, v.convidados.map(g => h('button', { type: 'button', class: 'meal', dataset: { pessoa: g.id }, onClick: () => guest(g.id) }, h('b', { class: 'grow' }, g.nome), chev()))) : '',
      h('label', { class: 'field' }, h('span', null, 'Nome da pessoa'), name),
      btn('Criar link', async () => {
        const n = nameOk(name.value);
        if (!n) { toast('Escreve o nome.', 'warn'); return; }
        const g = await addGuest(n);
        link.querySelector('#vis-gname').value = '';
        if (g) guest(g.id);
      }, 'btn-primary btn-block', 'vis-gadd'),
      h('p', { class: 'small muted' }, 'A página não mostra o teu nome, o hospital nem o quarto. Envia-os tu, na mensagem.'));
  }

  // ---- semana: o que se escolhe aqui só fica aberto às visitas ao guardar
  const inWeek = x => x.dia >= week && x.dia <= addDays(week, 6);
  const saved = () => v.abertos.filter(inWeek);
  const chosen = () => draft || saved();
  const changed = () => !!draft && draft.map(slotKey).sort().join() !== saved().map(slotKey).sort().join();
  async function goWeek(n) {
    if (changed() && !await confirmSheet({ title: 'Mudar de semana sem guardar?', text: 'As alterações desta semana ainda não foram guardadas.', ok: 'Mudar sem guardar', cancel: 'Voltar' })) return;
    week = addDays(week, n * 7); draft = null; drawWeek();
  }
  function reserve(x) {
    const free = v.config.lugares - v.marcacoes.filter(m => active(m) && clash(x, { dia: m.dia, de: m.hora, ate: m.ate })).reduce((a, m) => a + m.n, 0);
    const name = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', id: 'vis-rname' }), count = h('select', { id: 'vis-rn' }, Array.from({ length: free }, (_, i) => h('option', { value: i + 1 }, people(i + 1))));
    const keep = box(false), row = tick(keep, 'Criar também um link para esta pessoa');
    const known = () => v.convidados.some(g => g.nome.toLowerCase() === nameOk(name.value).toLowerCase());
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Pessoas' }, v.convidados.map(g => h('button', { type: 'button', class: 'chip', onClick: () => { name.value = g.nome; row.hidden = true; } }, g.nome)));
    name.addEventListener('input', () => { row.hidden = known(); });
    keep.id = 'vis-rkeep';
    sheet({ title: 'Reservar lugar', content: h('div', { class: 'stack' }, h('p', null, `${dayLabel(x.dia)}, das ${x.de} às ${x.ate}. Podes reservar antes de abrir o horário.`),
      v.convidados.length ? chips : null, h('label', { class: 'field' }, h('span', null, 'Nome'), name), row, h('label', { class: 'field' }, h('span', null, 'Quantas pessoas'), count)),
      actions: [{ label: 'Reservar', kind: 'primary', onClick: async () => {
        const nome = nameOk(name.value);
        if (!nome) { toast('Escreve o nome.', 'warn'); return false; }
        try {
          v = await visits('reservar', { nome, n: Number(count.value), dia: x.dia, de: x.de, ate: x.ate });
          if (keep.checked && !known()) await addGuest(nome).catch(e => toast(e.message, 'danger')); // a reserva já está feita
        } catch (e) { toast(e.message, 'danger'); draw(); return false; }
        toast('Lugar reservado', 'ok'); draw();
      } }] });
  }
  /** Horário que não é dos habituais: criado à mão, ou aberto antes de o horário habitual mudar. */
  const isExtra = x => !usual(x.dia).some(y => slotKey(y) === slotKey(x));
  const booked = x => v.marcacoes.filter(m => active(m) && slotKey(slotOf(m)) === slotKey(x));
  /** Tira um horário a mais. Só ele: o que estiver por guardar na semana continua por guardar. */
  async function dropSlot(x) {
    if (!await confirmSheet({ title: 'Eliminar este horário?', text: `${dayLabel(x.dia)}, das ${x.de} às ${x.ate}. Deixa de aparecer aqui e na página das visitas. O horário habitual não muda.`, ok: 'Eliminar', danger: true })) return;
    const from = monday(x.dia), to = addDays(from, 6), not = y => slotKey(y) !== slotKey(x), left = v.abertos.filter(y => y.dia >= from && y.dia <= to && not(y)), kept = draft && draft.filter(not);
    try {
      if (isSpecial(x)) await visits('especial', { ...x, especial: false });
      v = await visits('semana', { inicio: from, fim: to, abertos: left });
    } catch (e) { toast(e.message, 'danger'); return; }
    draft = kept; draw(); toast('Horário eliminado', 'ok');
  }
  /** Outras horas para um horário, só neste dia. */
  function editHours(x, only) {
    const own = ownOf(x), who = v.marcacoes.filter(m => active(m) && m.dia === x.dia && m.hora === x.de && m.ate === x.ate).sort(byTime);
    const from = h('input', { type: 'time', class: 'input', id: 'vis-hde', value: x.de }), to = h('input', { type: 'time', class: 'input', id: 'vis-hate', value: x.ate });
    const save = async novo => {
      if (!novo.de || !novo.ate || novo.de >= novo.ate) { toast('O horário precisa de um início e de um fim mais tarde.', 'warn'); return false; }
      if (novo.de === x.de && novo.ate === x.ate) return true;
      if (chosen().some(y => slotKey(y) !== slotKey(x) && clash(y, { dia: x.dia, ...novo }))) { toast('Essas horas sobrepõem-se a outro horário aberto nesse dia.', 'warn'); return false; }
      const kept = draft && draft.map(y => slotKey(y) === slotKey(x) ? { dia: x.dia, ...novo } : y); // o que ainda não foi guardado continua escolhido
      try { v = await visits('horas', { dia: x.dia, de: x.de, ate: x.ate, novo }); }
      catch (e) { toast(e.message, 'danger'); return false; }
      draft = kept; draw();
      toast(`Guardado. ${dayLabel(x.dia)}: das ${novo.de} às ${novo.ate}.`, 'ok');
      const moved = v.marcacoes.filter(m => who.some(w => w.id === m.id) && guestOf(m));
      if (moved.length) sheet({ title: 'Avisa quem já marcou', closeLabel: 'Fechar', content: h('div', { class: 'stack' }, h('p', null, 'As horas novas já aparecem no link de cada pessoa, mas a página não envia avisos.'),
        moved.map(m => btn(`Avisar ${guestOf(m).nome}`, () => tellChange(m), 'btn-block'))) });
      return true;
    };
    if (only) { save(only); return; }
    sheet({ title: 'Mudar horas', content: h('div', { class: 'stack' }, h('p', null, `Só em ${fmtDate(x.dia)}. O horário habitual e os outros dias ficam iguais.`),
      h('div', { class: 'two' }, h('label', { class: 'field' }, h('span', null, 'Início'), from), h('label', { class: 'field' }, h('span', null, 'Fim'), to)),
      who.length ? h('p', { class: 'note warn', id: 'vis-hwarn' }, `Já há ${plural(who.length, 'marcação', 'marcações')} neste horário: ${who.map(m => m.nome).join('; ')}. ${who.length > 1 ? 'Passam' : 'Passa'} para as horas novas. As horas de chegada e as sugeridas que ficarem de fora são apagadas.`) : null),
      actions: [{ label: 'Guardar só neste dia', kind: 'primary', onClick: () => save({ de: from.value, ate: to.value }) },
        ...(own ? [{ label: `Repor ${own.base.de} às ${own.base.ate}`, onClick: () => save(own.base) }] : [])] });
  }
  const ownOf = x => (v.horas || []).find(y => slotKey(y) === slotKey(x) && v.config.janelas.some(j => j.de === y.base.de && j.ate === y.base.ate)), isSpecial = x => (v.especiais || []).some(y => slotKey(y) === slotKey(x));
  const visitsIn = x => v.marcacoes.filter(m => active(m) && clash(x, { dia: m.dia, de: m.hora, ate: m.ate })).sort(byTime);
  /** Tudo o que se pode fazer num horário de um dia, menos abrir e fechar, que se faz na lista. */
  function openSlot(x) {
    const who = visitsIn(x), own = ownOf(x), full = who.reduce((a, m) => a + m.n, 0) >= v.config.lugares, star = box(isSpecial(x)), gone = over(x), extra = !gone && isExtra(x), mine = booked(x);
    const near = extra && hasHours(v) ? usual(x.dia).filter(y => clash(x, y)) : [], swap = near.length === 1 && !v.abertos.some(y => slotKey(y) !== slotKey(x) && clash(near[0], y)) ? near[0] : null;
    star.id = 'vis-star';
    star.addEventListener('change', async () => {
      star.disabled = true;
      try { await act('especial', { dia: x.dia, de: x.de, ate: x.ate, especial: star.checked }, star.checked ? 'Horário especial guardado' : 'O horário deixou de ser especial. As marcações mantêm-se.'); }
      catch (e) { star.checked = !star.checked; toast(e.message, 'danger'); }
      star.disabled = false;
    });
    const then = fn => () => { s.close(); fn(); };
    const s = sheet({ title: `${x.de} às ${x.ate}`, className: 'slot-s', content: h('div', { class: 'stack' },
      h('p', null, dayLabel(x.dia), own ? h('span', { class: 'small muted sub' }, `Horas só deste dia. Habitual: ${own.base.de} às ${own.base.ate}`) : null),
      who.length ? h('div', null, who.map(m => h('button', { type: 'button', class: 'meal', onClick: then(() => openVisit(m)) }, h('span', { class: 'grow' }, h('b', null, m.nome),
        h('span', { class: 'small muted sub' }, [people(m.n), m.sugestao ? hint(m.sugestao) : '', m.estado === 'pedido' ? 'por aprovar' : ''].filter(Boolean).join(', '))), chev()))) : h('p', { class: 'muted' }, 'Sem marcações.'),
      hasSpecial(v) && !gone ? h('div', null, tick(star, 'Horário especial'), h('p', { class: 'small muted' }, 'A vaga que sobrar continua a aparecer às outras pessoas, como "depende de validação".')) : null,
      gone ? h('p', { class: 'small muted' }, 'Este horário já passou.') : full ? h('p', { class: 'small muted' }, 'Não há mais lugares neste horário.') : h('button', { type: 'button', class: 'btn btn-primary btn-block', onClick: then(() => reserve(x)) }, 'Reservar lugar'),
      hasHours(v) && !gone ? h('button', { type: 'button', class: 'btn btn-block slot-h', onClick: then(() => editHours(x)) }, 'Mudar horas só neste dia') : null,
      swap ? h('button', { type: 'button', class: 'btn btn-block', id: 'vis-swap', onClick: then(async () => {
        if (mine.length && !await confirmSheet({ title: 'Passar para o horário habitual?', text: `${mine.map(m => m.nome).join('; ')}: a visita passa a ser das ${swap.de} às ${swap.ate}. As horas de chegada e as sugeridas que ficarem de fora são apagadas.`, ok: 'Passar', cancel: 'Voltar' })) return;
        editHours(x, { de: swap.de, ate: swap.ate });
      }) }, `Passar para ${swap.de} às ${swap.ate}`) : null,
      extra ? mine.length ? h('p', { class: 'small muted' }, 'Para eliminares este horário, elimina primeiro as marcações.') : h('button', { type: 'button', class: 'btn btn-danger btn-block', id: 'vis-drop', onClick: then(() => dropSlot(x)) }, 'Eliminar horário') : null) });
  }
  function drawWeek() {
    const now = today(), first = monday(now), end = addDays(week, 6), n = diffDays(first, week) / 7, open = chosen();
    const slots = dia => { // os horários habituais e os que já estavam abertos com outras horas
      const l = usual(dia);
      for (const x of [...saved(), ...v.marcacoes.filter(active).map(m => ({ dia: m.dia, de: m.hora, ate: m.ate }))]) if (x.dia === dia && !l.some(y => slotKey(y) === slotKey(x))) l.push({ dia, de: x.de, ate: x.ate });
      // Um horário habitual fechado não se mostra ao lado de outro que lhe ocupa as horas.
      const extra = l.filter(isExtra), taken = x => !isExtra(x) && ![...open, ...saved(), ...v.marcacoes.filter(active).map(slotOf)].some(y => slotKey(y) === slotKey(x)) && extra.some(y => clash(x, y));
      return l.filter(x => (!hide() || !over(x)) && !taken(x)).sort((a, b) => a.de.localeCompare(b.de));
    };
    const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter(d => !hide() || !dayOver(d));
    const kept = saved().filter(over), ahead = d => usual(d).filter(x => !over(x) && !kept.some(y => clash(x, y))); // o que já passou não muda
    const set = l => { draft = l; drawWeek(); };
    const line = x => {
      const on = open.some(y => slotKey(y) === slotKey(x)), own = ownOf(x), who = visitsIn(x), star = isSpecial(x), gone = over(x);
      const b = box(on);
      b.disabled = gone;
      b.setAttribute('aria-label', `Abrir ${fmtDate(x.dia)}, ${x.de} às ${x.ate}`);
      b.addEventListener('change', () => set(b.checked ? [...open.filter(y => !clash(y, x)), x] : open.filter(y => slotKey(y) !== slotKey(x))));
      const names = who.map(m => m.nome + (m.n > 1 && !(m.pessoas || []).length ? ` (${m.n})` : '') + (m.estado === 'pedido' ? ', por aprovar' : '')).join('; ');
      return h('div', { class: 'slot-w' + (on && !gone ? '' : ' off'), dataset: { slot: x.dia + ' ' + x.de } }, h('label', { class: 'slot-c' }, b),
        h('button', { type: 'button', class: 'slot-b', onClick: () => openSlot(x) }, h('span', { class: 'grow' },
          h('span', { class: 'slot-t' }, h('b', null, `${x.de} às ${x.ate}`), star ? h('span', { class: 'tag-s' }, 'Especial') : null),
          h('span', { class: 'small sub' + (who.some(m => m.estado === 'pedido') ? ' wait' : who.length ? '' : ' muted') }, gone ? names || 'Sem visitas' : (on ? '' : who.length ? 'Fechado. ' : 'Fechado') + (names || (on ? 'Livre' : ''))),
          !own && !gone && isExtra(x) ? h('span', { class: 'small muted sub' }, 'Fora do horário habitual') : null,
          own ? h('span', { class: 'small muted sub' }, `Habitual: ${own.base.de} às ${own.base.ate}`) : null), chev()));
    };
    const dirtyWeek = changed();
    agenda.replaceChildren(h('h2', null, 'Horários abertos'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', 'aria-label': 'Semana anterior', disabled: n <= 0, html: icons.left, onClick: () => goWeek(-1) }),
        h('div', { class: 'grow', style: { textAlign: 'center' } }, h('b', { id: 'vis-wname' }, n === 0 ? 'Esta semana' : n === 1 ? 'Próxima semana' : `Daqui a ${n} semanas`), h('div', { class: 'small muted' }, `${fmtDate(week, 'short').slice(0, 5)} a ${fmtDate(end, 'short').slice(0, 5)}`)),
        h('button', { type: 'button', class: 'btn', 'aria-label': 'Semana seguinte', disabled: n >= MAX_WEEKS, html: icons.right, id: 'vis-next', onClick: () => goWeek(1) })),
      h('p', { class: 'small muted' }, 'Marca os que queres abrir e guarda. Toca num horário para reservar ou mudar.'),
      h('div', { class: 'two' }, h('button', { type: 'button', class: 'btn', id: 'vis-all', onClick: () => set([...kept, ...days.flatMap(ahead)]) }, 'Todos'),
        h('button', { type: 'button', class: 'btn', id: 'vis-none', onClick: () => set(kept) }, 'Nenhum')),
      days.length ? h('div', null, days.map(d => dayRow(d, slots(d).map(line)))) : h('p', { class: 'muted' }, 'Os horários desta semana já passaram.'),
      hideRow('vis-hide'),
      h('div', { class: 'save-bar', hidden: !dirtyWeek }, h('p', { class: 'small', role: 'status' }, 'Tens alterações por guardar'), btn('Guardar esta semana', async () => {
        const l = chosen(), lost = saved().filter(x => !l.some(y => slotKey(y) === slotKey(x)) && v.marcacoes.some(m => active(m) && clash(x, { dia: m.dia, de: m.hora, ate: m.ate }))).length;
        v = await visits('semana', { inicio: week, fim: end, abertos: l });
        draft = null; draw();
        if (lost) toast('Guardado. As visitas já marcadas nos horários que fechaste mantêm-se: elimina-as em Marcações, se for preciso.', 'warn');
        else toast(l.some(x => !over(x)) ? 'Guardado. Os horários marcados estão abertos.' : 'Guardado. A semana está fechada.', 'ok');
      }, 'btn-primary btn-block', 'vis-wsave')));
  }

  // ---- QR code de entrada: o mesmo para todas as visitas
  let code = null; // code: a imagem, quando já veio do script
  function drawEntry() {
    if (!hasEntry(v)) { entry.replaceChildren(); return; }
    if (!v.qr) code = null;
    const save = async (imagem, done) => { await act('qr', { imagem }, done); code = imagem || null; drawEntry(); };
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, id: 'vis-qrfile', onChange: async () => {
      const f = file.files[0]; file.value = '';
      if (!f) return;
      pick.disabled = true; pick.textContent = 'A ler a imagem';
      try {
        const r = await readEntryCode(f);
        if (r.found || await new Promise(done => { let yes = false; sheet({ title: 'Não reconheci um QR code', closeLabel: null, onClose: () => done(yes),
          content: h('div', { class: 'stack' }, h('img', { class: 'qr-img', src: r.image, alt: 'Imagem escolhida' }), h('p', null, 'Podes recortar a imagem à volta do código e escolhê-la outra vez, ou usá-la assim, se se ler bem.')),
          actions: [{ label: 'Usar assim', onClick: () => { yes = true; } }, { label: 'Cancelar', kind: 'primary' }] }); })) await save(r.image, 'QR code guardado');
      } catch (e) { console.warn(e); toast(errorText(e), 'danger'); }
      drawEntry();
    } });
    const pick = h('button', { type: 'button', class: 'btn btn-block' + (v.qr ? '' : ' btn-primary'), id: 'vis-qrpick', onClick: () => file.click() }, v.qr ? 'Trocar QR code' : 'Escolher imagem do QR code');
    entry.replaceChildren(h('h2', null, 'QR code de entrada'),
      h('p', { class: 'small' }, v.qr ? 'Quem tem uma visita confirmada vê este código no link.' : 'Junta a imagem uma vez. Só a vê quem tem uma visita confirmada.'),
      code ? h('img', { class: 'qr-img', src: code, alt: 'QR code de entrada' }) : v.qr ? btn('Ver QR code', async () => { code = await entryCode(); drawEntry(); }, 'btn-block', 'vis-qrsee') : '',
      pick, file,
      v.qr ? btn('Retirar QR code', async () => {
        if (await confirmSheet({ title: 'Retirar o QR code?', text: 'Deixa de aparecer nos links. Quem já o guardou continua com a imagem.', ok: 'Retirar', danger: true })) await save('', 'QR code retirado');
      }, 'btn-danger btn-block', 'vis-qrdel') : '');
  }

  // ---- horários e regras
  function drawConf() {
    if (dirty) return; // não apagar o que se está a escrever
    const c = structuredClone(v.config), rows = h('div', { class: 'stack-s' });
    const time = (j, k, label) => { const i = h('input', { type: 'time', class: 'input', value: j[k], 'aria-label': label }); i.addEventListener('change', () => { j[k] = i.value; }); return i; };
    const drawRows = () => rows.replaceChildren(...c.janelas.map((j, i) => h('div', { class: 'row' }, h('div', { class: 'two grow' }, time(j, 'de', `Início do horário ${i + 1}`), time(j, 'ate', `Fim do horário ${i + 1}`)),
      c.janelas.length > 1 ? h('button', { type: 'button', class: 'btn-text', onClick: () => { dirty = true; c.janelas.splice(i, 1); drawRows(); } }, 'Tirar') : null)),
      c.janelas.length < 6 ? h('button', { type: 'button', class: 'btn btn-block', onClick: () => { dirty = true; c.janelas.push({ de: '', ate: '' }); drawRows(); } }, 'Juntar horário') : '');
    drawRows();
    const choose = (id, value, values, label) => h('select', { id, value: String(value) }, values.map(n => h('option', { value: n }, label(n))));
    const seats = choose('vis-seats', c.lugares, [1, 2, 3, 4, 5, 6], people);
    const approve = box(c.aprovar), single = box(c.umaDeCada), text = h('textarea', { maxlength: '300', id: 'vis-text', value: c.nota, placeholder: 'Opcional' });
    const rules = h('textarea', { maxlength: '1500', rows: '6', id: 'vis-rules', value: c.regras || '', placeholder: 'Opcional. Uma regra por linha.' });
    const area = (id, max, value, rows) => h('textarea', { maxlength: String(max), rows, id, value: value || '', placeholder: 'Opcional', lang: 'en' });
    const rulesEn = area('vis-rules-en', 1500, c.regrasEn, '6'), textEn = area('vis-text-en', 300, c.notaEn, '3'), en = hasEnglish(v);
    approve.id = 'vis-approve'; single.id = 'vis-single';
    conf.replaceChildren(h('h2', null, 'Horário habitual e regras'), rows,
      h('label', { class: 'field' }, h('span', null, 'Pessoas por horário'), seats, h('span', { class: 'hint' }, 'Vêm todas na mesma marcação. Um horário já marcado deixa de aparecer às outras pessoas, exceto se for especial.')),
      tick(single, 'Só entra uma pessoa de cada vez'), tick(approve, 'Aprovo cada pedido'),
      hasEntry(v) ? h('label', { class: 'field' }, h('span', null, 'Regras de entrada'), rules, h('span', { class: 'hint' }, 'Aparecem antes de marcar e na visita marcada.')) : null,
      en ? h('label', { class: 'field' }, h('span', null, 'Regras de entrada em inglês'), rulesEn, h('span', { class: 'hint' }, 'Se ficar vazio, quem vê a página em inglês lê as regras em português.')) : null,
      h('label', { class: 'field' }, h('span', null, 'Mensagem na página'), text, h('span', { class: 'hint' }, 'Quem tiver o link lê isto. Não escrevas dados de saúde.')),
      en ? h('label', { class: 'field' }, h('span', null, 'Mensagem na página em inglês'), textEn) : null,
      btn('Guardar regras', async () => {
        const j = c.janelas.slice().sort((a, b) => a.de < b.de ? -1 : 1);
        if (j.some(x => !x.de || !x.ate || x.de >= x.ate)) { toast('Cada horário precisa de um início e de um fim mais tarde.', 'warn'); return; }
        if (j.some((x, i) => i && x.de < j[i - 1].ate)) { toast('Há horários sobrepostos.', 'warn'); return; }
        const msg = { janelas: j, lugares: Number(seats.value), umaDeCada: single.checked, aprovar: approve.checked, nota: text.value.trim(), ...(hasEntry(v) ? { regras: rules.value.trim() } : {}), ...(en ? { regrasEn: rulesEn.value.trim(), notaEn: textEn.value.trim() } : {}) };
        v = await visits('config', { config: msg }); dirty = false; toast('Guardado', 'ok'); draw();
      }, 'btn-primary btn-block', 'vis-save'));
  }
  conf.addEventListener('input', () => { dirty = true; });

  // ---- mood do dia: desligado até o dono o ligar
  function drawMoodCard() {
    if (!hasMood(v)) {
      moodCard.replaceChildren(h('h2', null, 'Mood do dia'), h('p', null, 'As visitas não veem o teu mood. Para o poderes mostrar, atualiza primeiro o script do Google:'), steps());
      return;
    }
    const on = box(v.config.mood); on.id = 'vis-mood-on';
    on.addEventListener('change', async () => {
      const want = on.checked;
      on.disabled = true;
      try {
        v = await visits('config', { config: { mood: want } });
        if (want) { await shareMood(); v = await getVisits(); }
        toast(want ? 'As visitas passam a ver o teu mood' : 'As visitas deixam de ver o teu mood', 'ok');
      } catch (e) { console.warn(e); toast(e.message || String(e), 'danger'); }
      if (!gone) { drawMoodCard(); show(); }
    });
    moodCard.replaceChildren(h('h2', null, 'Mood do dia'), tick(on, 'Mostrar o meu mood às visitas'),
      h('p', { class: 'small muted' }, 'Quem tiver um link vê só a última cara que marcaste hoje, sem as anteriores nem as notas. Desligado, o mood não sai do telemóvel, a não ser no backup cifrado.'));
  }

  const steps = () => h('ol', { class: 'steps' },
    h('li', null, 'No computador, abre script.google.com e o teu script do backup.'),
    h('li', null, 'Substitui o conteúdo de Code.gs pelo novo (em ', h('a', { href: '#backup' }, 'Backup'), ', na configuração do backup automático) e guarda.'),
    h('li', null, 'Implementar, Gerir implementações, lápis, Versão: Nova versão, Implementar.'),
    h('li', null, 'Volta aqui.'));
  function draw() {
    if (gone) return;
    const ready = !!v.config, msg = problem ? (ready ? problem + ` Isto é o que havia ${fmtDate(new Date(v.at).toLocaleDateString('sv'), 'short')} às ${new Date(v.at).toTimeString().slice(0, 5)}.` : problem) : '';
    note.replaceChildren(...[msg ? h('p', { class: 'note warn' }, msg) : !ready ? h('p', { class: 'note' }, 'A ligar ao teu script do Google') : null,
      ready && !v.push ? h('p', { class: 'note warn' }, 'Para seres avisado de cada pedido, liga as notificações em ', h('a', { href: '#lembretes', style: { color: 'inherit' } }, 'Lembretes'), '.') : null].filter(Boolean));
    note.hidden = !note.childElementCount;
    const behind = ready && !old && !hasSpecial(v); // o script funciona, mas é anterior a uma das funções mais recentes
    if (behind) note.append(h('p', { class: 'note warn' }, `Para ${hasHours(v) ? 'teres horários especiais e sugerires horas às visitas' : hasEnglish(v) ? 'mudares as horas de um só dia' : hasEntry(v) ? 'teres a página das visitas também em inglês' : 'juntares o QR code e as regras de entrada, e teres a página também em inglês'}, atualiza o script do Google com os passos abaixo. O resto continua a funcionar.`)); note.hidden = !note.childElementCount;
    help.hidden = !old && !behind;
    if (old || behind) help.replaceChildren(h('h2', null, 'Atualizar o script do Google'), steps());
    show();
    if (!ready || old) return;
    drawList(); drawLink(); drawWeek(); drawEntry(); drawConf(); drawMoodCard();
  }
  const refresh = async () => {
    try { v = await visits(); problem = ''; old = false; }
    catch (e) { problem = e.message; old = e.code === 'antigo'; }
    draw();
  };
  const onState = async () => { v = await getVisits(); if (!gone && !old && v.config) { drawList(); drawWeek(); show(); } }; // chegou algo com o ecrã aberto

  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Visitas')),
    h('div', { class: 'stack' }, tabs, back, note, help, ask, list, agenda, menu, link, entry, conf, moodCard));
  if (!url || !secret) {
    for (const s of [tabs, back, ask, list, agenda, menu, link, entry, conf, moodCard, help]) s.hidden = true;
    note.replaceChildren(h('p', { class: 'note warn' }, 'As marcações usam o teu script do Google. Liga primeiro o backup automático.'), h('a', { class: 'btn btn-block', href: '#backup', style: { marginTop: '14px' } }, 'Abrir o backup'));
    return;
  }
  draw(); refresh();
  window.addEventListener('visitas:state', onState);
  return () => { gone = true; window.removeEventListener('visitas:state', onState); };
}
