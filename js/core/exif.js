// Leitor mínimo de EXIF: data de captura e orientação. JPEG e, por pesquisa, HEIC.
const dec = (v, o, n) => { let s = ''; for (let i = 0; i < n && o + i < v.byteLength; i++) { const c = v.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s; };

function tiff(v, base) {
  const bo = v.getUint16(base);
  if (bo !== 0x4949 && bo !== 0x4d4d) return null;
  const le = bo === 0x4949, u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  if (u16(base + 2) !== 42) return null;
  const out = {};
  const ifd = (off, sub) => {
    if (off <= 0 || base + off + 2 > v.byteLength) return;
    const n = Math.min(u16(base + off), 500);
    for (let i = 0; i < n; i++) {
      const e = base + off + 2 + i * 12;
      if (e + 12 > v.byteLength) return;
      const tag = u16(e), count = u32(e + 4);
      if (tag === 0x0112) out.orientation = u16(e + 8);
      else if (tag === 0x8769 && !sub) ifd(u32(e + 8), true);
      else if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) out[tag] = dec(v, base + u32(e + 8), Math.min(count, 32));
    }
  };
  ifd(u32(base + 4), false);
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2})/.exec(out[0x9003] || out[0x9004] || out[0x0132] || '');
  const ok = m && +m[1] >= 1990 && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31;
  return { date: ok ? `${m[1]}-${m[2]}-${m[3]}` : null, time: ok ? `${m[4]}:${m[5]}` : null, orientation: out.orientation || 1 };
}

/** Data no nome do ficheiro (IMG-20260314-WA0001, 2026-03-14 at 10.22): recurso para fotos que perderam os metadados. */
export function nameDate(name) {
  const m = /(?:^|\D)((?:19|20)\d{2})([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/.exec(name || '');
  return m ? `${m[1]}-${m[3]}-${m[4]}` : null;
}

/** -> {date:'YYYY-MM-DD'|null, time:'HH:MM'|null, orientation:1..8}. Nunca lança erro. */
export async function readExif(file) {
  const none = { date: null, time: null, orientation: 1 };
  try {
    const v = new DataView(await file.slice(0, 1 << 20).arrayBuffer());
    if (v.byteLength > 4 && v.getUint16(0) === 0xffd8) {
      let o = 2;
      while (o + 10 < v.byteLength) {
        if (v.getUint8(o) !== 0xff) break;
        const marker = v.getUint8(o + 1);
        if (marker === 0xff) { o++; continue; }
        if (marker === 0xda || marker === 0xd9) break;
        const len = v.getUint16(o + 2);
        if (marker === 0xe1 && v.getUint32(o + 4) === 0x45786966) return tiff(v, o + 10) || none;
        o += 2 + len;
      }
      return none;
    }
    if (dec(v, 4, 4) === 'ftyp') { // HEIC: procurar "Exif\0\0" seguido de um cabeçalho TIFF
      const b = new Uint8Array(await file.arrayBuffer()), w = new DataView(b.buffer);
      for (let i = 0; i + 14 < b.length; i++) {
        if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && !b[i + 4] && !b[i + 5]) {
          const r = tiff(w, i + 6); if (r) return r;
        }
      }
    }
  } catch (e) { console.warn('EXIF ilegível', e); }
  return none;
}

/** Cópia JPEG com a data e hora da foto nos metadados, para ficar no dia certo fora da app. Se não for JPEG, devolve o original. */
export async function withDate(blob, date, time) {
  const b = new Uint8Array(await blob.arrayBuffer());
  if (b[0] !== 0xff || b[1] !== 0xd8 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return blob;
  const head = new Uint8Array(4 + 6 + 96), v = new DataView(head.buffer), T = 10; // marcador e tamanho, "Exif", TIFF
  v.setUint16(0, 0xffe1); v.setUint16(2, head.length - 2); v.setUint32(4, 0x45786966);
  const u16 = (o, x) => v.setUint16(T + o, x, true), u32 = (o, x) => v.setUint32(T + o, x, true);
  const tag = (o, id, type, n, x) => { u16(o, id); u16(o + 2, type); u32(o + 4, n); u32(o + 8, x); };
  const when = `${date.replace(/-/g, ':')} ${/^\d{2}:\d{2}$/.test(time) ? time : '12:00'}:00`;
  u16(0, 0x4949); u16(2, 42); u32(4, 8);
  u16(8, 2); tag(10, 0x0132, 2, 20, 38); tag(22, 0x8769, 4, 1, 58);
  u16(58, 1); tag(60, 0x9003, 2, 20, 76);
  for (let i = 0; i < when.length; i++) { v.setUint8(T + 38 + i, when.charCodeAt(i)); v.setUint8(T + 76 + i, when.charCodeAt(i)); }
  return new Blob([b.subarray(0, 2), head, b.subarray(2)], { type: 'image/jpeg' });
}
