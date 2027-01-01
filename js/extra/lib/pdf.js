// Gerador de PDF pequeno, sem dependências. A4, Helvetica (fonte padrão do formato, não embutida)
// com codificação WinAnsi, que cobre todos os acentos do português.
const WIDTHS = {
  regular: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],
  bold: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556],
};

// Bytes 0x80–0x9F do WinAnsi que não coincidem com o Unicode.
const CP1252 = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
const REPLACE = { '≥': '>=', '≤': '<=', '→': '->', '−': '-', '⁹': '^9', '⁶': '^6', 'μ': 'µ', '\u202f': ' ', '\u2009': ' ', '\t': ' ' };

/** Texto -> bytes WinAnsi. O que a fonte não tem (emojis, por exemplo) passa a '?', para não desaparecer sem aviso. */
export function encode(text) {
  const out = [];
  for (const raw of String(text).normalize('NFC')) {
    for (const ch of REPLACE[raw] ?? raw) {
      const c = ch.codePointAt(0);
      if (c === 0xfe0f || c === 0x200d || c === 0x200b) continue;
      if ((c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff)) out.push(c);
      else if (CP1252[c]) out.push(CP1252[c]);
      else if (c >= 32) out.push(63);
    }
  }
  return out;
}

function bytesWidth(bytes, size, bold) {
  const t = bold ? WIDTHS.bold : WIDTHS.regular;
  let w = 0;
  for (const b of bytes) w += t[b - 32] || 0;
  return (w * size) / 1000;
}
export const textWidth = (text, size, bold = false) => bytesWidth(encode(text), size, bold);

/** Quebra em linhas que cabem em maxWidth; palavras maiores do que a linha são partidas. */
export function wrap(text, size, maxWidth, bold = false) {
  const lines = [];
  for (const para of String(text).split(/\r?\n/)) {
    let line = '';
    for (let word of para.split(/ +/)) {
      const tryLine = line ? line + ' ' + word : word;
      if (textWidth(tryLine, size, bold) <= maxWidth) { line = tryLine; continue; }
      if (line) { lines.push(line); line = ''; }
      while (textWidth(word, size, bold) > maxWidth) {
        const chars = [...word];
        let n = chars.length - 1;
        while (n > 1 && textWidth(chars.slice(0, n).join(''), size, bold) > maxWidth) n--;
        if (n < 1) break;
        lines.push(chars.slice(0, n).join(''));
        word = chars.slice(n).join('');
        if (!word) break;
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

const W = 595.28, H = 841.89, M = 48, BOTTOM = 56;
const n2 = (n) => (Math.round(n * 100) / 100).toString();
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export class PDFDoc {
  constructor({ title = 'Resumo', footer = '' } = {}) {
    this.title = title; this.footer = footer;
    this.pages = []; this.images = [];
    this.newPage();
  }
  get width() { return W - 2 * M; }
  get left() { return H - BOTTOM - this.y; } // altura livre na página
  newPage() { this.page = { ops: [], images: [] }; this.pages.push(this.page); this.y = M; }
  need(h) { if (this.y + h > H - BOTTOM) { this.newPage(); return true; } return false; }

  /** Escreve texto com a linha de base em y (a contar de cima). */
  put(text, x, y, { size = 10.5, bold = false, gray = 0.1 } = {}, page = this.page) {
    const hex = encode(text).map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hex) page.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${n2(x)} ${n2(H - y)} Td <${hex}> Tj ET`);
  }
  rule(gray = 0.75) { this.page.ops.push(`${gray} G 0.6 w ${M} ${n2(H - this.y)} m ${n2(W - M)} ${n2(H - this.y)} l S`); }
  space(h) { this.y += h; }

  text(text, { size = 10.5, bold = false, gray = 0.1, indent = 0, after = 3, lead = 1.35 } = {}) {
    for (const line of wrap(text, size, this.width - indent, bold)) {
      this.need(size * lead);
      this.put(line, M + indent, this.y + size, { size, bold, gray });
      this.y += size * lead;
    }
    this.y += after;
  }
  /** Título de secção. Nunca fica sozinho no fundo da página. */
  heading(text, { size = 13, keep = 48 } = {}) {
    this.y += 10;
    this.need(size * 1.35 + 8 + keep);
    this.put(text, M, this.y + size, { size, bold: true });
    this.y += size * 1.35 + 3;
    this.rule(); this.y += 7;
  }
  /** columns: [{label, w (fração), align}] ; rows: [[str]]. O cabeçalho repete-se em cada página. */
  table(columns, rows, { size = 9.5, pad = 4 } = {}) {
    const total = columns.reduce((s, c) => s + c.w, 0);
    // Nenhuma coluna fica mais estreita do que a maior palavra do cabeçalho
    const least = columns.map((c) => Math.max(...c.label.split(/\s+/).map((x) => textWidth(x, size, true))) + 9);
    let ws = columns.map((c) => (c.w / total) * this.width);
    const over = ws.map((w, i) => Math.max(0, w - least[i])), lack = ws.reduce((s, w, i) => s + Math.max(0, least[i] - w), 0);
    const spare = over.reduce((s, v) => s + v, 0);
    if (lack > 0 && spare >= lack) ws = ws.map((w, i) => (w < least[i] ? least[i] : w - (over[i] / spare) * lack));
    const lh = size * 1.3;
    const layout = (cells, bold) => cells.map((c, i) => wrap(c ?? '', size, ws[i] - 8, bold));
    const height = (cells) => Math.max(...cells.map((l) => l.length)) * lh + pad * 2;
    const draw = (cells, bold, from = 0, to = Infinity) => {
      let x = M;
      const part = cells.map((l) => l.slice(from, to));
      cells.forEach((_, i) => {
        part[i].forEach((line, k) => {
          const tw = textWidth(line, size, bold);
          const tx = columns[i].align === 'right' ? x + ws[i] - 8 - tw : x;
          this.put(line, tx, this.y + pad + size + k * lh, { size, bold });
        });
        x += ws[i];
      });
      this.y += height(part);
      this.rule(0.86);
    };
    const head = layout(columns.map((c) => c.label), true);
    const hh = height(head);
    const pageRoom = H - BOTTOM - M - hh;
    const cells = rows.map((r) => layout(r, false));
    this.need(hh + Math.min(cells.length ? height(cells[0]) : 0, pageRoom));
    draw(head, true);
    for (const row of cells) {
      const rh = height(row);
      if (rh > pageRoom) { // linha maior do que uma página: parte-se
        const lines = Math.max(...row.map((l) => l.length));
        let at = 0;
        while (at < lines) {
          let fit = Math.floor((this.left - pad * 2) / lh);
          if (fit < 1) { this.newPage(); draw(head, true); fit = Math.floor((this.left - pad * 2) / lh); }
          draw(row, false, at, at + fit);
          at += fit;
        }
        continue;
      }
      if (this.need(rh)) draw(head, true);
      draw(row, false);
    }
    this.y += 6;
  }
  /** JPEG já codificado (RGB). */
  image(bytes, w, h, { maxW = this.width, maxH = 300, caption = '' } = {}) {
    const k = Math.min(maxW / w, maxH / h);
    const dw = w * k, dh = h * k;
    this.need(dh + (caption ? 18 : 6));
    if (caption) this.text(caption, { size: 9.5, gray: 0.3 });
    const id = this.images.push({ bytes, w, h });
    this.page.images.push(id);
    this.page.ops.push(`q ${n2(dw)} 0 0 ${n2(dh)} ${M} ${n2(H - this.y - dh)} cm /I${id} Do Q`);
    this.y += dh + 12;
  }

  /** Uma imagem por página, ao centro e do tamanho da folha, deitada se a imagem o for. */
  full(bytes, w, h) {
    if (this.page.ops.length) this.newPage();
    const [pw, ph] = this.page.size = w > h ? [H, W] : [W, H], k = Math.min(pw / w, ph / h), id = this.images.push({ bytes, w, h });
    this.page.images.push(id);
    this.page.ops.push(`q ${n2(w * k)} 0 0 ${n2(h * k)} ${n2((pw - w * k) / 2)} ${n2((ph - h * k) / 2)} cm /I${id} Do Q`);
  }

  toBlob() {
    const parts = []; const offsets = []; let pos = 0;
    const push = (d) => { const b = typeof d === 'string' ? latin(d) : d; parts.push(b); pos += b.length; };
    const obj = (id, body, stream) => {
      offsets[id] = pos;
      push(`${id} 0 obj\n${body}\n`);
      if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
      push('endobj\n');
    };
    const count = this.pages.length;
    this.pages.forEach((p, i) => {
      if (p.size) return; // página só com a imagem
      const num = `${i + 1} / ${count}`;
      this.put(this.footer, M, H - 30, { size: 8.5, gray: 0.35 }, p);
      this.put(num, W - M - textWidth(num, 8.5), H - 30, { size: 8.5, gray: 0.35 }, p);
    });
    // 1 catálogo, 2 páginas, 3-4 fontes, 5 info, depois imagens, depois páginas
    const img0 = 6, pg0 = img0 + this.images.length;
    push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R /Lang (pt-PT) /ViewerPreferences << /DisplayDocTitle true >> >>');
    obj(2, `<< /Type /Pages /Count ${count} /Kids [${this.pages.map((_, i) => `${pg0 + i * 2} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    let t = 'feff'; // título em UTF-16BE
    for (let i = 0; i < this.title.length; i++) t += this.title.charCodeAt(i).toString(16).padStart(4, '0');
    obj(5, `<< /Title <${t}> >>`);
    this.images.forEach((im, i) => obj(img0 + i, `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`, im.bytes));
    this.pages.forEach((p, i) => {
      const id = pg0 + i * 2;
      const xo = p.images.length ? ` /XObject << ${p.images.map((n) => `/I${n} ${img0 + n - 1} 0 R`).join(' ')} >>` : '';
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(p.size || [W, H]).join(' ')}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo} >> /Contents ${id + 1} 0 R >>`);
      const s = latin(p.ops.join('\n'));
      obj(id + 1, `<< /Length ${s.length} >>`, s);
    });
    const start = pos, size = pg0 + count * 2;
    let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let i = 1; i < size; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    push(`${x}trailer\n<< /Size ${size} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }
}
