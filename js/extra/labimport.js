// Análises a partir do PDF do laboratório. O PDF lê-se neste telemóvel (core/pdfread.js e core/labpdf.js) e não é enviado a ninguém.
// Nada se guarda sem a pessoa conferir: mostra-se cada valor lido ao lado do anterior. As páginas ficam com as análises, em imagem.
import { all, put, update, uuid } from '../core/db.js';
import { parseNum, confirmSheet, nowTime, isDate, plural, releaseUrls } from '../core/util.js';
import { parseReport, outline, unitKey } from '../core/labpdf.js';
import { openPdf, pageWords, pageImage, PdfError } from '../core/pdfread.js';
import { readPage } from '../core/ocr.js';
import { copyText } from '../core/errlog.js';
import { zoom } from '../core/zoom.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, guard, LAB_FIELDS } from './common.js';
import { fmtNum } from './lib/chart.js';
import { docsOf } from './docs.js';
import { labPages, showValue } from './labs.js';

const same = (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && unitKey(a.unit) === unitKey(b.unit);
const valueIn = (l, it) => (it.key ? l.values?.[it.key] : l.others?.find((o) => same(o, it))?.value) ?? null;
const sha = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join('');
const stop = (signal) => { if (signal.aborted) throw new DOMException('cancelado', 'AbortError'); };

/** Botão que escolhe o PDF. start: chamado quando há ficheiro; day(): dia a usar se o PDF não disser qual. */
export function pdfButton(label, { done, kind = 'block', start, day }) {
  const file = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true, onChange: guard(async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    const date = day?.();
    start?.();
    await importPdf(f, { done, date });
  }) });
  return h('div', null, file, btn(label, () => file.click(), kind));
}

/** Pede a palavra-passe do PDF. Serve só para o abrir e não fica guardada. */
const askPassword = (again) => new Promise((resolve) => {
  let out = null;
  const inp = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'none' });
  sheet({ title: 'PDF protegido', closeLabel: null, content: field(again ? 'Essa palavra-passe não abriu. Tenta outra vez' : 'Palavra-passe do PDF', inp, 'É a que o laboratório te deu. Não fica guardada.'),
    actions: [{ label: 'Abrir', kind: 'primary', onClick: () => { if (!inp.value) return false; out = inp.value; } }, { label: 'Cancelar' }], onClose: () => resolve(out) });
  inp.focus();
});

async function read(f, signal, say) {
  const bytes = new Uint8Array(await f.arrayBuffer()), id = await sha(bytes); // antes de abrir: o leitor fica com os bytes
  const { doc, util, close } = await openPdf(bytes, askPassword);
  try {
    const pages = [], images = [];
    for (let i = 1; i <= doc.numPages; i++) {
      stop(signal); say(`Página ${i} de ${doc.numPages}`);
      const page = await doc.getPage(i);
      let words = await pageWords(page, util), scanned = false;
      const img = await pageImage(page);
      images.push(img);
      if (words.length < 12) { // a página é só uma imagem: lê-se como uma fotografia
        say(`A ler a imagem da página ${i} de ${doc.numPages}`);
        const r = await readPage(img.blob, (w) => w.filter((x) => x.conf > 60 && x.text.length > 3).length > 12, { signal });
        if (r.words.length > words.length) { scanned = true; words = r.words.filter((w) => w.conf > 30).map((w, run) => ({ text: w.text, x: w.x - w.w / 2, y: w.y, w: w.w, h: w.h, run })); }
      }
      pages.push(words); pages.scanned ||= scanned;
    }
    return { id, images, scanned: !!pages.scanned, ...parseReport(pages, today()), outline: outline(pages) };
  } finally { close(); }
}

async function importPdf(f, { done, date }) {
  const ctl = new AbortController(), line = h('p', { role: 'status', class: 'muted' }, 'A abrir');
  let ended = false;
  const wait = sheet({ title: 'A ler o PDF', closeLabel: null, content: [h('p', null, 'É lido neste telemóvel e não é enviado a ninguém.'), line], actions: [{ label: 'Cancelar' }], onClose: () => { if (!ended) ctl.abort(); } });
  let r;
  try { r = await read(f, ctl.signal, (t) => { line.textContent = t; }); stop(ctl.signal); } catch (e) {
    if (e?.name === 'AbortError') return;
    console.error(e);
    toast(e instanceof PdfError ? e.message : 'Não consegui abrir este PDF. Podes escrever os valores à mão.', 'danger');
    return;
  } finally { ended = true; wait.close(); }
  const labs = await all('labs');
  if (!r.items.length) return nothing(r);
  const before = labs.find((l) => l.pdfs?.includes(r.id));
  if (before && !await confirmSheet({ title: 'Este PDF já foi lido', text: `Os valores estão nas análises de ${fmtDate(before.date, 'medium')}.`, ok: 'Ler outra vez' })) return;
  review(r, labs, date, done);
}

const logButton = (r) => btn('Copiar o desenho da leitura', async () => { toast(await copyText(r.outline) ? 'Copiado, sem nomes nem números' : 'Não copiou', 'ok'); }, 'block');
function nothing(r) {
  sheet({ title: 'Não encontrei valores', content: [h('p', null, 'O PDF abriu, mas não reconheci nenhuma linha de análises. Nada foi guardado.'),
    h('p', { class: 'muted small' }, 'Podes copiar o desenho da leitura e colá-lo na conversa do projeto. As letras vão trocadas por x e os números por zeros.'), logButton(r)] });
}

function review(r, labs, fallback, done) {
  const urls = r.images.map((i) => URL.createObjectURL(i.blob));
  const items = r.items.map((it) => {
    const f = it.key && LAB_FIELDS.find((x) => x.key === it.key);
    if (f) return { ...it, name: f.short || f.label, unit: f.unit, on: true };
    const old = labs.flatMap((l) => l.others || []).find((o) => same(o, it)); // o mesmo nome e a mesma unidade, escritos como da outra vez
    return { ...it, ...(old && { name: old.name, unit: old.unit }), on: true };
  });
  let date = r.date || (isDate(fallback) ? fallback : ''), apart = null; // apart: a pessoa escolheu guardar à parte (true) ou juntar (false)
  const clash = (l) => items.some((it) => it.on && valueIn(l, it) != null && valueIn(l, it) !== it.value);
  // Pode haver várias colheitas no mesmo dia: a que veio deste PDF, ou a que não o contradiz.
  const there = () => { const l = labs.filter((x) => x.date === date); return l.find((x) => x.pdfs?.includes(r.id)) || l.find((x) => !clash(x)) || l[0] || null; };
  const isApart = () => { const l = there(); return !l || (apart ?? clash(l)); };

  const where = h('div', { class: 'stack-s' }), list = h('div', { id: 'lab-read' });
  const rows = items.map((it) => {
    const inp = h('input', { class: 'input', type: 'text', autocomplete: 'off', ...(typeof it.value === 'number' ? { inputmode: 'decimal' } : {}), value: showValue(it.value), 'aria-label': [it.name, it.unit && `em ${it.unit}`].filter(Boolean).join(', ') });
    const cmp = h('span', { class: 'small muted' }), err = h('span', { class: 'hint x-err', role: 'alert' });
    const tick = h('input', { type: 'checkbox', checked: true, 'aria-label': `Guardar ${it.name}`, onChange: () => { it.on = tick.checked; draw(); } });
    const el = h('div', { class: 'x-read' }, tick, h('b', null, it.name), h('div', { class: 'x-unit' }, inp, h('span', null, it.unit)), err,
      it.from && h('span', { class: 'small muted' }, `No relatório: ${it.from}`), it.unsure && h('span', { class: 'small x-err' }, 'O ponto pode ser de milhares ou decimal. Confirma este número.'), cmp);
    inp.addEventListener('input', () => { const t = inp.value.trim(), n = parseNum(t); it.value = n ?? t; draw(); });
    const check = () => {
      const bad = it.on && (it.value === '' || (it.key && typeof it.value !== 'number') || it.value < 0);
      inp.setAttribute('aria-invalid', String(!!bad)); err.textContent = bad ? (it.value === '' ? 'Falta o valor. Se não o queres, tira o visto.' : 'Escreve só o número.') : '';
      return !bad;
    };
    const show = () => {
      el.classList.toggle('off', !it.on);
      const now = there(), here = now && !isApart() ? valueIn(now, it) : null;
      const prev = labs.filter((l) => (l.date < date || (l === now && isApart())) && valueIn(l, it) != null).sort((a, b) => b.date.localeCompare(a.date))[0], p = prev && valueIn(prev, it);
      let t = 'Sem valor anterior.';
      if (here != null && here !== it.value) t = `Já registado neste dia: ${showValue(here)}. Fica o do PDF.`;
      else if (p != null) {
        const d = typeof p === 'number' && typeof it.value === 'number' ? Math.round((it.value - p) * 1000) / 1000 : null;
        t = `Antes: ${showValue(p)}, a ${fmtDate(prev.date, 'short').slice(0, 5)}${d == null ? '' : d === 0 ? ' (igual)' : ` (${d > 0 ? '+' : '−'}${fmtNum(Math.abs(d))})`}`;
      }
      cmp.textContent = t; check();
    };
    return { el, inp, check, show };
  });
  list.append(...rows.map((x) => x.el));
  const day = h('input', { type: 'date', value: date, max: today(), onInput: () => { date = day.value; apart = null; draw(); } });
  const draw = () => {
    const l = there();
    where.replaceChildren(...(l ? [h('p', { class: 'small' }, 'Já tens análises neste dia.'), h('div', { class: 'seg' },
      chip('Juntar a essas', !isApart(), () => { apart = false; draw(); }), chip('Guardar à parte', isApart(), () => { apart = true; draw(); }))] : []));
    rows.forEach((x) => x.show());
    const n = items.filter((i) => i.on).length;
    s.buttons[0].textContent = n ? `Guardar ${plural(n, 'valor', 'valores')}` : 'Guardar';
  };
  const warn = [r.scanned && 'O PDF é uma imagem. A leitura pode trocar números: confere todos.',
    r.older && 'O PDF também traz resultados de outros dias. Só li a coluna mais recente.',
    r.twice.length > 0 && `Aparece mais de uma vez, com valores diferentes: ${r.twice.join(', ')}. Ficou o primeiro.`,
    r.missed.length > 0 && `Não consegui ler: ${r.missed.join(', ')}.`].filter(Boolean);
  const save = async () => {
    if (!isDate(date) || date > today()) { toast('Escolhe o dia da colheita.', 'warn'); day.focus(); return false; }
    const bad = rows.find((x) => !x.check());
    if (bad) { bad.inp.scrollIntoView({ block: 'center' }); return false; }
    const on = items.filter((i) => i.on);
    if (!on.length) { toast('Escolhe pelo menos um valor.', 'warn'); return false; }
    const into = isApart() ? null : there(), id = into?.id || uuid();
    const merge = (c) => {
      const values = Object.fromEntries(LAB_FIELDS.map((f) => [f.key, c?.values?.[f.key] ?? null])), others = [...(c?.others || [])];
      for (const i of on) {
        if (i.key) { values[i.key] = i.value; continue; }
        const o = { name: i.name, unit: i.unit, value: i.value }, at = others.findIndex((x) => same(x, i));
        if (at < 0) others.push(o); else others[at] = o;
      }
      return { ...(c || { date, photoId: null, photoIds: [], note: '' }), values, others, pdfs: [...new Set([...(c?.pdfs || []), r.id])] };
    };
    const again = into?.pdfs?.includes(r.id);
    await update('labs', id, merge);
    // Os valores já estão guardados. As páginas vêm a seguir: se falharem, diz-se, e os valores ficam.
    if (!again) try {
      const ids = [];
      for (const img of r.images) ids.push((await put('photos', { id: uuid(), date, time: nowTime(), kind: 'relatorio', ...img, backedUp: false, eyes: null })).id);
      await update('labs', id, (c) => { const old = labPages(c), photoIds = [...old, ...ids]; return { ...c, photoIds, photoId: photoIds[0], docs: [...docsOf({ ...c, photoIds: old }).map((d) => d.ids), ids] }; });
    } catch (e) { console.error(e); toast('Os valores ficaram guardados, mas as páginas do PDF não.', 'danger'); return; }
    toast(`${plural(on.length, 'valor guardado', 'valores guardados')}`, 'ok');
  };
  const s = sheet({
    title: 'Conferir as análises', closeLabel: null,
    content: [h('p', null, 'Confere com o relatório antes de guardar. Podes corrigir um valor ou tirar o visto ao que não queres.'),
      btn('Ver o relatório', () => zoom({ src: urls, title: 'Relatório' }), 'block'),
      field('Data da colheita', day, r.date && r.sure ? null : r.date ? 'Confirma: o PDF não diz claramente qual é o dia da colheita.' : 'Não encontrei o dia no PDF.'), where,
      warn.map((t) => h('p', { class: 'note warn' }, t)), list, r.missed.length > 0 && logButton(r)],
    actions: [{ label: 'Guardar', kind: 'primary', onClick: save }, { label: 'Cancelar' }],
    onClose: () => { releaseUrls(urls); done?.(); },
  });
  draw();
}
