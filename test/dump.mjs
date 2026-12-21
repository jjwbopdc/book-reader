// node test/dump.mjs file.pdf [from] [to]   prints the extracted blocks for a page range
import * as pdfjs from '../vendor/pdfjs/pdf.min.js';
import fs from 'node:fs';
import { readPage, buildBook, readOutline } from '../js/extract.js';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
const [, , file, from = 1, to = 1e9] = process.argv;
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0, fontExtraProperties: true }).promise;
const pages = [], t0 = Date.now();
for (let i = +from; i <= Math.min(doc.numPages, +to); i++) { const p = await doc.getPage(i); pages.push(await readPage(p, pdfjs.OPS)); p.cleanup(); }
const ol = (await readOutline(doc)).filter(o => o.page >= from && o.page <= to);
const b = buildBook(pages, ol);
const kinds = {}; b.blocks.forEach(x => kinds[x.k] = (kinds[x.k] || 0) + 1);
if (!process.env.QUIET) for (const x of b.blocks) console.log(`${x.pg} ${x.k}${x.l || ''}${x.c ? 'c' : ''} | ${x.r ? x.r.map(([t, f]) => f & ~4 ? `{${f}:${t}}` : t).join('') : JSON.stringify(x.fig)}`);
console.log(file, kinds, 'toc', b.toc.length, 'chars', b.chars, 'spaced', b.spaced, 'scanned', b.scanned, `${Date.now() - t0}ms`);
process.exit(0);
