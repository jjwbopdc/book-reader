// Everything that touches pdf.js: opening files, importing them, drawing parts of pages.
import * as pdfjs from '../vendor/pdfjs/pdf.min.js';
import { readPage, readOutline, buildBook } from './extract.js';

const at = p => new URL('../vendor/pdfjs/' + p, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.js');

export const openPdf = (data, password) => pdfjs.getDocument({
  data, password, verbosity: 0, fontExtraProperties: true, isEvalSupported: false, enableXfa: false,
  cMapUrl: at('cmaps/'), standardFontDataUrl: at('standard_fonts/'), wasmUrl: at('wasm/'), iccUrl: at('iccs/'),
});

export async function extract(doc, onProgress = () => {}) {
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    try { pages.push(await readPage(page, pdfjs.OPS)); }
    catch (e) { // one damaged page should not lose the book: show it as a picture if it will draw
      console.warn('page', i, e);
      const v = page.getViewport({ scale: 1 });
      pages.push({ n: i, W: v.width, H: v.height, chars: 0, segs: [], figs: [{ x0: 0, x1: v.width, top: 0, bot: v.height, kind: 'page' }] });
    }
    page.cleanup();
    onProgress(i / doc.numPages);
  }
  return buildBook(pages, await readOutline(doc));
}

// Draw a rectangle of a page (in PDF points) onto a canvas, `width` device pixels wide.
export async function drawRegion(doc, canvas, { p, x, y, w, h }, width) {
  const page = await doc.getPage(p);
  const scale = Math.min(width / w, Math.sqrt(5e6 / (w * h))); // iOS limits canvas memory
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const viewport = page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale });
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

export async function pageSize(doc, p) {
  const v = (await doc.getPage(p)).getViewport({ scale: 1 });
  return { p, x: 0, y: 0, w: v.width, h: v.height };
}

export async function describe(doc, fileName) {
  let info = {};
  try { info = (await doc.getMetadata()).info || {}; } catch { /* none */ }
  const name = fileName.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim();
  const t = (info.Title || '').trim();
  const usable = t.length > 3 && !/^(microsoft|untitled|document\d*$|slide \d|powerpoint)|\.(docx?|pdf|indd|tex|dvi|qxd|pptx?|xlsx?)$/i.test(t);
  const canvas = document.createElement('canvas');
  await drawRegion(doc, canvas, await pageSize(doc, 1), 480);
  const cover = canvas.toDataURL('image/jpeg', .8);
  const ratio = canvas.width / canvas.height; canvas.width = 0;
  return { title: usable ? t : name, author: (info.Author || '').trim(), cover, ratio };
}
