// ZIP sem compressão (as fotos já vêm comprimidas).
const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };

/** entries: [{name, data: string|Blob}]. Lê um ficheiro de cada vez. */
export async function makeZip(entries, onProgress) {
  const enc = new TextEncoder(), parts = [], central = [], now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  let off = 0, csize = 0, i = 0;
  for (const { name, data } of entries) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const bytes = new Uint8Array(await blob.arrayBuffer()), n = enc.encode(name), crc = crc32(bytes);
    const head = (sig, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let p = 0;
      const u16 = x => { v.setUint16(p, x, true); p += 2; }, u32 = x => { v.setUint32(p, x, true); p += 4; };
      u32(sig); if (extra) u16(20);
      u16(20); u16(0x0800); u16(0); u16(time); u16(date); u32(crc); u32(bytes.length); u32(bytes.length); u16(n.length); u16(0);
      if (extra) { u16(0); u16(0); u16(0); u32(0); u32(off); }
      return v.buffer;
    };
    central.push(head(0x02014b50, true), n); csize += 46 + n.length;
    parts.push(head(0x04034b50, false), n, blob);
    off += 30 + n.length + bytes.length;
    if (off > 0xf0000000) throw new Error('a exportação é demasiado grande para um único ZIP');
    onProgress && onProgress(++i / entries.length);
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e.buffer], { type: 'application/zip' });
}
