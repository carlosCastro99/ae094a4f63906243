// Análises a partir de imagens ou do PDF do laboratório. Tudo se lê neste telemóvel (labphoto.js, core/pdfread.js e core/labpdf.js) e nada é enviado.
// Nada se guarda sem a pessoa conferir: mostra-se cada valor lido ao lado do anterior. As páginas ficam com as análises, em imagem.
import { all, put, update, uuid } from '../core/db.js';
import { parseNum, confirmSheet, nowTime, isDate, plural, releaseUrls } from '../core/util.js';
import { parseReport, outline, unitKey } from '../core/labpdf.js';
import { openPdf, pageWords, pageImage, PdfError } from '../core/pdfread.js';
import { copyText } from '../core/errlog.js';
import { zoom } from '../core/zoom.js';
import { h, sheet, toast, fmtDate, today, btn, field, chip, guard, LAB_FIELDS } from './common.js';
import { fmtNum } from './lib/chart.js';
import { docsOf } from './docs.js';
import { readPhoto } from './labphoto.js';
import { labPages, showValue } from './labs.js';

const same = (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && unitKey(a.unit) === unitKey(b.unit);
const valueIn = (l, it) => (it.key ? l.values?.[it.key] : l.others?.find((o) => same(o, it))?.value) ?? null;
const sha = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join('');
const stop = (signal) => { if (signal.aborted) throw new DOMException('cancelado', 'AbortError'); };

/** Botão que escolhe as imagens ou o PDF. start: chamado quando há ficheiros; day(): dia a usar se o relatório não disser qual. */
export function readButton(label, { done, kind = 'block', start, day }) {
  const file = h('input', { type: 'file', accept: 'image/*,application/pdf,.pdf', multiple: true, hidden: true, onChange: guard(async () => {
    const fs = [...file.files]; file.value = '';
    if (!fs.length) return;
    const date = day?.();
    start?.();
    await importFiles(fs, { done, date });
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

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
/** Lê todos os ficheiros como um só relatório. Uma página sem texto lê-se como uma fotografia. */
async function read(files, signal, say) {
  const pages = [], again = [], images = [], ids = []; let last = null;
  const photo = async (blob, file) => {
    const p = await readPhoto(blob, { signal }), kind = p.part ? 'folha' : p.wide;
    p.words.fresh = last !== kind; last = kind;
    again[pages.length] = p.again; pages.push(p.words); images.push({ ...p.image, file, slope: p.slope });
  };
  for (const [n, f] of files.entries()) {
    stop(signal);
    const bytes = new Uint8Array(await f.arrayBuffer()), id = await sha(bytes), which = files.length > 1 ? `Imagem ${n + 1} de ${files.length}` : 'A ler a imagem'; // antes de abrir: o leitor fica com os bytes
    if (ids.includes(id)) continue;
    ids.push(id);
    if (!isPdf(f)) { say(which); await photo(f, id); continue; }
    const { doc, util, close } = await openPdf(bytes, askPassword);
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        stop(signal); say(`Página ${i} de ${doc.numPages}`);
        const page = await doc.getPage(i), words = await pageWords(page, util), img = await pageImage(page);
        if (words.length < 12) { say(`A ler a imagem da página ${i} de ${doc.numPages}`); await photo(img.blob, id); } else { words.fresh = last !== id; last = id; pages.push(words); images.push({ ...img, file: id }); }
      }
    } finally { close(); }
  }
  return { ids, images, pdf: files.every(isPdf), scanned: again.length > 0, ...parseReport(pages, today(), again), outline: outline(pages) };
}

async function importFiles(files, { done, date }) {
  const ctl = new AbortController(), line = h('p', { role: 'status', class: 'muted' }, 'A abrir'), pdf = files.every(isPdf);
  let ended = false;
  const wait = sheet({ title: pdf ? 'A ler o PDF' : 'A ler as imagens', closeLabel: null, content: [h('p', null, 'A leitura é feita neste telemóvel. Nada é enviado.'), !pdf && h('p', { class: 'muted small' }, 'Pode demorar um pouco em cada imagem. Deixa a app aberta.'), line], actions: [{ label: 'Cancelar' }], onClose: () => { if (!ended) ctl.abort(); } });
  let r;
  try { r = await read(files, ctl.signal, (t) => { line.textContent = t; }); stop(ctl.signal); } catch (e) {
    if (e?.name === 'AbortError') return;
    console.error(e);
    toast(e instanceof PdfError ? e.message : `Não consegui ler ${pdf ? 'este PDF' : 'estas imagens'}. Podes escrever os valores à mão.`, 'danger');
    return;
  } finally { ended = true; wait.close(); }
  const labs = await all('labs');
  if (!r.items.length) return nothing(r);
  const before = labs.find((l) => r.ids.some((id) => l.pdfs?.includes(id)));
  if (before && !await confirmSheet({ title: r.pdf ? 'Este PDF já foi lido' : r.ids.length > 1 ? 'Já leste uma destas imagens' : 'Esta imagem já foi lida', text: `Os valores estão nas análises de ${fmtDate(before.date, 'medium')}.`, ok: 'Ler outra vez' })) return;
  review(r, labs, date, done);
}

/** A linha do relatório tal como está na imagem, para conferir o número sem sair daqui. Desliza-se para o lado para ver o resto. */
function strip(img, image, { y, h: tall, x, w }) {
  const k = img.naturalWidth / 2000, H = tall * 2.2, css = 34 / H, dpr = Math.min(2, window.devicePixelRatio || 1), c = h('canvas', { role: 'img', 'aria-label': 'Linha do relatório' }), g = c.getContext('2d'), q = css * dpr, s = image.slope(y);
  c.width = Math.round(2000 * q); c.height = Math.round(H * q); c.style.width = `${Math.round(2000 * css)}px`;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.setTransform(q / k, -s * q / k, 0, q / k, 0, -(y - H / 2) * q); g.drawImage(img, 0, 0);
  const box = h('div', { class: 'x-strip' }, c);
  box.at = (x + w / 2) * css;
  return box;
}

const doubtText = ({ doubt: d, unit }) => [d.values ? `Li ${d.values.map(showValue).join(' e ')}. Não sei qual está certo.` : d.lone ? 'Só li este número numa de duas leituras.' : d.odd ? 'Pode faltar uma vírgula ou ser o número de outra coluna.' : '', d.unit && `Não tenho a certeza da unidade. Confirma se é ${unit || 'esta'}.`, 'Se estiver certo, põe o visto.'].filter(Boolean).join(' ');
const logButton = (r) => btn('Copiar o desenho da leitura', async () => { toast(await copyText(r.outline) ? 'Copiado, sem nomes nem números' : 'Não copiou', 'ok'); }, 'block');
function nothing(r) {
  sheet({ title: 'Não encontrei valores', content: [h('p', null, `${r.pdf ? 'O PDF abriu' : 'As imagens abriram'}, mas não reconheci nenhuma linha de análises. Nada foi guardado.`), !r.pdf && h('p', null, 'Experimenta com a folha direita, com boa luz e toda à vista.'),
    h('p', { class: 'muted small' }, 'Podes copiar o desenho da leitura e colá-lo na conversa do projeto. As letras vão trocadas por x e os números por zeros.'), logButton(r)] });
}

function review(r, labs, fallback, done) {
  const urls = r.images.map((i) => URL.createObjectURL(i.blob));
  const items = r.items.map((it) => {
    const f = it.key && LAB_FIELDS.find((x) => x.key === it.key);
    if (f) return { ...it, name: f.short || f.label, unit: f.unit, on: !it.doubt };
    const old = labs.flatMap((l) => l.others || []).find((o) => same(o, it)); // o mesmo nome e a mesma unidade, escritos como da outra vez
    return { ...it, ...(old && { name: old.name, unit: old.unit }), on: !it.doubt };
  });
  let date = r.date || (isDate(fallback) ? fallback : ''), apart = null; // apart: a pessoa escolheu guardar à parte (true) ou juntar (false)
  const clash = (l) => items.some((it) => it.on && valueIn(l, it) != null && valueIn(l, it) !== it.value);
  // Pode haver várias colheitas no mesmo dia: a que veio deste PDF, ou a que não o contradiz.
  const there = () => { const l = labs.filter((x) => x.date === date); return l.find((x) => r.ids.some((id) => x.pdfs?.includes(id))) || l.find((x) => !clash(x)) || l[0] || null; };
  const isApart = () => { const l = there(); return !l || (apart ?? clash(l)); };

  const where = h('div', { class: 'stack-s' }), list = h('div', { id: 'lab-read' });
  const rows = items.map((it) => {
    const inp = h('input', { class: 'input', type: 'text', autocomplete: 'off', ...(typeof it.value === 'number' ? { inputmode: 'decimal' } : {}), value: showValue(it.value), 'aria-label': [it.name, it.unit && `em ${it.unit}`].filter(Boolean).join(', ') });
    const cmp = h('span', { class: 'small muted' }), err = h('span', { class: 'hint x-err', role: 'alert' });
    const tick = h('input', { type: 'checkbox', checked: it.on, 'aria-label': `Guardar ${it.name}`, onChange: () => { it.on = tick.checked; draw(); } });
    // Numa imagem, o nome também pode sair mal lido: se não for um dos da app, corrige-se aqui.
    const title = it.at && !it.key ? h('input', { class: 'input', type: 'text', autocomplete: 'off', value: it.name, 'aria-label': 'Nome da análise', onInput: () => { it.name = title.value.trim(); draw(); } }) : h('b', null, it.name);
    const el = h('div', { class: 'x-read', dataset: { name: it.name } }, tick, title, it.at && h('div', { class: 'x-line', dataset: { page: it.at.page } }), h('div', { class: 'x-unit' }, inp, h('span', null, it.unit)), err,
      it.doubt && h('span', { class: 'small x-err' }, doubtText(it)), it.from && h('span', { class: 'small muted' }, `No relatório: ${it.from}`), it.unsure && h('span', { class: 'small x-err' }, 'O ponto pode ser de milhares ou decimal. Confirma este número.'), cmp);
    inp.addEventListener('input', () => { const t = inp.value.trim(), n = parseNum(t); it.value = n ?? t; draw(); });
    const check = () => {
      const bad = it.on && (!it.name || it.value === '' || (it.key && typeof it.value !== 'number') || it.value < 0);
      inp.setAttribute('aria-invalid', String(!!bad)); err.textContent = bad ? (!it.name ? 'Falta o nome.' : it.value === '' ? 'Falta o valor. Se não o queres, tira o visto.' : 'Escreve só o número.') : '';
      return !bad;
    };
    const show = () => {
      el.classList.toggle('off', !it.on);
      const now = there(), here = now && !isApart() ? valueIn(now, it) : null;
      const prev = labs.filter((l) => (l.date < date || (l === now && isApart())) && valueIn(l, it) != null).sort((a, b) => b.date.localeCompare(a.date))[0], p = prev && valueIn(prev, it);
      let t = 'Sem valor anterior.';
      if (here != null && here !== it.value) t = `Já registado neste dia: ${showValue(here)}. Fica o do relatório.`;
      else if (p != null) {
        const d = typeof p === 'number' && typeof it.value === 'number' ? Math.round((it.value - p) * 1000) / 1000 : null;
        t = `Antes: ${showValue(p)}, a ${fmtDate(prev.date, 'short').slice(0, 5)}${d == null ? '' : d === 0 ? ' (igual)' : ` (${d > 0 ? '+' : '−'}${fmtNum(Math.abs(d))})`}`;
      }
      cmp.textContent = t; check();
    };
    return { el, inp, it, check, show };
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
  const unsure = items.filter((i) => i.doubt).length;
  const warn = [r.scanned && `A leitura de imagens pode trocar números. Confere cada um com a linha que aparece por cima.${unsure ? ` ${unsure === 1 ? 'Um valor ficou' : `${unsure} valores ficaram`} sem visto, porque não tenho a certeza.` : ''}`,
    r.older && 'O relatório também traz resultados de outros dias. Só li a coluna mais recente.',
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
      return { ...(c || { date, photoId: null, photoIds: [], note: '' }), values, others, pdfs: [...new Set([...(c?.pdfs || []), ...r.ids])] };
    };
    const fresh = r.images.filter((x) => !into?.pdfs?.includes(x.file)); // as páginas que ainda não estão guardadas com estas análises
    await update('labs', id, merge);
    // Os valores já estão guardados. As páginas vêm a seguir: se falharem, diz-se, e os valores ficam.
    if (fresh.length) try {
      const ids = [];
      for (const { blob, w, h: tall } of fresh) ids.push((await put('photos', { id: uuid(), date, time: nowTime(), kind: 'relatorio', blob, w, h: tall, backedUp: false, eyes: null })).id);
      await update('labs', id, (c) => { const old = labPages(c), photoIds = [...old, ...ids]; return { ...c, photoIds, photoId: photoIds[0], docs: [...docsOf({ ...c, photoIds: old }).map((d) => d.ids), ids] }; });
    } catch (e) { console.error(e); toast('Os valores ficaram guardados, mas as páginas do relatório não.', 'danger'); return; }
    toast(`${plural(on.length, 'valor guardado', 'valores guardados')}`, 'ok');
  };
  const s = sheet({
    title: 'Conferir as análises', closeLabel: null,
    content: [h('p', null, 'Confere com o relatório antes de guardar. Podes corrigir um valor ou tirar o visto ao que não queres.'),
      btn('Ver o relatório', () => zoom({ src: urls, title: 'Relatório' }), 'block'),
      field('Data da colheita', day, r.date && r.sure ? null : r.date ? 'Confirma: o relatório não diz claramente qual é o dia da colheita.' : 'Não encontrei o dia no relatório.'), where,
      warn.map((t) => h('p', { class: 'note warn' }, t)), list, r.missed.length > 0 && logButton(r)],
    actions: [{ label: 'Guardar', kind: 'primary', onClick: save }, { label: 'Cancelar' }],
    onClose: () => { releaseUrls(urls); done?.(); },
  });
  draw();
  // Só agora, com o painel já à vista: recortar cada linha da página onde foi lida.
  if (r.scanned) (async () => {
    for (const [i, image] of r.images.entries()) {
      const mine = rows.filter((x) => x.it.at?.page === i);
      if (!mine.length) continue;
      const img = new Image(); img.src = urls[i];
      try { await img.decode(); } catch { continue; }
      for (const x of mine) { const b = strip(img, image, x.it.at); x.el.querySelector('.x-line').replaceChildren(b); b.scrollLeft = b.at - b.clientWidth / 2; }
    }
  })();
}
