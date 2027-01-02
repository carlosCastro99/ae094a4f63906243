// Tira os valores de um relatório de análises a partir das palavras e do sítio onde estão na página. Só contas e texto: nada sai do telemóvel.
// Não interpreta valores nem adivinha: o que não se reconhece fica de fora, e quem confere é a pessoa.
// Serve também para fotografias: aí cada linha vem lida duas ou três vezes, e o que não coincide fica marcado para a pessoa decidir.
// Uma palavra: { text, x (esquerda), y (base), w, h, run }; run é o bocado de texto do PDF de onde veio.
import { isDate } from './util.js';

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ---- unidades
const SUP = { '⁰': 0, '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5, '⁶': 6, '⁹': 9, '⁸': 8, '⁷': 7 };
/** Forma comum de uma unidade, para comparar: sem espaços, expoentes normais, µ como u. */
export const unitKey = (u) => String(u ?? '').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUP[c]).replace(/\s+/g, '').replace(/[µμ]/g, 'u').replace(/[×✕]/g, 'x').toLowerCase().replace(/^x?10(?:[\^*]|e\+?|exp)?0?(\d{1,2})(?=\/)/, '10^$1').replace(/mm\^?3|mmc/, 'ul').replace(/(^|\/)ui?(?=\/|$)/g, '$1u').replace(/(^|\/)iu(?=\/|$)/g, '$1u');
const AMOUNT = '(?:10\\^\\d{1,2}|[mukpnf]?(?:g|mol|eq|osm|kat)|[mukpn]?(?:u|ui|iu)|cel|celulas|cells|copias|copies|ufc|cfu|k|g|au|ml|l)';
const UNIT = new RegExp(`^(?:%|‰|fl|pg|ng|seg\\.?|segundos|sec\\.?|s|ratio|racio|coi|s\\/co|index|indice|mmhg|mm\\/(?:h|hr|hora|1.?h(?:ora)?)|ml\\/min(?:\\/1[.,]73\\s?m\\^?2)?|${AMOUNT}?\\/(?:[mudnf]?l|kg|g|gcreat\\.?|mmol|mg|24h|dia|campo|100(?:ml|leuc.*)|min)(?:\\/24h)?)$`);
export const isUnit = (t) => t.length < 24 && UNIT.test(unitKey(t.replace(/^[([]|[)\]]$/g, '')));

/** Unidades estragadas pelo leitor de imagens: "UIL", "gdL", "103/1L". Só as que não deixam dúvida sobre qual é a unidade. */
const BROKEN = [
  [/^[x×]?10\D?[09]?\D?3\/?[µμuj14il|]{1,3}l$/, '10^3/µL'], [/^[x×]?10\D?[09]?\D?6\/?[µμuj14il|]{1,3}l$/, '10^6/µL'], [/^[x×]?10\D{0,2}9\/?l$/, '10^9/L'], [/^[x×]?10\D{0,2}12\/?l$/, '10^12/L'],
  [/^u[il1|/]{0,2}l$/, 'U/L'], [/^m[g9q][/il1|]{0,2}d[l1i|]?$/, 'mg/dL'], [/^[g9q][/il1|]{0,2}d[l1i|]?$/, 'g/dL'], [/^mg[/il1|]{1,2}l$|^mgl$/, 'mg/L'], [/^g[/il1|]{1,2}l$|^gl$/, 'g/L'],
  [/^mmo[l1i|w/]{1,3}l?$/, 'mmol/L'], [/^meq[/il1|]{0,2}l$/, 'mEq/L'], [/^ng[/il1|]{0,2}m[l1i|]$/, 'ng/mL'], [/^pg[/il1|]{0,2}m[l1i|]$/, 'pg/mL'],
];
const mend = (t) => { const s = t.replace(/^[([]|[)\].,;]$/g, '').toLowerCase(); return BROKEN.find(([re]) => re.test(s))?.[1]; };

// ---- os valores que a app já tem com campo próprio (LAB_FIELDS): nomes habituais e como passar para a unidade da app
const CELLS = { '10^3/ul': 1, '10^9/l': 1, 'k/ul': 1, 'g/l': 1, '/nl': 1, '/ul': 0.001, 'cel/ul': 0.001, 'celulas/ul': 0.001 };
const KNOWN = [
  ['neutrofilos', /^(neutrofilos|granulocitos neutrofilos)( segmentados)?( absolutos?| \(?valor absoluto\)?| #)?$/, CELLS],
  ['leucocitos', /^(leucocitos|globulos brancos|wbc)( totais)?$/, CELLS],
  ['hemoglobina', /^(hemoglobina|hgb|hb)( total)?$/, { 'g/dl': 1, 'g/l': 0.1 }],
  ['plaquetas', /^(plaquetas|trombocitos|contagem de plaquetas|plt)( totais)?$/, CELLS],
  ['creatinina', /^(creatinina|creatininemia)( serica)?$/, { 'mg/dl': 1, 'umol/l': 1 / 88.4 }],
  ['acidoUrico', /^(acido urico|uricemia|urato)( serico)?$/, { 'mg/dl': 1, 'umol/l': 1 / 59.48 }],
  ['ldh', /^(ldh|dhl|lactato desidrogenase|desidrogenase l[ac]+tica|desidrogenase do lactato|ldh desidrogenase lactica|desidrogenase lactica ldh)$/, { 'u/l': 1 }],
  ['potassio', /^(potassio|k|k\+|potassemia|caliemia)( serico)?$/, { 'mmol/l': 1, 'meq/l': 1 }],
  ['pcr', /^(pcr|crp|proteina c[ -]?rea[c]?tiva|proteina c reactiva pcr|proteina c reativa pcr)( ultrassensivel)?$/, { 'mg/l': 1, 'mg/dl': 10 }],
];
const bareName = (n) => plain(n).replace(/\((?:[^)]*)\)/g, (m) => (/ldh|pcr|valor abs/.test(m) ? ` ${m.slice(1, -1)}` : ' ')).replace(/^[*\s-]+|[*:.,;\s-]+$/g, '').replace(/^s(?:oro)?[-/] ?(?=[a-z]{4})/, '').replace(/,? (?:no |em )?(?:soro|plasma|sangue)$/, '').replace(/\s+/g, ' ').trim();
/** -> { key, value } na unidade da app, ou null. */
export function toField(name, value, unit) {
  const n = bareName(name), f = KNOWN.find(([, re]) => re.test(n)), k = f && f[2][unitKey(unit)];
  if (!k) return null;
  return { key: f[0], factor: k, value: typeof value === 'number' ? (k === 1 ? value : Number((value * k).toPrecision(4))) : value };
}

// ---- números
const NUM = '\\d{1,3}(?:[ .]\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?';
const VALUE = new RegExp(`^([<>≤≥]=?)?(${NUM})$`), RANGE = new RegExp(`^(?:${NUM})[-–—](?:${NUM})$`), ONE = new RegExp(`^(?:${NUM})$`);
const trim = (t) => t.replace(/^[([]+|[)\],;]+$/g, '');
const mark = (t) => t.replace(/^[*↑↓]+|[*↑↓]+$/g, '').replace(/^([HL])(?=\d)|(?<=\d)[HL]$/, '');
/** O relatório escreve a vírgula ou o ponto das casas decimais? Decide o que é "1.250". */
export function commaDecimals(words) {
  let comma = 0, dot = 0;
  for (const { text } of words) { if (/^\D?\d+,\d+\D?$/.test(text)) comma++; if (/^\D?\d+\.(\d{1,2}|\d{4,})\D?$/.test(text)) dot++; }
  return comma >= dot && comma > 0 ? true : dot > 0 ? false : null;
}
function number(t, comma) {
  if (/^\d{1,3}([ .]\d{3})+(,\d+)?$/.test(t) && !(/^\d{1,3}\.\d{3}$/.test(t) && comma === false)) return { value: Number(t.replace(/[ .]/g, '').replace(',', '.')), unsure: /^\d{1,3}\.\d{3}$/.test(t) && comma == null };
  return { value: Number(t.replace(',', '.')) };
}

// ---- datas
const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DATE = /(?<!\d)(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?![\d])|(\d{1,2}) (?:de )?([a-z]{3,9})\.? (?:de )?(\d{4}))(?!\d)/g;
export function datesIn(text) {
  const out = [];
  for (const m of plain(text).matchAll(DATE)) {
    let y, mo, d;
    if (m[1]) [y, mo, d] = [m[1], m[2], m[3]];
    else if (m[4]) [y, mo, d] = [m[6].length === 2 ? `20${m[6]}` : m[6], m[5], m[4]];
    else { const i = MONTHS.findIndex((x) => x.startsWith(m[8].slice(0, 3)) && (m[8].length <= 4 || x === m[8])); if (i < 0) continue; [y, mo, d] = [m[9], i + 1, m[7]]; }
    const s = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (isDate(s)) out.push({ date: s, at: m.index });
  }
  return out;
}
/** O dia da colheita, se estiver escrito. Nunca a data de nascimento, nem a de impressão. -> { date, sure } ou null */
function drawDate(rows, max) {
  const text = rows.map((r) => r.words.map((w) => w.text).join(' '));
  for (const [re, sure] of [[/colheita|colhid|data da amostra/, true], [/rece[cp]|entrada|requisi|admiss|data do pedido|data da analise/, false]]) {
    const found = new Map();
    text.forEach((t, i) => {
      const k = plain(t).search(re);
      if (k < 0) return;
      const ok = (l) => l.filter((d) => d.date <= max), here = ok(datesIn(t)).filter((d) => d.at > k);
      const d = here[0] || (!here.length && !/\d/.test(t) && !/nasc/.test(plain(text[i + 1])) ? ok(datesIn(text[i + 1] || ''))[0] : null);
      if (d) found.set(d.date, (found.get(d.date) || 0) + 1);
    });
    const l = [...found].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]));
    if (l.length) return { date: l[0][0], sure: sure && l.length === 1 };
  }
  return null;
}

// ---- linhas
/** Junta as palavras em linhas. gap: a palavra começa uma coluna nova. */
export function toRows(words) {
  const rows = [];
  for (const w of [...words].filter((x) => x.text.trim()).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const r = rows.slice(-3).reverse().find((q) => Math.abs(q.y - w.y) < 0.45 * Math.max(q.h, w.h));
    if (r) { r.words.push(w); if (w.h > r.h * 1.1) { r.h = w.h; r.y = w.y; } } else rows.push({ y: w.y, h: w.h, words: [w] });
  }
  for (const r of rows) {
    const out = [];
    for (const w of r.words.sort((a, b) => a.x - b.x)) {
      const p = out.at(-1), d = p ? w.x - (p.x + p.w) : 0;
      if (p && w.run !== p.run && d < 0.12 * r.h && d > -0.5 * r.h) { p.text += w.text; p.w = w.x + w.w - p.x; p.run = w.run; } // expoentes e números partidos em bocados
      else out.push({ ...w, gap: !!p && d > 0.9 * r.h });
    }
    r.words = out;
  }
  return rows;
}
const cells = (ws) => ws.reduce((l, w) => { if (w.gap || !l.length) l.push({ text: w.text, x0: w.x, x1: w.x + w.w }); else { const c = l.at(-1); c.text += ` ${w.text}`; c.x1 = w.x + w.w; } return l; }, []);

/** Cabeçalho da tabela: diz que colunas são de resultados anteriores, para não se confundirem com o resultado. -> { cols, others } ou null */
function header(row) {
  const cs = cells(row.words).map((c) => {
    const t = plain(c.text), ds = datesIn(c.text);
    const kind = /anterior|historico|ultimo resultado|^ant\.?$/.test(t) ? 'prev' : /refer|normal/.test(t) ? 'ref' : /^(unid|un\.)/.test(t) ? 'unit' : /^(resultados?|valor(es)?|result\.?)( atual| actual)?$/.test(t) ? 'res'
      : /^(analises?|exames?|parametros?|testes?|determinac\S*|descricao|designacao|prova)$/.test(t) ? 'name' : ds.length === 1 && t.replace(DATE, '').replace(/[\d:h ]/g, '').length < 3 ? 'date' : '';
    return { ...c, kind, date: kind === 'date' ? ds[0].date : null };
  });
  const has = (k) => cs.filter((c) => c.kind === k).length;
  if (!(has('res') && cs.length > 1) && !(has('date') >= 2 && cs.every((c) => c.kind)) && !(has('unit') && has('ref')) && !(has('prev') && cs.length > 2)) return null;
  let date = null;
  if (has('date')) {
    const newest = cs.filter((c) => c.date).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!has('res')) { newest.kind = 'res'; date = newest.date; }
    cs.forEach((c) => { if (c.kind === 'date') c.kind = 'prev'; });
  }
  return { cols: cs, date };
}
const column = (cols, w) => { const m = w.x + w.w / 2, far = (c) => Math.max(c.x0 - m, m - c.x1, 0); return cols.reduce((a, b) => (far(b) < far(a) ? b : a)); };

const DENY = /\b(data|idade|processo|utente|pagina|pag|telef\w*|tel|fax|nif|niss|morada|rua|codigo|hora|nasc\w*|medic[oa]|requis\w*|colheita|amostra n|cedula|email|www|episodio|cama|piso|metodo|nota|valores|inferior\w*|superior\w*|sugere\w*|recomend\w*|referencia|interpretac\w*|validad\w*|impress\w*|versao|n\.?[ºo°])\b|@/;
const SCALE = /^(normal|otimo|optimo|ideal|desejavel|elevad\w|alt[oa]|baix[oa]|moderad\w|homens?|mulher(es)?|adultos?|criancas?|deficien\w*|insuficien\w*|suficien\w*|limite|limiar|fase|gravid\w*|gravidez|pos-?menop\w*|pre-?diabet\w*|diabet\w*|risco|ate|entre|menos|mais|toxic\w*|terapeutic\w*|masculino|feminino|negativo|positivo|semana|trimestre|estadio|maior|menor|se|para|de)\b/;
const WORDS = /^(neg(ativo|ativa|\.)?|pos(itivo|itiva|\.)?|nao (rea(c)?tivo|detet\w*|detect\w*)|(fracamente |fraco )?(rea(c)?tivo|positivo)|indetermina\w*|duvidos\w*|ausen(te|cia)|presen(te|ca)|raros?|raras|vestigios|normal|inconclusivo)\b/;
const OUTSIDE = /\burina\w*|\burinari\w*|\bliquor\b|\blcr\b|cefalorraquid\w*|\bfezes\b|liquido (pleural|ascitico|sinovial)|medula/, BLOOD = /hemat|hemogr|bioquim|quimica|coagul|hemost|imunol|serolog|soro|sangue|plasma|endocrin|hormon|marcador|eritro|leucogr|gasimet|microbiol|virolog/;

/** Nomes habituais, para corrigir uma ou duas letras trocadas pelo leitor de imagens. Só nomes que não se confundem uns com os outros. */
const USUAL_NAMES = 'Eritrócitos,Hemoglobina,Hematócrito,Plaquetas,Leucócitos,Neutrófilos,Linfócitos,Monócitos,Eosinófilos,Basófilos,Reticulócitos,Creatinina,Ácido úrico,Potássio,Magnésio,Ferritina,Transferrina,Fibrinogénio,Albumina,Triglicéridos,Haptoglobina,Procalcitonina,Proteína C reativa'.split(',').map((n) => [n, plain(n)]);
const letters = (a, b) => { let p = [...b].map((_, i) => i + 1); p.unshift(0); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q.push(Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1]))); p = q; } return p[b.length]; };
function usual(name) {
  const p = plain(name);
  if (p.length < 7 || KNOWN.some(([, re]) => re.test(bareName(name)))) return name;
  const near = USUAL_NAMES.map(([n, q]) => [letters(p, q), n]).sort((a, b) => a[0] - b[0])[0];
  return near[0] > 0 && near[0] <= (p.length < 9 ? 1 : 2) ? near[1] : name;
}

/** Uma linha da tabela -> lista de { name, value, unit, unsure }. scan: as palavras vêm de uma imagem. */
function readRow(row, table, comma, inside, scan) {
  const ws = (table ? row.words.filter((w) => !/\d/.test(w.text) || column(table.cols, w).kind !== 'prev') : row.words).map((w) => ({ ...w, t: trim(w.text) }));
  if (scan) ws.forEach((w, i) => { const u = i > 0 && (!isUnit(w.text) || /^\D?10[^^]?\d/.test(w.text)) && mend(w.text); if (u) { w.text = w.t = u; w.mended = true; } });
  if (ws.length < 2) return [];
  // Unidades escritas em várias palavras e intervalos "a - b": cada um passa a um só elemento.
  const el = [];
  for (let i = 0; i < ws.length;) {
    const w = ws[i], j = (n) => ws.slice(i, i + n), run = (n) => j(n).slice(1).every((x) => !x.gap);
    let n = [4, 3, 2, 1].find((k) => i + k <= ws.length && run(k) && i > 0 && isUnit(j(k).map((x) => x.text).join('')) && !(k > 1 && VALUE.test(mark(w.t)) && !/^(x|10)$/i.test(w.t)));
    if (n) { el.push({ kind: 'unit', text: j(n).map((x) => x.text).join('').replace(/^[([]|[)\]]$/g, ''), gap: w.gap }); i += n; continue; }
    const nx = ws[i + 1]?.t, nn = ws[i + 2]?.t;
    if (RANGE.test(w.t) && i > 0 && !(el.length === 1 && !w.gap && /^ca$/i.test(el[0].text))) { el.push({ kind: 'range', gap: w.gap, text: w.t }); i++; continue; }
    if (ONE.test(w.t) && /^([-–—]|a|ate|até)$/i.test(nx || '') && ONE.test(nn || '')) { el.push({ kind: 'range', gap: w.gap }); i += 3; continue; }
    if (/^[<>≤≥]=?$/.test(w.t) && ONE.test(mark(nx || ''))) { el.push({ kind: 'num', text: w.t + mark(nx), gap: w.gap, sign: true }); i += 2; continue; }
    const m = mark(w.t);
    if (/^([*+↑↓]+|[HL])$/.test(w.t) && i > 0) { i++; continue; }
    if (VALUE.test(m) && i > 0) {
      // Milhares separados por espaço: "1 250"
      if (/^\d{1,3}$/.test(m) && /^\d{3}(,\d+)?$/.test(nx || '') && !ws[i + 1].gap && ws[i + 1].run === w.run && !/^ca$/i.test(el.at(-1).text)) { el.push({ kind: 'num', text: `${m} ${nx}`, gap: w.gap }); i += 2; continue; }
      el.push({ kind: 'num', text: m, gap: w.gap, sign: /^\D/.test(m) }); i++; continue;
    }
    el.push({ kind: 'word', text: w.text, gap: w.gap }); i++;
  }
  const nums = el.map((e, i) => (e.kind === 'num' ? i : -1)).filter((i) => i > 0), unitAfter = (i) => el[i + 1]?.kind === 'unit';
  const a = nums.find(unitAfter), b = nums.find((i) => el[i].gap);
  let at = a != null && b != null ? Math.min(a, b) : a ?? b ?? nums[0], value, unsure = false, text = false;
  // Um resultado por palavras ("negativo") só conta se vier antes de qualquer número.
  const q = el.findIndex((e, i) => i > 0 && e.kind === 'word' && (e.gap || /:$/.test(el[i - 1].text)) && WORDS.test(plain(el.slice(i, i + 2).map((x) => x.text).join(' '))));
  if (q > 0 && (at == null || q < at)) {
    at = q; text = true; let e = q + 1; while (el[e]?.kind === 'word' && !el[e].gap && e - q < 3) e++;
    value = el.slice(q, e).map((x) => x.text).join(' ').replace(/[*,;]+$/, '');
  }
  if (at == null) return [];
  const label = el.slice(0, at).filter((e) => e.kind === 'word' || e.kind === 'num');
  let name = label.map((e) => e.text).join(' ').replace(/[.…_]{3,}/g, ' ').replace(/^[*•\-\s]+|[:*\s.\-–]+$/g, '').replace(/\s+/g, ' ');
  if (scan) name = usual(name);
  const p = plain(name);
  if (!/[a-z]{2}|^k\+?$/.test(p) || name.length > 52 || name.split(' ').length > 7 || DENY.test(p.replace(/\(.*?\)/g, '').replace(/^(vs|velocidade)\b.*/, '')) || SCALE.test(p) || datesIn(el.map((e) => e.text).join(' ')).length && !table) return [];
  const unitOf = (i) => (unitAfter(i) ? el[i + 1].text : '');
  const unit = (text ? '' : unitOf(at)) || el.slice(at).find((e, i, l) => e.kind === 'unit' && !(l[i - 1]?.kind === 'num' && i > 1))?.text || el.slice(0, at).find((e) => e.kind === 'unit')?.text || '';
  const known = KNOWN.some(([, re]) => re.test(bareName(name)));
  const range = el.some((e, i) => i !== at && (e.kind === 'range' || (e.kind === 'num' && e.sign)));
  if (!unit && !known && !(table && (range || el[at].gap)) && !(inside && range && name.split(' ').length <= 4)) return [];
  if (!text) { const m = el[at].text.match(VALUE); if (m[1]) value = el[at].text.replace(/\s/g, ''); else { const n = number(m[2], comma); value = n.value; unsure = !!n.unsure; } }
  const out = [{ name, value, unit, unsure }];
  if (scan) {
    const w = ws.find((x) => x.x > ws[0].x && mark(x.t) === el[at].text) || ws.at(-1), dec = /\d[.,]\d/;
    // Um número sem casas decimais numa linha que as tem pode ter perdido a vírgula.
    Object.assign(out[0], { conf: w.conf ?? 0, x: w.x, w: w.w, odd: (!text && !dec.test(el[at].text) && ws.some((x) => x !== w && x.x > w.x && dec.test(x.text))) || (!!table && column(table.cols, w).kind === 'ref'), mended: ws.some((x) => x.mended && x.text === unit) });
  }
  // Na mesma linha, outro resultado noutra unidade: "65,2 %  4,5 10³/µL"
  if (!text && unitAfter(at)) for (const i of nums) if (i > at && unitAfter(i) && !el[i].sign && !out.some((o) => unitKey(o.unit) === unitKey(unitOf(i)))) { const n = number(el[i].text, comma); out.push({ name, value: n.value, unit: unitOf(i), unsure: !!n.unsure }); }
  return out;
}

const digits = (t) => t.replace(/\D/g, '').length;
const KNOWS = (n) => KNOWN.find(([, re]) => re.test(bareName(n)));
/** Junta as duas leituras da mesma linha. doubt: { values } se os números não coincidem, { lone } se só uma os leu, { odd }, { unit } se a unidade não é certa. */
function agree(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const p = a[i], q = b[i], m = p && q ? { ...([p, q].sort((x, y) => !!KNOWS(y.name) - !!KNOWS(x.name) || digits(x.name) - digits(y.name) || y.conf - x.conf)[0]) } : { ...(p || q) }, doubt = {};
    if (i && !(p && q)) continue; // um segundo valor na linha só conta se as duas leituras o virem
    if (!p || !q) doubt.lone = true;
    else if (p.value !== q.value) { const apart = Math.abs(p.x - q.x) > Math.max(p.w, q.w), best = apart ? (p.x < q.x ? p : q) /* uma das leituras saltou o resultado e apanhou a coluna seguinte */ : p.odd !== q.odd ? (p.odd ? q : p) : q.conf >= p.conf ? q : p; Object.assign(m, { value: best.value, odd: best.odd, unsure: best.unsure, x: best.x, w: best.w }); doubt.values = [p.value, q.value]; }
    if (p && q) {
      const u = [p, q].filter((x) => x.unit), whole = u.filter((x) => !x.mended);
      m.unit = (whole[0] || u[0])?.unit || '';
      if (new Set((whole.length ? whole : u).map((x) => unitKey(x.unit))).size > 1) doubt.unit = true;
    }
    if (m.odd) doubt.odd = true;
    for (const k of ['odd', 'mended', 'conf']) delete m[k];
    if (Object.keys(doubt).length) m.doubt = doubt;
    out.push(m);
  }
  return out;
}

/**
 * a: a linha lida na folha toda; b e c: na linha ampliada. Um número só fica sem dúvida se a folha e uma das outras o leram igual.
 * As ampliadas enganam-se da mesma maneira, e por isso as duas juntas só bastam se a folha não leu outro número nesse sítio e se ambas estão bem nítidas.
 */
function settle(a, b, c) {
  const first = agree(a, b), sure = (l) => l.length > 0 && !l.some((x) => x.doubt);
  if (sure(first) || !c.length) return first;
  const again = agree(a, c);
  if (sure(again)) return again;
  const close = agree(b, c), [p, q, r] = [a[0], b[0], c[0]], same = (x, y) => String(x).replace(/\D/g, '') === String(y).replace(/\D/g, '');
  const quiet = !p || (q && (same(p.value, q.value) ? true : p.x > q.x + Math.max(p.w, q.w)));
  return sure(close) && quiet && Math.min(q.conf, r.conf) >= 90 ? close : first.length ? first : close;
}

/**
 * Endireita as alturas das palavras de uma fotografia torta ou tirada de lado. Procura a inclinação que junta melhor as palavras em linhas,
 * porque o leitor parte as linhas pelas colunas e não a sabe ao certo. tilt: a inclinação que o leitor viu. -> { words, slope(y) }
 */
export function level(words, tilt = 0) {
  const ws = words.filter((w) => w.w > w.h * 0.6), hs = ws.map((w) => w.h).sort((a, b) => a - b), tall = hs[hs.length >> 1] || 1, H = Math.max(1, ...words.map((w) => w.y));
  const at = (w, c, k) => { const x = w.x + w.w / 2; return (w.y - c * x) / (1 + k * x); };
  const score = (c, k) => { // quanto mais palavras na mesma altura, melhor
    const ys = ws.map((w) => at(w, c, k)).sort((a, b) => a - b), near = tall * 0.35; let s = 0;
    for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length && ys[j] - ys[i] < near; j++) s += 1 - (ys[j] - ys[i]) / near;
    return s * (1 - 2 * Math.abs(c + k * H / 2 - tilt)); // uma linha acima ou abaixo também alinha: desempata o que o leitor viu
  };
  let best = [0, 0, ws.length > 3 ? score(0, 0) * 1.02 : Infinity];
  const look = (c0, k0, dc, dk, n, m) => { for (let i = -n; i <= n; i++) for (let j = -m; j <= m; j++) { const c = c0 + i * dc, k = k0 + j * dk / H, v = score(c, k); if (v > best[2]) best = [c, k, v]; } };
  look(tilt, 0, 0.004, 0.012, 24, 6);
  look(best[0], best[1], 0.001, 0.003, 4, 4);
  const [c, k] = best;
  return { words: words.map((w) => ({ ...w, y: at(w, c, k) })), slope: (y) => c + k * y };
}

/**
 * pages: [[palavras]], com y a crescer para baixo. today: nenhum dia depois deste conta como colheita.
 * again: nas páginas lidas de imagens, as outras leituras: again[página] = Map(linha de toRows -> [palavras, palavras?]). pages[i].fresh: as colunas desta página não estão no mesmo sítio das da anterior.
 * -> { date, sure, items: [{ name, value, unit, key?, from?, unsure, doubt?, at? }], twice: [nomes], missed: [nomes], older }
 */
export function parseReport(pages, today, again = []) {
  const comma = commaDecimals(pages.flat()), all = [], got = new Map(), twice = new Set(), missed = new Set();
  let table = null, place = '', older = false, colDate = null;
  for (const [page, words] of pages.entries()) { if (words.fresh) table = null; for (const [nth, row] of toRows(words).entries()) {
    const more = (again[page]?.get(nth) || []).filter((l) => l.length).map((l) => toRows(l.map((w) => ({ ...w, y: row.y, h: row.h })))[0]);
    all.push(more[0] || row);
    const h = (more[0] && header(more[0])) || header(row);
    if (h) { table = h; if (h.date && h.date <= today) colDate = h.date; older ||= h.cols.some((c) => c.kind === 'prev'); continue; }
    const t = plain(row.words.map((w) => w.text).join(' '));
    if (!/\d/.test(t) && t.split(' ').length <= 6 && !row.words.some((w) => w.gap)) { if (OUTSIDE.test(t)) place = /urin/.test(t) ? 'urina' : t.match(OUTSIDE)[0]; else if (BLOOD.test(t)) place = ''; }
    let list = readRow(row, table, comma, got.size > 0, !!again[page]);
    if (again[page]) {
      const [b, c] = [more[0], more[1]].map((m) => (m ? readRow(m, table, comma, got.size > 0, true) : []));
      list = settle(list, b, c);
      if (!list.length && table && (t.match(/\d+/g) || []).length > 1 && !DENY.test(t) && !datesIn(t).length) missed.add(/[a-z]{3}/i.test(row.words[0].text) ? cells(row.words)[0].text : 'uma linha sem nome');
      for (const it of list) { it.at = { page, y: row.y, h: row.h, x: it.x, w: it.w }; delete it.x; delete it.w; }
    }
    if (!list.length && /\d/.test(t) && !DENY.test(t)) { const c = cells(row.words)[0].text, k = KNOWN.find(([, re]) => re.test(bareName(c))); if (k && !place) missed.add(c); }
    for (const it of list) {
      if (place && !OUTSIDE.test(plain(it.name))) it.name += ` (${place})`;
      const out = OUTSIDE.test(plain(it.name)), f = out ? null : toField(it.name, it.value, it.unit);
      if (f && typeof f.value === 'number') { it.key = f.key; if (f.factor !== 1) it.from = `${String(it.value).replace('.', ',')} ${it.unit}`; it.value = f.value; }
      // Numa imagem, um nome conhecido sem unidade legível: diz-se qual é a unidade da app, e a pessoa confirma.
      else if (!out && it.at && !it.unit && typeof it.value === 'number' && KNOWS(it.name)) { it.key = KNOWS(it.name)[0]; it.doubt = { ...it.doubt, unit: true }; }
      const id = it.key || `${plain(it.name)}|${unitKey(it.unit)}`, old = got.get(id);
      if (old) { if (old.value !== it.value) twice.add(it.name); } else got.set(id, it);
    }
  } }
  const items = [...got.values()], d = colDate ? { date: colDate, sure: true } : drawDate(all, today);
  return { date: d?.date || null, sure: !!d?.sure, items, twice: [...twice], missed: [...missed].filter((n) => !items.some((i) => plain(i.name) === plain(n))), older };
}

/** O desenho das linhas sem o que lá está escrito, para se poder mostrar porque é que não se leu: letras passam a x e algarismos a 0, exceto nos nomes e unidades habituais. */
const USUAL = /^(hemoglobina|hemograma|leucocitos|neutrofilos|plaquetas|creatinina|acido|urico|ldh|potassio|pcr|proteina|hematologia|bioquimica|analises?|exames?|parametros?|resultados?|unidades?|unid|valor|valores|referencia|anterior|colheita|data|metodo|urina)$/;
const hide = (w) => (isUnit(w) ? w : USUAL.test(plain(w).replace(/[^a-z]/g, '')) ? w.replace(/\d/g, '0') : w.replace(/\p{L}/gu, 'x').replace(/\d/g, '0'));
export const outline = (pages) => pages.map((ws, i) => `Página ${i + 1}\n${toRows(ws).map((r) => r.words.map((w) => (w.gap ? '| ' : '') + hide(w.text)).join(' ')).join('\n')}`).join('\n');
