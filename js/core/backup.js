// Backup cifrado.
// Ficheiro: "DIARIOBK" | u32 tamanho do cabeçalho | cabeçalho JSON (em claro, autenticado) | AES-GCM( u32 | JSON | blobs )
// Cada parte abre sozinha. As fotos já guardadas entram só como metadados (sem imagem) nos backups incrementais.
import { STORES, all, get, update, mergeAll, markBackedUp, getKey, putKey, delKey, deletedMap, uuid, readBytes } from './db.js';
import { moodsOf, moodLabel } from './mood.js';
import { painsOf } from './dor.js';
import { makeZip } from './zip.js';
import { dayNotes } from './days.js';
import { localDate, nowTime, fmtNum } from './util.js';

export const FORMAT = 1, ITER = 600000;
let PART_BYTES = 24 * 1024 * 1024;
export const setPartBytes = n => { PART_BYTES = n; }; // só para testes
const MAGIC = new TextEncoder().encode('DIARIOBK');
const BLOBS = ['photos', 'audio'];
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u => btoa(String.fromCharCode(...u));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const rnd = n => crypto.getRandomValues(new Uint8Array(n));

export const normPhrase = p => p.normalize('NFKC').trim().replace(/\s+/g, ' ');
async function derive(phrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(normPhrase(phrase)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

let memKey = null;
export async function storedKey() { return memKey || (memKey = await getKey('backup') || null); }
/** Define a frase. Se já havia outra, o próximo backup volta a levar todas as fotos. */
export async function setPhrase(phrase) {
  if (normPhrase(phrase).length < 10) throw new Error('a frase tem de ter pelo menos 10 caracteres');
  const had = !!await storedKey();
  const salt = rnd(16), rec = { id: 'backup', salt, iterations: ITER, key: await derive(phrase, salt, ITER), createdAt: Date.now() };
  const iv = rnd(12);
  rec.check = { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, rec.key, enc.encode('diario'))) };
  await putKey(rec);
  memKey = rec;
  await delKey('outbox'); // o que estava por enviar foi cifrado com a frase antiga
  if (had) for (const s of BLOBS) await markBackedUp(s, (await all(s)).map(r => r.id), false);
}
export async function checkPhrase(phrase) {
  const k = await storedKey();
  try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: k.check.iv }, await derive(phrase, k.salt, k.iterations), k.check.ct); return true; }
  catch { return false; }
}

const strip = r => { const { blob, ...m } = r; return { ...m, __blob: { t: blob.type, n: blob.size, missing: true } }; };

// Fotos que não se conseguiram ler desde que a app abriu. Não travam o backup do resto e continuam por guardar:
// volta-se a tentar quando a app reabrir, que é quando o iOS costuma voltar a encontrá-las.
const unread = new Set();
export async function pendingBlobs({ readable = false } = {}) {
  let n = 0;
  for (const s of BLOBS) n += (await all(s)).filter(r => !r.backedUp && !(readable && unread.has(r.id))).length;
  return n;
}

// Impressão digital do conteúdo: muda com qualquer alteração, mas não ao marcar backedUp/lastBackupAt.
const fingerprint = (s, list) => `${s}:${list.length}:${list.reduce((n, r) => n + (r.updatedAt || 0), 0)};`;
export async function currentFingerprint() { let f = ''; for (const s of STORES) f += fingerprint(s, await all(s)); return f; }

/** Prepara o plano: todos os dados na parte 1, fotos e áudio distribuídos por partes de tamanho limitado. */
export async function planBackup({ full = false, partBytes = PART_BYTES } = {}) {
  const createdAt = Date.now(), data = {}, parts = [{ ids: [], bytes: 0 }];
  let fp = '';
  let anyOld = false, count = 0;
  for (const s of STORES) {
    const list = await all(s);
    fp += fingerprint(s, list);
    if (!BLOBS.includes(s)) { data[s] = list; continue; }
    data[s] = list.map(strip);
    for (const r of list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))) {
      if (r.backedUp && !full || unread.has(r.id)) { anyOld = true; continue; }
      let p = parts[parts.length - 1];
      if (p.bytes && p.bytes + r.blob.size > partBytes) parts.push(p = { ids: [], bytes: 0 });
      p.ids.push([s, r.id, r.updatedAt]); p.bytes += r.blob.size; count++;
    }
  }
  return { set: uuid(), createdAt, fp, data, deleted: await deletedMap(), parts, count, full: !anyOld };
}

export async function buildPart(plan, i, fileName) {
  const k = await storedKey();
  if (!k) throw new Error('falta escolher a frase do backup');
  const part = plan.parts[i], data = i === 0 ? { ...plan.data } : {}, blobs = [];
  let off = 0;
  for (const [s, id] of [...part.ids]) {
    const r = await get(s, id);
    if (!r) continue; // apagada entretanto
    const bytes = await readBytes(s, id);
    if (!bytes) { // vai só o registo, sem imagem, e não é marcada como guardada
      unread.add(id); part.ids = part.ids.filter(x => x[1] !== id);
      plan.full = false;
      continue;
    }
    const buf = new Uint8Array(bytes);
    part.ids.find(x => x[1] === id)[2] = r.updatedAt; // versão que vai mesmo no ficheiro
    const { blob, ...meta } = r;
    const rec = { ...meta, backedUp: true, __blob: { o: off, n: buf.length, t: blob.type } };
    data[s] = i === 0 ? data[s].map(x => x.id === id ? rec : x) : [...(data[s] || []), rec];
    blobs.push(buf); off += buf.length;
  }
  const json = enc.encode(JSON.stringify({ app: 'diario', data, deleted: i === 0 ? plan.deleted : {} }));
  const plain = new Uint8Array(4 + json.length + off);
  new DataView(plain.buffer).setUint32(0, json.length, true);
  plain.set(json, 4);
  let p = 4 + json.length;
  while (blobs.length) { const b = blobs.shift(); plain.set(b, p); p += b.length; }
  const iv = rnd(12);
  const head = enc.encode(JSON.stringify({
    v: FORMAT, kdf: 'PBKDF2-SHA256', iter: k.iterations, salt: b64(k.salt), iv: b64(iv),
    set: plan.set, part: i + 1, parts: plan.parts.length, full: plan.full, createdAt: plan.createdAt
  }));
  const pre = new Uint8Array(12 + head.length);
  pre.set(MAGIC); new DataView(pre.buffer).setUint32(8, head.length, true); pre.set(head, 12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: pre }, k.key, plain);
  const d = new Date(plan.createdAt), t = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  const name = fileName || `diario-${localDate(d)}-${t}-${plan.full ? 'completo' : 'novidades'}${plan.parts.length > 1 ? `-parte${i + 1}de${plan.parts.length}` : ''}.diario`;
  return new File([pre, ct], name, { type: 'application/octet-stream' });
}

export const setLastBackup = t => update('settings', 'main', c => ({ ...(c || {}), lastBackupAt: Math.max(t, (c && c.lastBackupAt) || 0) }), { touch: false });
/** Só depois de o utilizador confirmar que o ficheiro ficou guardado. */
export async function confirmPart(plan, i) {
  for (const s of BLOBS) {
    const ids = plan.parts[i].ids.filter(x => x[0] === s).map(x => [x[1], x[2]]);
    if (ids.length) await markBackedUp(s, ids);
  }
  if (i === plan.parts.length - 1) await setLastBackup(plan.createdAt);
}

// ---- restauro
export class PhraseError extends Error {}
async function readHead(file) {
  const bad = new Error(`"${file.name}" não é um backup da MyHealthAdventure`);
  const a = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (a.length < 12 || MAGIC.some((x, i) => a[i] !== x)) throw bad;
  const n = new DataView(a.buffer).getUint32(8, true);
  if (n > 65536) throw bad;
  const pre = new Uint8Array(await file.slice(0, 12 + n).arrayBuffer());
  let head;
  try { head = JSON.parse(dec.decode(pre.subarray(12))); } catch { throw bad; }
  if (head.v !== FORMAT) throw new Error(`"${file.name}" foi criado por uma versão mais recente da app. Atualiza a app primeiro`);
  if (!(head.iter >= 100000 && head.iter <= 1e7)) throw bad;
  return { file, pre, head };
}
async function openFile({ file, pre, head }, key) {
  const ct = await file.slice(pre.length).arrayBuffer();
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(head.iv), additionalData: pre }, key, ct); }
  catch { return null; }
  const n = new DataView(plain).getUint32(0, true), base = 4 + n;
  const { data, deleted = {} } = JSON.parse(dec.decode(new Uint8Array(plain, 4, n)));
  for (const s of BLOBS) data[s] = (data[s] || []).map(r => {
    const { __blob: b, ...m } = r;
    if (!b || b.missing) return m;
    if (base + b.o + b.n > plain.byteLength) throw new Error(`"${file.name}" está incompleto`);
    return { ...m, blob: new Blob([new Uint8Array(plain, base + b.o, b.n)], { type: b.t }) };
  });
  return { data, deleted };
}

/**
 * Restauro em duas passagens: primeiro abre e verifica TODOS os ficheiros, só depois escreve
 * (cada ficheiro numa transação única, do mais antigo para o mais recente). Repetir é inofensivo.
 */
export async function restore(files, phrase, onProgress = () => {}) {
  const heads = [];
  for (const f of files) heads.push(await readHead(f));
  heads.sort((a, b) => a.head.createdAt - b.head.createdAt || a.head.part - b.head.part);
  const keys = new Map(), mine = await storedKey();
  const bad = [], gone = {}, newestDay = new Map();
  let step = 0;
  for (const x of heads) {
    const kid = x.head.salt + x.head.iter;
    if (!keys.has(kid)) {
      if (phrase) keys.set(kid, await derive(phrase, unb64(x.head.salt), x.head.iter));
      else if (mine && b64(mine.salt) + mine.iterations === kid) keys.set(kid, mine.key);
      else throw new PhraseError('É preciso a frase do backup.');
    }
    x.key = keys.get(kid);
    const o = await openFile(x, x.key);
    if (!o) bad.push(x.file.name);
    else {
      for (const [k, t] of Object.entries(o.deleted)) gone[k] = Math.max(gone[k] || 0, t);
      for (const d of o.data.days || []) if ((d.updatedAt || 0) >= (newestDay.get(d.id) ?? -1)) newestDay.set(d.id, d.updatedAt || 0);
    }
    onProgress(++step / (heads.length * 2));
  }
  if (bad.length) throw new PhraseError(`Não abriu: ${bad.join(', ')}. A frase está errada ou o ficheiro está danificado. Nada foi alterado.`);

  const total = { added: 0, updated: 0, kept: 0 }, wanted = { photos: new Set(), audio: new Set() };
  for (const x of heads) {
    const { data } = await openFile(x, x.key);
    // Entre backups da mesma série vale a versão mais recente: não ressuscitar rascunhos nem registos errados
    // apagados. Fotos e áudio são exceção: voltam sempre.
    if (data.days) data.days = data.days.filter(d => (d.updatedAt || 0) === newestDay.get(d.id));
    for (const s of STORES) if (data[s] && !BLOBS.includes(s)) data[s] = data[s].filter(r => !(gone[s + '/' + r.id] >= (r.updatedAt || 0)));
    for (const s of BLOBS) data[s].forEach(r => wanted[s].add(r.id));
    const c = await mergeAll(data);
    for (const k of Object.keys(total)) total[k] += c[k];
    onProgress(++step / (heads.length * 2));
  }
  let missing = 0;
  for (const s of BLOBS) {
    const have = new Set((await all(s)).map(r => r.id));
    for (const id of wanted[s]) if (!have.has(id)) missing++;
  }
  const sets = new Map();
  for (const { head } of heads) sets.set(head.set, { got: (sets.get(head.set)?.got || new Set()).add(head.part), parts: head.parts });
  const missingParts = [...sets.values()].reduce((n, s) => n + s.parts - s.got.size, 0);
  return { ...total, missing, missingParts };
}

// ---- exportação legível
const LABELS = {
  days: 'dias', measures: 'medicoes', events: 'eventos', meds: 'medicamentos', doses: 'tomas', labs: 'analises', questions: 'perguntas'
};
const cell = v => {
  if (v == null) return '';
  if (typeof v === 'number') return fmtNum(v);
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // não deixar a folha de cálculo executar texto como fórmula
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export function csv(rows) {
  const cols = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  return '\ufeff' + [cols.map(cell).join(';'), ...rows.map(r => cols.map(c => cell(r[c])).join(';'))].join('\r\n') + '\r\n';
}
const flat = r => {
  const { updatedAt, meals, moods, dores, notes, others, pdfs, ...o } = r, out = {};
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [a, b] of Object.entries(v)) out[a] = b;
    else out[k] = Array.isArray(v) ? v.join(' ') : v;
  }
  return out;
};
export async function exportZip(onProgress) {
  const data = {}, files = [], ext = t => /mp4|aac/.test(t) ? 'm4a' : /webm/.test(t) ? 'webm' : /ogg/.test(t) ? 'ogg' : 'jpg';
  for (const s of STORES) {
    const list = await all(s);
    const lost = new Set();
    if (BLOBS.includes(s)) for (const r of list) if (!await readBytes(s, r.id)) lost.add(r.id);
    data[s] = list.map(({ blob, ...r }) => {
      if (!blob) return r;
      if (lost.has(r.id)) return { ...r, file: null };
      const dir = s === 'photos' ? 'fotos' : 'audio';
      const file = `${dir}/${r.date}_${(r.time || '').replace(':', '')}${r.kind ? '_' + r.kind : ''}_${String(r.id).slice(0, 8)}.${ext(blob.type)}`;
      files.push({ name: file, data: blob });
      return { ...r, file };
    });
    if (LABELS[s] && list.length) files.push({ name: `${LABELS[s]}.csv`, data: csv(data[s].map(flat)) });
  }
  const meals = data.days.flatMap(d => (d.meals || []).map(m => ({ data: d.id, hora: m.time, refeicao: m.type, quantidade: m.amount, tolerada: m.tolerated, nota: m.note })));
  if (meals.length) files.push({ name: 'refeicoes.csv', data: csv(meals) });
  const moods = data.days.flatMap(d => moodsOf(d).map(m => ({ data: d.id, hora: m.time, mood: moodLabel(m.v), nota: m.note })));
  if (moods.length) files.push({ name: 'mood.csv', data: csv(moods) });
  const pains = data.days.flatMap(d => painsOf(d).map(m => ({ data: d.id, hora: m.time, dor: m.v, nota: m.note })));
  if (pains.length) files.push({ name: 'dor.csv', data: csv(pains) });
  const notes = data.days.flatMap(d => dayNotes(d).map(n => ({ data: d.id, hora: n.time, nota: n.text })));
  if (notes.length) files.push({ name: 'notas.csv', data: csv(notes) });
  const others = data.labs.flatMap(l => (l.others || []).map(o => ({ data: l.date, nome: o.name, valor: o.value, unidade: o.unit })));
  if (others.length) files.push({ name: 'outras-analises.csv', data: csv(others) });
  files.unshift({ name: 'dados.json', data: JSON.stringify(data, null, 2) });
  const blob = await makeZip(files, onProgress);
  return new File([blob], `diario-exportacao-${localDate(new Date())}-${nowTime().replace(':', '')}.zip`, { type: 'application/zip' });
}

/** Chamar diretamente de um toque. 'shared' | 'cancelled' | 'downloaded' */
export async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } // sem title/text: o iOS criaria um ficheiro de texto a mais
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; throw e; }
  }
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}
