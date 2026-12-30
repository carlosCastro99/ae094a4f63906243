// Acesso a dados. Ver CONTRACT.md.
// Notas para quem usa esta API:
//  - put(store,obj) grava o objeto inteiro. Para alterar só alguns campos de um registo que outro ecrã também
//    altera (days, photos, settings), usar update(store, id, fn): leitura + alteração + escrita na mesma transação.
//  - Foto principal do dia: campo photos.main === true. Usar mainPhoto(listaDoDia) ou mainPhotosByDate(lista)
//    (só kind 'diaria'); sem nenhuma marcada, vale a mais recente do dia.
//  - photos e audio: a imagem grava-se uma só vez, com put; os outros campos mudam com update, setMainPhoto e markBackedUp.
//  - Erros de escrita: a promessa rejeita E é emitido 'db:error' (app.js mostra uma faixa ao utilizador).
import { moodsOf, setMoods } from './mood.js';
import { painsOf, setPains } from './dor.js';
export const STORES = ['settings', 'days', 'measures', 'photos', 'audio', 'events', 'meds', 'doses', 'labs', 'questions'];
const WITH_DATE = ['measures', 'photos', 'audio', 'events', 'doses', 'labs', 'questions'];
// Nome com prefixo próprio: a origem (github.io) é partilhada com outros projetos.
const NAME = 'diario-pwa', VERSION = 1;
const BLOBS = ['photos', 'audio'];
const KEYS = 'keys'; // interno: chave do backup. Nunca entra em STORES nem em backups.

let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const rq = indexedDB.open(NAME, VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      for (const s of STORES) {
        if (db.objectStoreNames.contains(s)) continue;
        const st = db.createObjectStore(s, { keyPath: 'id' });
        if (WITH_DATE.includes(s)) st.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: 'id' });
    };
    rq.onsuccess = () => {
      const db = rq.result;
      db.onclose = () => { dbp = null; };
      db.onversionchange = () => { db.close(); dbp = null; };
      resolve(db);
    };
    rq.onerror = () => reject(rq.error);
    rq.onblocked = () => reject(new Error('A base de dados está ocupada por outra janela da app.'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}

// O iOS pode cortar a ligação à base quando a app fica em segundo plano: reabrir e repetir uma vez.
const lostConnection = e => e && (e.name === 'InvalidStateError' || (e.name === 'UnknownError' && /connection|lost|closing/i.test(e.message || '')));

async function run(stores, mode, fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      const db = await open();
      return await new Promise((resolve, reject) => {
        let tx;
        try { tx = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
        catch (e) { return reject(e); }
        let out, failed = null;
        const fail = e => { failed = failed || e; try { tx.abort(); } catch { /* já terminou */ } };
        tx.oncomplete = () => resolve(typeof out === 'function' ? out() : out);
        tx.onabort = () => reject(failed || tx.error || new Error('A escrita foi interrompida.'));
        tx.onerror = () => { failed = failed || tx.error; };
        try { out = fn(tx, fail); } catch (e) { fail(e); }
      });
    } catch (e) {
      if (attempt === 0 && lostConnection(e)) { dbp = null; continue; }
      throw e;
    }
  }
}

// ---- blobs: gravados como Blob; se o motor falhar, como ArrayBuffer. Devolve-se sempre Blob.
const revive = r => {
  if (r && r.__buf) {
    const { __buf, __type, ...rest } = r;
    return { ...rest, blob: new Blob([__buf], { type: __type }) };
  }
  return r;
};
async function toBuf(o) {
  const { blob, ...rest } = o;
  return { ...rest, __buf: await blob.arrayBuffer(), __type: blob.type };
}
const emit = (store, id) => window.dispatchEvent(new CustomEvent('db:change', { detail: { store, id } }));
const emitError = (error, store) => window.dispatchEvent(new CustomEvent('db:error', { detail: { error, store } }));

const reqOut = rq => () => rq.result;

// ---- fotos e áudio: a linha com o Blob grava-se uma vez e não volta a ser escrita.
// O WebKit guarda cada Blob num ficheiro à parte e, ao regravar a linha, mesmo sem mudar a imagem, pode perdê-lo
// ("The object can not be found here."). Por isso as alterações (principal, data, backup, olhos) ficam num registo
// próprio em KEYS, com todos os campos menos o blob, e juntam-se aqui na leitura.
const isBlobs = s => BLOBS.includes(s);
const mid = (s, id) => `m:${s}/${id}`;
const metaRange = s => IDBKeyRange.bound(`m:${s}/`, `m:${s}/\uffff`);
const join = (row, m) => { const r = revive(row); return r && m ? { ...m.rec, blob: r.blob } : r; };
const bare = r => { const { blob, __buf, __type, ...rest } = r; return rest; };
const putMeta = (tx, s, rec) => tx.objectStore(KEYS).put({ id: mid(s, rec.id), rec: bare(rec) });
/** Lê a linha e as suas alterações dentro de uma transação que inclua KEYS. */
const readRow = (tx, s, id, fn, fail) => {
  const g = tx.objectStore(s).get(id), m = tx.objectStore(KEYS).get(mid(s, id)); // pela ordem dos pedidos, m acaba depois
  m.onsuccess = () => { try { fn(join(g.result, m.result), g.result); } catch (e) { fail(e); } };
};

export async function get(store, id) {
  if (!isBlobs(store)) return run([store], 'readonly', tx => reqOut(tx.objectStore(store).get(id)));
  return run([store, KEYS], 'readonly', (tx, fail) => { let out; readRow(tx, store, id, r => { out = r; }, fail); return () => out; });
}
export async function all(store) {
  if (!isBlobs(store)) return run([store], 'readonly', tx => reqOut(tx.objectStore(store).getAll()));
  return run([store, KEYS], 'readonly', tx => {
    const g = tx.objectStore(store).getAll(), m = tx.objectStore(KEYS).getAll(metaRange(store));
    return () => { const by = new Map(m.result.map(x => [x.rec.id, x])); return g.result.map(r => join(r, by.get(r.id))); };
  });
}
export const byDate = (store, date) => byRange(store, date, date);
export async function byRange(store, from, to) {
  // Nas fotos, a data pode ter mudado depois de gravada a linha: o índice não chega.
  if (isBlobs(store)) return (await all(store)).filter(r => r.date >= from && r.date <= to).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return run([store], 'readonly', tx => {
    const st = tx.objectStore(store), kr = IDBKeyRange.bound(from, to);
    return reqOut(store === 'days' ? st.getAll(kr) : st.index('date').getAll(kr));
  });
}

/** A imagem ou o som ainda se consegue ler? Volta a pedir à base: um Blob lido há mais tempo pode já não servir. */
export async function readBytes(store, id) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await get(store, id);
      if (!r || !r.blob) return null;
      const buf = await r.blob.arrayBuffer();
      if (buf.byteLength && buf.byteLength === r.blob.size) return buf;
    } catch (e) { console.warn('leitura de ' + store, e); }
  }
  return null;
}

export async function put(store, obj) {
  const rec = { ...obj, id: obj.id || uuid(), updatedAt: Date.now() };
  if (!STORES.includes(store)) throw new Error('store desconhecido: ' + store);
  try {
    await write(store, rec);
  } catch (e) { emitError(e, store); throw e; }
  emit(store, rec.id);
  return rec;
}

async function write(store, rec) {
  const isBlob = rec.blob instanceof Blob;
  if (!isBlob) {
    if (isBlobs(store)) throw new Error('falta a imagem ou o som'); // para mudar só campos existe update()
    return run([store], 'readwrite', tx => { tx.objectStore(store).put(rec); });
  }
  const save = o => run([store, KEYS], 'readwrite', tx => { tx.objectStore(store).put(o); tx.objectStore(KEYS).delete(mid(store, rec.id)); });
  const size = rec.blob.size;
  if (!size) throw new Error('O ficheiro está vazio.');
  let ok = false;
  try {
    await save(rec);
    // Reler o que ficou gravado: é a única prova de que a foto existe mesmo.
    const back = await run([store], 'readonly', tx => reqOut(tx.objectStore(store).get(rec.id)));
    ok = (await revive(back).blob.arrayBuffer()).byteLength === size;
  } catch (e) {
    if (e && e.name === 'QuotaExceededError') throw e;
  }
  if (!ok) {
    await save(await toBuf(rec));
  }
}

/**
 * Alteração atómica. fn(atual|undefined) devolve o novo registo (ou undefined para não gravar).
 * Em photos e audio só mudam os outros campos: a imagem fica como está.
 */
export async function update(store, id, fn, { touch = true } = {}) {
  let rec;
  try {
    await run(isBlobs(store) ? [store, KEYS] : [store], 'readwrite', (tx, fail) => {
      rec = undefined;
      const st = tx.objectStore(store);
      const apply = (cur, save) => {
        const next = fn(cur);
        if (!next) return;
        rec = { ...next, id };
        if (touch || !rec.updatedAt) rec.updatedAt = Date.now();
        save(rec);
      };
      if (isBlobs(store)) return readRow(tx, store, id, cur => apply(cur, x => {
        if (!cur) throw new Error('esta foto já não existe');
        putMeta(tx, store, x);
      }), fail);
      const g = st.get(id);
      g.onsuccess = () => { try { apply(g.result, x => st.put(x)); } catch (e) { fail(e); } };
    });
  } catch (e) { emitError(e, store); throw e; }
  if (rec) emit(store, id);
  return rec;
}

export async function del(store, id) {
  try {
    await run([store, KEYS], 'readwrite', tx => {
      tx.objectStore(store).delete(id);
      if (isBlobs(store)) tx.objectStore(KEYS).delete(mid(store, id));
      // Lembrar o que foi apagado, para um registo errado não reaparecer ao restaurar vários backups seguidos.
      const ks = tx.objectStore(KEYS), g = ks.get('deleted');
      g.onsuccess = () => { const r = g.result || { id: 'deleted', map: {} }; r.map[store + '/' + id] = Date.now(); ks.put(r); };
    });
  }
  catch (e) { emitError(e, store); throw e; }
  emit(store, id);
}

/** Restauro: funde várias listas {store:[registos]} numa única transação. Ganha o updatedAt mais recente. Nunca apaga. */
export async function mergeAll(data) {
  const names = STORES.filter(s => data[s] && data[s].length);
  const count = { added: 0, updated: 0, kept: 0, missingBlob: 0 };
  if (!names.length) return count;
  // Fotos que cá estão mas já não abrem: a cópia do backup substitui a imagem, mesmo que o registo daqui seja mais recente.
  const broken = {};
  for (const s of names) {
    broken[s] = new Set();
    if (isBlobs(s)) for (const r of data[s]) if (r.blob && await get(s, r.id) && !await readBytes(s, r.id)) broken[s].add(r.id);
  }
  const attempt = async useBuf => {
    Object.keys(count).forEach(k => { count[k] = 0; });
    const prepared = {};
    for (const s of names) {
      prepared[s] = [];
      for (const r of data[s]) prepared[s].push(r.blob && (useBuf || broken[s].has(r.id)) ? await toBuf(r) : r);
    }
    await run([...names, KEYS], 'readwrite', (tx, fail) => {
      for (const s of names) {
        const st = tx.objectStore(s);
        if (isBlobs(s)) {
          for (const r of prepared[s]) readRow(tx, s, r.id, cur => {
            const rHas = r.blob || r.__buf, newer = !cur || (r.updatedAt || 0) > (cur.updatedAt || 0);
            if (rHas && (!cur || broken[s].has(r.id))) {
              const { blob, __buf, __type } = r, meta = newer ? r : { ...cur, backedUp: true };
              st.put({ ...bare(meta), ...(__buf ? { __buf, __type } : { blob }) });
              tx.objectStore(KEYS).delete(mid(s, r.id));
              cur ? count.updated++ : count.added++;
            } else if (!cur) count.missingBlob++;
            else if (newer) { putMeta(tx, s, r); count.updated++; } // a imagem que cá está mantém-se
            else count.kept++;
          }, fail);
          continue;
        }
        for (const r of prepared[s]) {
          const g = st.get(r.id);
          g.onsuccess = () => {
            try {
              const cur = g.result;
              if (cur && (s === 'days' || s === 'settings')) {
                const m = mergeFields(cur, r);
                if (JSON.stringify(m) === JSON.stringify(cur)) { count.kept++; return; }
                st.put(m); count.updated++; return;
              }
              if (cur && (cur.updatedAt || 0) >= (r.updatedAt || 0)) { count.kept++; return; }
              st.put(r);
              cur ? count.updated++ : count.added++;
            } catch (e) { fail(e); }
          };
        }
      }
    });
  };
  try {
    try { await attempt(false); }
    catch (e) { if (e && e.name === 'QuotaExceededError') throw e; await attempt(true); }
  } catch (e) { emitError(e, 'restauro'); throw e; }
  names.forEach(s => emit(s, null));
  return count;
}

// days e settings: o mesmo dia pode ter sido preenchido em dois sítios. Ganha o mais recente, mas o que nele estiver
// por preencher vem do outro, para que o restauro nunca faça desaparecer um registo.
function mergeFields(a, b) {
  const [n, o] = (a.updatedAt || 0) >= (b.updatedAt || 0) ? [a, b] : [b, a];
  const out = { ...o, ...n };
  for (const k of Object.keys(o)) if (n[k] == null || n[k] === '') out[k] = o[k];
  if (o.symptoms || n.symptoms) {
    out.symptoms = { ...(o.symptoms || {}), ...(n.symptoms || {}) };
    for (const [k, v] of Object.entries(o.symptoms || {})) if (out.symptoms[k] == null) out.symptoms[k] = v;
  }
  if (o.meals || n.meals) {
    const ids = new Set((n.meals || []).map(m => m.id));
    out.meals = [...(n.meals || []), ...(o.meals || []).filter(m => !ids.has(m.id))];
  }
  if (o.moods || n.moods) { // o dia guardado por uma versão anterior também conta, como um momento
    const l = moodsOf(n), ids = new Set(l.map(m => m.id));
    setMoods(out, [...l, ...moodsOf(o).filter(m => !ids.has(m.id))]);
  }
  if (o.dores || n.dores) { // idem para a dor
    const l = painsOf(n), ids = new Set(l.map(m => m.id));
    setPains(out, [...l, ...painsOf(o).filter(m => !ids.has(m.id))]);
  }
  if (o.notes || n.notes) {
    const ids = new Set((n.notes || []).map(m => m.id));
    out.notes = [...(n.notes || []), ...(o.notes || []).filter(m => !ids.has(m.id))];
  }
  if (o.note && n.note && !n.note.includes(o.note)) out.note = n.note + '\n' + o.note;
  return out;
}

/**
 * Marca como guardados em backup, sem mexer em mais nada nem no updatedAt.
 * items: ids, ou pares [id, updatedAt]; com par, só marca se o registo não mudou desde que foi copiado.
 */
export async function markBackedUp(store, items, value = true) {
  await run([store, KEYS], 'readwrite', (tx, fail) => {
    for (const it of items) {
      const [id, ver] = Array.isArray(it) ? it : [it, null];
      readRow(tx, store, id, cur => { if (cur && cur.backedUp !== value && (ver == null || cur.updatedAt === ver)) putMeta(tx, store, { ...cur, backedUp: value }); }, fail);
    }
  });
  emit(store, null);
}

/** Uma só foto principal por dia. */
export async function setMainPhoto(id, date) {
  try {
    await run(['photos', KEYS], 'readwrite', tx => {
      const g = tx.objectStore('photos').getAll(), m = tx.objectStore(KEYS).getAll(metaRange('photos'));
      m.onsuccess = () => {
        const by = new Map(m.result.map(x => [x.rec.id, x]));
        for (const row of g.result) {
          const p = by.get(row.id)?.rec || row, main = p.id === id;
          if (p.kind === 'diaria' && p.date === date && !!p.main !== main) putMeta(tx, 'photos', { ...p, main, updatedAt: Date.now() });
        }
      };
    });
  } catch (e) { emitError(e, 'photos'); throw e; }
  emit('photos', id);
}
export function mainPhoto(list) {
  const d = list.filter(p => p.kind === 'diaria');
  const newest = a => a.sort((x, y) => (y.time || '').localeCompare(x.time || '') || (y.updatedAt || 0) - (x.updatedAt || 0))[0] || null;
  const marked = d.filter(p => p.main).sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
  return marked[0] || newest(d);
}
export function mainPhotosByDate(list) {
  const m = new Map();
  for (const p of list) { if (!m.has(p.date)) m.set(p.date, []); m.get(p.date).push(p); }
  const out = new Map();
  for (const d of [...m.keys()].sort()) { const p = mainPhoto(m.get(d)); if (p) out.set(d, p); }
  return out;
}

export const getKey = id => run([KEYS], 'readonly', tx => reqOut(tx.objectStore(KEYS).get(id)));
export const deletedMap = async () => (await getKey('deleted') || { map: {} }).map;
export const delKey = id => run([KEYS], 'readwrite', tx => { tx.objectStore(KEYS).delete(id); });
export const putKey = obj => run([KEYS], 'readwrite', tx => { tx.objectStore(KEYS).put(obj); });

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const s = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
