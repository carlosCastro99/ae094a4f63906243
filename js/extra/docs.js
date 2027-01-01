// Documentos digitalizados. Um documento são uma ou mais páginas, cada uma um registo de photos. No registo a que pertencem ficam:
//  photoIds: todas as páginas, pela ordem; docs: as mesmas páginas, uma lista por documento; otherIds: numa alta, as que não são do documento de alta.
// Nos registos de versões anteriores não há docs: ver docsOf.
import { get, put, del, uuid } from '../core/db.js';
import { resizeImage, confirmSheet, nowTime, isDate, plural, releaseUrls } from '../core/util.js';
import { scanSheet } from './scan.js';
import { h, sheet, toast, fmtDate, btn, guard } from './common.js';

/** Os documentos de um registo: [{ ids, other }]. As páginas por juntar formam um só documento, exceto nos exames e nos "outros", onde ninguém sabe se são da mesma folha. */
export function docsOf(r) {
  const all = r.photoIds || [], seen = new Set(), others = new Set(r.otherIds || []), out = [];
  for (const d of r.docs || []) {
    const ids = d.filter((id) => all.includes(id) && !seen.has(id));
    ids.forEach((id) => seen.add(id));
    if (ids.length) out.push({ ids, other: others.has(ids[0]) });
  }
  const rest = all.filter((id) => !seen.has(id)), alone = (id) => r.type === 'exame' || others.has(id), main = rest.filter((id) => !alone(id));
  if (main.length) out.unshift({ ids: main, other: false });
  return [...out, ...rest.filter(alone).map((id) => ({ ids: [id], other: others.has(id) }))];
}

/** Miniaturas, uma por documento, com o número de páginas. */
export function docThumbs(docs, urls, onTap = (d) => viewDoc(d.ids)) {
  const box = h('div', { class: 'x-thumbs' });
  Promise.all(docs.map((d) => Promise.all(d.ids.map((id) => get('photos', id))))).then((list) => list.forEach((pages, i) => {
    const p = pages.find((x) => x?.blob), n = docs[i].ids.length;
    if (!p) return;
    const u = URL.createObjectURL(p.blob); urls.push(u);
    box.append(h('button', { type: 'button', class: 'x-thumb x-doc', 'aria-label': `Abrir o documento ${i + 1}, ${plural(n, 'página', 'páginas')}`, onClick: guard(() => onTap(docs[i])) }, h('img', { src: u, alt: '' }), n > 1 && h('span', { class: 'x-count' }, n)));
  })).catch((e) => console.error(e));
  return box;
}

/** Abre o que o registo tiver: um documento abre logo; havendo vários, escolhe-se qual. */
export function viewDocs(r) {
  const docs = docsOf(r), urls = [];
  if (docs.length === 1) return viewDoc(docs[0].ids);
  sheet({ title: 'Documentos', content: docThumbs(docs, urls), onClose: () => releaseUrls(urls) });
}

/** Abre um documento: as páginas passam com o dedo ou com as setas. options(id): ações para a página à vista. */
export async function viewDoc(ids, options) {
  const pages = (await Promise.all(ids.map((id) => get('photos', id)))).filter((p) => p?.blob);
  if (!pages.length) { toast('Esta fotografia já não existe', 'warn'); return; }
  const n = pages.length, srcs = pages.map((p) => URL.createObjectURL(p.blob));
  let at = 0, s = null;
  const slides = srcs.map((src, i) => {
    const img = h('img', { src, alt: n > 1 ? `Página ${i + 1}` : `Fotografia de ${fmtDate(pages[i].date, 'medium')}`, class: 'x-report-img', decoding: 'async' });
    img.addEventListener('click', () => img.classList.toggle('big'));
    return h('div', { class: 'x-page' }, img);
  });
  const strip = h('div', { class: 'x-pages' }, slides), count = h('b', { class: 'grow', role: 'status' });
  const go = (d) => strip.scrollTo({ left: Math.min(n - 1, Math.max(0, at + d)) * strip.clientWidth, behavior: 'smooth' });
  const back = btn('Anterior', () => go(-1)), fwd = btn('Seguinte', () => go(1)), list = h('div', { class: 'stack-s' });
  const draw = () => {
    count.textContent = `Página ${at + 1} de ${n}`; back.disabled = at === 0; fwd.disabled = at === n - 1;
    slides.forEach((x, i) => { if (i !== at) x.firstChild.classList.remove('big'); });
    if (options) list.replaceChildren(...options(pages[at].id).filter(Boolean).map((o) => btn(o.label, async () => { if (await o.onClick() !== false) s.close(); }, o.kind ? `${o.kind} btn-block` : 'block')));
  };
  strip.addEventListener('scroll', () => { const i = Math.round(strip.scrollLeft / (strip.clientWidth || 1)); if (i !== at && i >= 0 && i < n) { at = i; draw(); } }, { passive: true });
  draw();
  s = sheet({ title: n > 1 ? 'Documento' : 'Fotografia', className: 'x-doc-sheet', onClose: () => srcs.forEach((u) => URL.revokeObjectURL(u)), content: [
    n > 1 && h('div', { class: 'row' }, count, back, fwd), strip,
    h('p', { class: 'muted small' }, n > 1 ? 'Passa o dedo para mudar de página. Toca na página para ampliar.' : 'Toca na imagem para ampliar.'),
    options && h('details', { class: 'x-details x-doc-options' }, h('summary', null, 'Opções'), list)] });
}

/**
 * Os documentos de um registo em edição. cur: o registo; muda photoIds, docs e, com groups, otherIds. touch e flush: do autosaver.
 * groups: [{ title, scan, move, other, single }]. single: o grupo é um só documento, e o que se digitalizar junta-se a ele.
 * photo: também aceita fotografias tal como estão. kind(): o tipo das páginas em photos.
 */
export function docsField({ cur, touch, flush, urls, kind, groups, photo = false }) {
  const box = h('div', { class: 'stack' }), split = groups.length > 1;
  const save = async (docs) => {
    const l = docs.filter((d) => d.ids.length);
    cur.docs = l.map((d) => d.ids); cur.photoIds = l.flatMap((d) => d.ids);
    if (split) cur.otherIds = l.filter((d) => d.other).flatMap((d) => d.ids);
    touch(); await flush(); draw();
  };
  const holds = (id) => (d) => d.ids.includes(id);
  // Para onde vai o que se escolher: um documento existente (into, uma página dele) ou um novo; plain: fotografia sem recorte.
  let target = null, queue = Promise.resolve();
  const add = async (id, t) => {
    const docs = docsOf(cur), d = docs.find(holds(t.into)) || (t.g.single && docs.find((x) => !!x.other === !!t.g.other));
    if (d) d.ids.push(id); else docs.push({ ids: [id], other: !!t.g.other });
    t.into = id; // as páginas seguintes são do mesmo documento
    await save(docs);
  };
  const take = async (files, t) => {
    if (t.plain) toast(files.length > 1 ? 'A guardar as fotografias' : 'A guardar a fotografia');
    for (const [i, f] of files.entries()) {
      try {
        const img = t.plain ? await resizeImage(f, 2200, 0.88) : await scanSheet(f, files.length > 1 ? `Página ${i + 1} de ${files.length}` : 'Digitalizar',
          i === files.length - 1 ? () => { target = t; file.click(); } : null);
        if (!img) continue;
        const p = await put('photos', { id: uuid(), date: cur.date, time: nowTime(), kind: kind(), ...img, backedUp: false, eyes: null });
        if (t.plain) t.into = null; // cada fotografia fica por si
        await add(p.id, t);
      } catch (e) { console.error(e); toast(`A página não foi guardada: ${e.message}`, 'danger'); }
    }
  };
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onChange: () => {
    const files = [...file.files], t = target || { g: groups[0], plain: photo }; file.value = ''; target = null;
    queue = queue.then(() => take(files, t)); // se a página anterior ainda estiver a gravar, espera por ela
  } });
  const pick = (t) => {
    if (!isDate(cur.date)) { toast('Escolhe primeiro o dia.', 'warn'); return false; }
    target = t; file.click();
  };
  const remove = async (ids) => { await save(docsOf(cur).map((d) => ({ ...d, ids: d.ids.filter((x) => !ids.includes(x)) }))); for (const id of ids) await del('photos', id); };
  const moveTo = (ids, g) => {
    const docs = docsOf(cur).map((d) => ({ ...d, ids: d.ids.filter((x) => !ids.includes(x)) })), one = g.single && docs.find((d) => d.ids.length && !!d.other === !!g.other);
    if (one) one.ids.push(...ids); else docs.push({ ids, other: !!g.other });
    return save(docs);
  };
  const options = (d, g) => (id) => {
    const mine = docsOf(cur).filter((x) => !split || !!x.other === !!g.other), i = mine.findIndex(holds(id)), many = d.ids.length > 1;
    return [
      { label: 'Juntar páginas a este documento', onClick: () => pick({ g, into: id }) },
      i > 0 && { label: 'Juntar ao documento anterior', onClick: () => { const docs = docsOf(cur), a = docs.find(holds(mine[i - 1].ids[0])), b = docs.find(holds(id)); a.ids.push(...b.ids); b.ids = []; return save(docs); } },
      ...groups.filter((x) => x !== g).flatMap((x) => [{ label: x.move, onClick: () => moveTo(d.ids, x) }, many && { label: `${x.move} só esta página`, onClick: () => moveTo([id], x) }]),
      many && !g.single && { label: 'Separar esta página', onClick: () => moveTo([id], { other: g.other }) },
      photo && { label: 'Recortar como documento', onClick: async () => {
        const img = await scanSheet((await get('photos', id)).blob);
        if (!img) return false;
        const p = await put('photos', { id: uuid(), date: cur.date, time: nowTime(), kind: kind(), ...img, backedUp: false, eyes: null });
        await save(docsOf(cur).map((x) => ({ ...x, ids: x.ids.map((y) => (y === id ? p.id : y)) }))); await del('photos', id);
      } },
      { label: many ? 'Apagar esta página' : 'Apagar a fotografia', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar esta página?', text: 'O resto do registo fica guardado.', ok: 'Apagar', danger: true })) return false;
        await remove([id]);
      } },
      many && { label: 'Apagar o documento inteiro', kind: 'danger', onClick: async () => {
        if (!await confirmSheet({ title: 'Apagar o documento?', text: `São apagadas as ${d.ids.length} páginas. O resto do registo fica guardado.`, ok: 'Apagar', danger: true })) return false;
        await remove(d.ids);
      } }];
  };
  function draw() {
    const docs = docsOf(cur);
    box.replaceChildren(...groups.map((g) => {
      const l = docs.filter((d) => !split || !!d.other === !!g.other), label = !l.length ? g.scan : g.single ? 'Juntar páginas' : 'Digitalizar outro documento';
      return h('div', { class: 'stack-s' }, g.title && h('div', { class: 'label' }, g.title), l.length > 0 && docThumbs(l, urls, (d) => viewDoc(d.ids, options(d, g))),
        btn(label, () => { pick({ g }); }, 'block', g.title ? { 'aria-label': `${g.title}: ${label.toLowerCase()}` } : {}),
        photo && btn(l.length ? 'Juntar mais fotografias' : 'Juntar fotografia', () => { pick({ g, plain: true }); }, 'block'));
    }));
  }
  draw();
  return h('div', null, file, box); // o seletor fica fora do que se redesenha: pode estar aberto enquanto a página anterior se grava
}
