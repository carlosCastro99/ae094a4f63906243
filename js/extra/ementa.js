// Ementa da semana: a folha onde se escolhem as refeições da semana seguinte. Guarda a foto e o retângulo de cada dia.
import { get, put, del, update, uuid } from '../core/db.js';
import { resizeImage, confirmSheet, nowTime, zoom, releaseUrls, isDate } from '../core/util.js';
import { DAYS, sheets, dayMenu, monday, nextMonday, readSheet, rotate } from '../core/ementa.js';
import { h, sheet, toast, fmtDate, addDays, today, btn, field, chip, guard } from './common.js';

const span = (start) => `${fmtDate(start, 'short').slice(0, 5)} a ${fmtDate(addDays(start, 6), 'short')}`;
const weekName = (start) => { const m = monday(today()); return start === m ? 'Esta semana' : start === addDays(m, 7) ? 'Próxima semana' : 'Semana'; };
const store = (img, menu) => put('photos', { id: uuid(), date: menu.start, time: nowTime(), kind: 'ementa', ...img, menu, backedUp: false, eyes: null });
const setMenu = (id, menu) => update('photos', id, (p) => p && { ...p, date: menu.start, menu });
const count = (b) => Object.keys(b || {}).length;

/** Um dia: miniatura do retângulo, que abre em grande. */
export async function dayThumb(date, urls, list, className = 'x-menu-day') {
  const blob = await dayMenu(date, list);
  if (!blob) return null;
  const src = URL.createObjectURL(blob); urls.push(src);
  const title = `Ementa, ${fmtDate(date)}`;
  return h('button', { type: 'button', class: className, 'aria-label': `${title}. Ver em grande`, onClick: () => zoom({ src, title, alt: title }) },
    h('b', null, date === today() ? 'Hoje' : `${DAYS[(new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7]}, ${+date.slice(8)}`), h('img', { src, alt: '' }));
}

/** Lê a folha guardada e grava o que encontrar. Se não encontrar os dias, usa os retângulos da folha anterior, que costuma ser igual. -> {id, found, week, copied} */
async function detect(id, signal) {
  const p = await get('photos', id), got = await readSheet(p.blob, today(), signal);
  let { boxes } = got, copied = false;
  if (count(boxes) < 3) {
    const prev = (await sheets()).find((x) => x.id !== id && count(x.menu.boxes) >= 3 && x.w > x.h === (got.w || p.w) > (got.h || p.h));
    copied = !!prev; boxes = prev ? prev.menu.boxes : {};
  }
  const menu = { start: got.start || p.menu.start, boxes };
  if (signal?.aborted) throw new DOMException('cancelado', 'AbortError');
  if (got.blob) { const n = await store({ blob: got.blob, w: got.w, h: got.h }, menu); await del('photos', id); id = n.id; } else await setMenu(id, menu);
  return { id, found: copied ? 0 : count(boxes), week: !!got.start, copied };
}

/** Painel com a folha: semana, e o retângulo de cada dia para arrastar ou esticar. */
async function editor(id, done, note) {
  const p = await get('photos', id);
  if (!p?.blob) { toast('A fotografia já não existe', 'warn'); return; }
  const src = URL.createObjectURL(p.blob), boxes = structuredClone(p.menu.boxes || {});
  let cur = Math.max(0, DAYS.findIndex((_, i) => boxes[i])), next = null;
  const week = h('input', { type: 'date', value: p.menu.start }), when = h('p', { class: 'muted small' });
  const drawWeek = () => { when.textContent = isDate(week.value) ? `Semana de ${span(monday(week.value))}.` : 'Escolhe um dia da semana da folha.'; };
  week.addEventListener('input', drawWeek); drawWeek();
  const chips = h('div', { class: 'seg x-kinds', role: 'group', 'aria-label': 'Dia' });
  const grips = ['nw', 'ne', 'sw', 'se'].map((c) => h('i', { class: 'x-grip ' + c, dataset: { c } }));
  const box = h('div', { class: 'x-menu-box' }, grips), wrap = h('div', { class: 'x-menu-edit' }, h('img', { src, alt: 'Folha da ementa' }), box);
  const others = h('div'); wrap.insertBefore(others, box);
  const place = (el, [x, y, w, k]) => Object.assign(el.style, { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: k * 100 + '%' });
  const drop = btn('Este dia não está na folha', () => { delete boxes[cur]; draw(); }, 'block');
  const make = btn('Marcar este dia', () => { // ao lado de um dia já marcado, com o mesmo tamanho
    const near = Object.keys(boxes).map(Number).sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur))[0];
    boxes[cur] = near == null ? [0.3, 0.3, 0.4, 0.2] : [...boxes[near]]; draw();
  }, 'block');
  const draw = () => {
    chips.replaceChildren(...DAYS.map((d, i) => chip(d.slice(0, 3) + (boxes[i] ? '' : ' ?'), i === cur, () => { cur = i; draw(); }, { 'aria-label': `${d}${boxes[i] ? '' : ', por marcar'}` })));
    others.replaceChildren(...Object.keys(boxes).filter((i) => +i !== cur).map((i) => { const e = h('div', { class: 'x-menu-other' }); place(e, boxes[i]); return e; }));
    box.hidden = !boxes[cur]; if (boxes[cur]) place(box, boxes[cur]);
    drop.hidden = !boxes[cur]; make.hidden = !!boxes[cur];
  };
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, c: e.target.dataset?.c || '', b: [...boxes[cur]], r: wrap.getBoundingClientRect() };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.r.width, dy = (e.clientY - drag.y) / drag.r.height, [x, y, w, k] = drag.b, lim = (n, a, b) => Math.min(b, Math.max(a, n)), min = 0.04;
    let x0 = x, y0 = y, x1 = x + w, y1 = y + k;
    if (!drag.c) { x0 = lim(x + dx, 0, 1 - w); y0 = lim(y + dy, 0, 1 - k); x1 = x0 + w; y1 = y0 + k; }
    if (drag.c.includes('w')) x0 = lim(x + dx, 0, x1 - min);
    if (drag.c.includes('e')) x1 = lim(x + w + dx, x0 + min, 1);
    if (drag.c.includes('n')) y0 = lim(y + dy, 0, y1 - min);
    if (drag.c.includes('s')) y1 = lim(y + k + dy, y0 + min, 1);
    boxes[cur] = [x0, y0, x1 - x0, y1 - y0]; place(box, boxes[cur]);
  });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { drag = null; });
  draw();
  const menu = () => ({ ...p.menu, start: isDate(week.value) ? monday(week.value) : p.menu.start, boxes });
  const s = sheet({
    title: 'Folha da ementa',
    content: h('div', { class: 'stack' }, note && h('p', { class: 'note' }, note),
      field('Um dia da semana desta folha', week), when,
      h('p', { class: 'small muted' }, 'Escolhe o dia e ajusta o retângulo: arrasta-o para o mudar de sítio, ou puxa pelos cantos.'), chips, wrap, drop, make,
      btn('Virar a folha', async () => {
        if (count(boxes) && !await confirmSheet({ title: 'Virar a folha?', text: 'Os retângulos dos dias voltam a ser procurados.', ok: 'Virar' })) return;
        const n = await store(await rotate(p.blob, 90), { ...menu(), boxes: {} }); await del('photos', id);
        next = () => read(n.id, done); s.close();
      }, 'block'),
      btn('Procurar os dias outra vez', () => { next = () => read(id, done); s.close(); }, 'block')),
    actions: [{ label: 'Guardar', kind: 'primary', onClick: () => setMenu(id, menu()) }],
    onClose: () => { releaseUrls([src]); next ? next() : done?.(); },
  });
}

/** Procura os dias numa folha já guardada e abre o painel para confirmar. */
function read(id, done) {
  const ctl = new AbortController();
  let after = done;
  const s = sheet({ title: 'A ler a folha', closeLabel: 'Parar', content: h('div', { class: 'stack', role: 'status' }, h('p', null, 'A folha já está guardada. Estou a procurar os dias. Deixa a app aberta, pode demorar um minuto.'), h('p', { class: 'muted small' }, 'A folha é lida neste telemóvel e não sai dele.')),
    onClose: () => { ctl.abort(); after?.(); } });
  detect(id, ctl.signal).then((r) => {
    if (ctl.signal.aborted) return;
    after = () => editor(r.id, done, `${r.found >= 7 ? 'Encontrei os 7 dias.' : r.found ? `Encontrei ${r.found} dias. Marca os que faltam.` : r.copied ? 'Não encontrei os dias nesta folha, por isso usei os retângulos da folha anterior.' : 'Não encontrei os dias nesta folha. Marca-os tu: escolhe o dia e ajusta o retângulo.'} ${r.week ? 'Confirma a semana e os retângulos.' : 'Não li as datas: confirma a semana.'}`);
    s.close();
  }).catch((e) => {
    if (ctl.signal.aborted) return;
    console.error('ementa', e);
    after = () => editor(id, done, 'Não consegui ler esta folha neste telemóvel. Marca tu os dias: escolhe o dia e ajusta o retângulo.');
    s.close();
  });
}

export function render(root) {
  let alive = true, seq = 0;
  const urls = [], list = h('div', { class: 'stack' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, id: 'menu-file', onChange: async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    try { read((await store(await resizeImage(f, 2400, 0.88), { start: nextMonday(today()), boxes: {} })).id, draw); }
    catch (e) { console.error(e); toast(`A folha não foi guardada: ${e.message}`, 'danger'); }
  } });
  root.append(h('div', { class: 'stack' }, file,
    h('section', { class: 'card stack-s' }, h('p', null, 'Fotografa a folha onde escolheste as refeições da semana. No ecrã Hoje aparece a parte desse dia.'),
      btn('Juntar folha da ementa', () => file.click(), 'primary btn-block', { id: 'menu-add' }),
      h('p', { class: 'muted small' }, 'Fotografa a folha inteira, de cima e sem sombras.')), list));
  const remove = async (p) => {
    if (!await confirmSheet({ title: 'Apagar esta folha?', text: `A fotografia e a ementa da semana de ${span(p.menu.start)} são apagadas.`, ok: 'Apagar', danger: true })) return;
    await del('photos', p.id); await draw();
  };
  const whole = (p) => { const src = URL.createObjectURL(p.blob); zoom({ src, title: 'Folha da ementa', alt: 'Folha da ementa', onClose: () => URL.revokeObjectURL(src) }); };
  const card = async (p) => h('section', { class: 'card stack-s', dataset: { week: p.menu.start } }, h('h2', null, weekName(p.menu.start)), h('p', { class: 'muted' }, span(p.menu.start)),
    count(p.menu.boxes) ? h('div', { class: 'x-menu-week' }, await Promise.all(DAYS.map((_, i) => dayThumb(addDays(p.menu.start, i), urls, [p])))) : h('p', { class: 'note warn' }, 'Faltam os retângulos dos dias. Toca em Acertar.'),
    h('div', { class: 'x-actions' }, btn('Acertar', () => editor(p.id, draw)), btn('Ver a folha', () => whole(p))),
    h('button', { type: 'button', class: 'btn-text', onClick: guard(() => remove(p)) }, 'Apagar esta folha'));
  async function draw() {
    const my = ++seq, all = await sheets(), cards = [];
    for (const p of all.slice(0, 4)) cards.push(await card(p)); // as mais antigas só se abrem a pedido: cada folha é uma foto grande
    if (!alive || my !== seq) return;
    list.replaceChildren(...(cards.length ? cards : [h('p', { class: 'card empty' }, 'Ainda não há nenhuma folha.')]),
      ...(all.length > 4 ? [h('details', { class: 'card x-details' }, h('summary', null, `Semanas anteriores (${all.length - 4})`), all.slice(4).map((p) => h('div', { class: 'row' }, h('span', { class: 'grow' }, span(p.menu.start)),
        h('button', { type: 'button', class: 'btn-text', onClick: () => whole(p) }, 'Ver'), h('button', { type: 'button', class: 'btn-text', onClick: guard(() => remove(p)) }, 'Apagar'))))] : []));
  }
  draw().catch((e) => { console.error(e); toast('Não foi possível abrir as folhas', 'danger'); });
  return () => { alive = false; releaseUrls(urls); };
}
