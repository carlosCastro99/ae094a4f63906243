// Abre um PDF neste telemóvel (pdf.js, em vendor/pdf): as palavras com o sítio onde estão, e cada página em imagem. Nada é enviado.
import { canvasBlob } from './util.js';
const DIR = new URL('../../vendor/pdf/', import.meta.url).href;
const MAX_PAGES = 20;

export class PdfError extends Error {}
/** password(tentouAntes): devolve a palavra-passe, ou null para desistir. -> { doc, close } */
export async function openPdf(bytes, password = async () => null) {
  const pdf = await import('../../vendor/pdf/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc = DIR + 'pdf.worker.min.mjs';
  const task = pdf.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, verbosity: 0 });
  let gaveUp = false;
  task.onPassword = (send, why) => { password(why === pdf.PasswordResponses.INCORRECT_PASSWORD).then((p) => { if (p == null) { gaveUp = true; task.destroy(); } else send(p); }); };
  try {
    const doc = await task.promise;
    if (doc.numPages > MAX_PAGES) { await task.destroy(); throw new PdfError(`O PDF tem ${doc.numPages} páginas. O máximo são ${MAX_PAGES}.`); }
    return { doc, util: pdf.Util, close: () => task.destroy().catch(() => {}) };
  } catch (e) {
    if (gaveUp) throw new DOMException('cancelado', 'AbortError');
    if (e instanceof PdfError) throw e;
    if (/InvalidPDF|MissingPDF|FormatError/.test(e?.name)) throw new PdfError('Este ficheiro não é um PDF, ou está danificado.');
    throw e;
  }
}

/** As palavras de uma página: { text, x, y, w, h, run }, em pontos, com y a crescer para baixo. Texto deitado fica de fora. */
export async function pageWords(page, util) {
  const view = page.getViewport({ scale: 1 }), { items } = await page.getTextContent(), out = [];
  items.forEach((it, run) => {
    if (!it.str?.trim()) return;
    const [a, b, , d, x, y] = util.transform(view.transform, it.transform), h = Math.abs(d) || it.height;
    if (Math.abs(b) > Math.abs(a) * 0.1) return;
    const per = it.width / it.str.length;
    for (const m of it.str.matchAll(/\S+/g)) out.push({ text: m[0], x: x + m.index * per, y, w: m[0].length * per, h, run });
  });
  return out;
}

/** A página em imagem, para guardar com as análises e para ler as que são só uma fotografia. -> { blob, w, h } */
export async function pageImage(page, max = 2200) {
  const one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: max / Math.max(one.width, one.height) }), c = document.createElement('canvas');
  c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
  try {
    await page.render({ canvasContext: c.getContext('2d'), viewport, background: '#fff' }).promise;
    return { blob: await canvasBlob(c, 0.88), w: c.width, h: c.height };
  } finally { c.width = c.height = 0; page.cleanup(); }
}
