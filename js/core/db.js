// Acesso a dados. Ver CONTRACT.md.
// Notas para quem usa esta API:
//  - put(store,obj) grava o objeto inteiro. Para alterar só alguns campos de um registo que outro ecrã também
//    altera (days, photos, settings), usar update(store, id, fn): leitura + alteração + escrita na mesma transação.
//  - Foto principal do dia: campo photos.main === true. Usar mainPhoto(listaDoDia) ou mainPhotosByDate(lista)
//    (só kind 'diaria'); sem nenhuma marcada, vale a mais recente do dia.
//  - Erros de escrita: a promessa rejeita E é emitido 'db:error' (app.js mostra uma faixa ao utilizador).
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

export async function get(store, id) {
  return revive(await run([store], 'readonly', tx => reqOut(tx.objectStore(store).get(id))));
}
export async function all(store) {
  return (await run([store], 'readonly', tx => reqOut(tx.objectStore(store).getAll()))).map(revive);
}
export const byDate = (store, date) => byRange(store, date, date);
export async function byRange(store, from, to) {
  const r = await run([store], 'readonly', tx => {
    const st = tx.objectStore(store), kr = IDBKeyRange.bound(from, to);
    return reqOut(store === 'days' ? st.getAll(kr) : st.index('date').getAll(kr));
  });
  return r.map(revive);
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
  if (!isBlob) return run([store], 'readwrite', tx => { tx.objectStore(store).put(rec); });
  const size = rec.blob.size;
  if (!size) throw new Error('O ficheiro está vazio.');
  let ok = false;
  try {
    await run([store], 'readwrite', tx => { tx.objectStore(store).put(rec); });
    // Reler o que ficou gravado: é a única prova de que a foto existe mesmo.
    const back = await run([store], 'readonly', tx => reqOut(tx.objectStore(store).get(rec.id)));
    ok = (await revive(back).blob.arrayBuffer()).byteLength === size;
  } catch (e) {
    if (e && e.name === 'QuotaExceededError') throw e;
  }
  if (!ok) {
    const alt = await toBuf(rec);
    await run([store], 'readwrite', tx => { tx.objectStore(store).put(alt); });
  }
}

// O iOS pode recusar gravar outra vez um Blob que veio da própria base ("Error preparing Blob/File data..."), mesmo
// que só mude outro campo do registo. Nesse caso repete-se tudo com os bytes copiados: primeiro num Blob novo, depois
// como ArrayBuffer. Cada tentativa é uma transação inteira: se falhar, o que estava gravado fica como estava.
const copies = async (store, ids) => {
  const m = new Map();
  for (const id of ids) {
    const r = await run([store], 'readonly', tx => reqOut(tx.objectStore(store).get(id)));
    if (!r || !(r.blob instanceof Blob)) continue;
    const buf = await r.blob.arrayBuffer();
    if (!buf.byteLength || buf.byteLength !== r.blob.size) throw new Error('uma foto guardada não pôde ser lida');
    m.set(id, { buf, type: r.blob.type });
  }
  return m;
};
async function rewrite(store, ids, fn) {
  let map = null;
  for (let level = 0; ; level++) {
    const fix = r => {
      const c = map && r.blob && map.get(r.id);
      if (!c) return r;
      if (level === 1) return { ...r, blob: new Blob([c.buf], { type: c.type }) };
      const { blob, ...rest } = r;
      return { ...rest, __buf: c.buf, __type: c.type };
    };
    try { return await run([store], 'readwrite', (tx, fail) => fn(tx, fail, fix)); }
    catch (e) {
      if (level === 2 || !BLOBS.includes(store) || (e && e.name === 'QuotaExceededError')) throw e;
      if (!map) { map = await copies(store, await ids()); if (!map.size) throw e; }
      console.warn('regravar com os bytes copiados', e);
    }
  }
}

/** Alteração atómica. fn(atual|undefined) devolve o novo registo (ou undefined para não gravar). */
export async function update(store, id, fn, { touch = true } = {}) {
  let rec;
  try {
    await rewrite(store, () => [id], (tx, fail, fix) => {
      rec = undefined;
      const st = tx.objectStore(store), g = st.get(id);
      g.onsuccess = () => {
        try {
          const next = fn(g.result);
          if (!next) return;
          rec = fix({ ...next, id });
          if (touch || !rec.updatedAt) rec.updatedAt = Date.now();
          st.put(rec);
        } catch (e) { fail(e); }
      };
    });
  } catch (e) { emitError(e, store); throw e; }
  if (rec) emit(store, id);
  return revive(rec);
}

export async function del(store, id) {
  try {
    await run([store, KEYS], 'readwrite', tx => {
      tx.objectStore(store).delete(id);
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
  const attempt = async useBuf => {
    Object.keys(count).forEach(k => { count[k] = 0; });
    const prepared = {}, held = {}; // held: bytes das fotos que já cá estão e que o backup não traz
    for (const s of names) {
      prepared[s] = [];
      held[s] = useBuf && BLOBS.includes(s) ? await copies(s, data[s].filter(r => !r.blob).map(r => r.id)) : new Map();
      for (const r of data[s]) prepared[s].push(useBuf && r.blob ? await toBuf(r) : r);
    }
    await run(names, 'readwrite', (tx, fail) => {
      for (const s of names) {
        const st = tx.objectStore(s);
        for (const r of prepared[s]) {
          const g = st.get(r.id);
          g.onsuccess = () => {
            try {
              const cur = g.result;
              const needsBlob = s === 'photos' || s === 'audio';
              const rHas = r.blob || r.__buf, cHas = cur && (cur.blob || cur.__buf);
              if (cur && (s === 'days' || s === 'settings')) {
                const m = mergeFields(cur, r);
                if (JSON.stringify(m) === JSON.stringify(cur)) { count.kept++; return; }
                st.put(m); count.updated++; return;
              }
              if (cur && (cur.updatedAt || 0) >= (r.updatedAt || 0) && (!needsBlob || cHas || !rHas)) { count.kept++; return; }
              const next = { ...r };
              if (needsBlob && !rHas) {
                if (!cHas) { count.missingBlob++; return; }
                const c = held[s].get(r.id);
                if (c) { next.__buf = c.buf; next.__type = c.type; } else if (cur.blob) next.blob = cur.blob; else { next.__buf = cur.__buf; next.__type = cur.__type; }
              }
              st.put(next);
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
  if (o.note && n.note && !n.note.includes(o.note)) out.note = n.note + '\n' + o.note;
  return out;
}

/**
 * Marca como guardados em backup, sem mexer em mais nada nem no updatedAt.
 * items: ids, ou pares [id, updatedAt]; com par, só marca se o registo não mudou desde que foi copiado.
 */
export async function markBackedUp(store, items, value = true) {
  // Aos poucos: se for preciso copiar os bytes, não ficam todas as fotos em memória ao mesmo tempo.
  for (let i = 0; i < items.length; i += 8) await mark(store, items.slice(i, i + 8), value);
  emit(store, null);
}
const mark = (store, items, value) => rewrite(store, () => items.map(it => Array.isArray(it) ? it[0] : it), (tx, fail, fix) => {
    const st = tx.objectStore(store);
    for (const it of items) {
      const [id, ver] = Array.isArray(it) ? it : [it, null], g = st.get(id);
      g.onsuccess = () => { if (g.result && g.result.backedUp !== value && (ver == null || g.result.updatedAt === ver)) st.put(fix({ ...g.result, backedUp: value })); };
    }
  });

/** Uma só foto principal por dia. */
export async function setMainPhoto(id, date) {
  try {
    await rewrite('photos', async () => (await byDate('photos', date)).map(p => p.id), (tx, fail, fix) => {
      const st = tx.objectStore('photos'), g = st.index('date').getAll(date);
      g.onsuccess = () => {
        for (const p of g.result) {
          const main = p.id === id;
          if (p.kind === 'diaria' && !!p.main !== main) st.put(fix({ ...p, main, updatedAt: Date.now() }));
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
