// Turns a PDF into a flat list of reflowable blocks.
//
// This file has no dependency on the page or on storage, so the same logic can be
// reused elsewhere (it runs unchanged in Node, which is how the tests exercise it).
//
//   readPage(page, OPS)       one pdf.js page  -> positioned text segments and figures
//   buildBook(pages, outline) all those pages  -> { blocks, toc, stats }
//
// A block is { k, pg, t, r?, l?, c?, fig? }
//   k    'h' heading, 'p' paragraph, 'li' list item, 'pre' code, 'note' footnote, 'fig' picture
//   pg   source page number, t = distance from the top of that page
//   r    text runs: [text, flags]; flags are the F_* bits below
//   fig  { p, x, y, w, h, kind }: a rectangle of page p to draw in place of text

export const F_BOLD = 1, F_ITALIC = 2, F_MONO = 4, F_SUP = 8, F_SUB = 16;
export const EXTRACT_VERSION = 1;

const LIGATURES = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
const ACCENTS = { '¨': '\u0308', '´': '\u0301', '`': '\u0300', 'ˆ': '\u0302', '˜': '\u0303' };
const BULLET = /^[•◦▪▫■□●○‣⁃∙·➢➤►✓✔–—*-]\s/;
const NUMBERED = /^(\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivx]{1,5}[.)]|\[\d{1,3}\])\s/;
const LONE_MARKER = /^([•◦▪▫■□●○‣⁃∙·➢➤►✓✔–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivx]{1,5}[.)]|\[\d{1,3}\]|\d{1,2}(\.\d{1,3}){1,4}\.?|\d{1,2})$/;
const CAPTION = /^(fig(ure)?|table|chart|plate|diagram|drawing|photo)\b/i;
const LEADERS = /(\s*[.·…_]){4,}\s*/;

const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const clean = s => s.replace(/[ﬀ-ﬆ]/g, c => LIGATURES[c] || c)
  .replace(/[\uf0b7\uf0a7\uf076\uf0d8\uf0a8\uf0fc\uf06e\uf071\uf02d]/g, '•') // Word's Symbol and Wingdings bullets
  .replace(/[\u00a0\u2000-\u200a\u202f\u3000\t\r\n]/g, ' ')
  .replace(/[\u0000-\u001f\u200b-\u200f\ufeff]/g, '');
// Older TeX files print accents as separate characters: na¨ıve -> naïve
const accents = s => s.replace(/(\p{L})([¨´`ˆ˜])\s?(ı|[a-zA-Z])/gu, (m, l, a, c) => l + (c === 'ı' ? 'i' : c) + ACCENTS[a]).normalize('NFC');
const textOf = runs => runs.map(r => r[0]).join('');

// ---------------------------------------------------------------- one page

function fontFlags(page, id) {
  let name = '', mono = false, bold = false, italic = false;
  try {
    const f = page.commonObjs.get(id);
    name = (f.name || '').replace(/^[A-Z]{6}\+/, '');
    mono = !!f.isMonospace; bold = !!f.bold; italic = !!f.italic;
  } catch { /* the font was not needed for drawing */ }
  // Symbol fonts are often fixed width too, so go by name when there is one.
  if (name) mono = /mono|courier|consol|menlo|monaco|typewriter|cmtt|cmsltt|cmitt|lmtt|lettergothic|inconsolata|sourcecode|firacode|1mn|beramono/i.test(name);
  if (/bold|black|heavy|semibold|demi|cmbx|cmssbx|medi(?!um)|-bd|,bd/i.test(name)) bold = true;
  if (/ital|obli|slant|cmti|cmsl|cmmi|-it\b/i.test(name)) italic = true;
  return (bold ? F_BOLD : 0) | (italic ? F_ITALIC : 0) | (mono ? F_MONO : 0);
}

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

function boxOf(m, x0, y0, x1, y1) {
  const xs = [], ys = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
    xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]);
  }
  return { x0: Math.min(...xs), x1: Math.max(...xs), top: Math.min(...ys), bot: Math.max(...ys) };
}

// Where the page draws pictures and line work, in top-down page coordinates.
function drawings(ops, OPS, base, W, H) {
  const out = [], stack = [];
  let m = base, fill = '#000000', inAnnot = 0;
  const add = (b, img) => {
    b.x0 = Math.max(0, b.x0); b.top = Math.max(0, b.top); b.x1 = Math.min(W, b.x1); b.bot = Math.min(H, b.bot);
    if (b.x1 >= b.x0 && b.bot >= b.top) out.push({ ...b, img, n: 1 });
  };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const a = ops.argsArray[i];
    switch (ops.fnArray[i]) {
      case OPS.save: stack.push([m, fill]); break;
      case OPS.restore: if (stack.length) [m, fill] = stack.pop(); break;
      case OPS.transform: m = mul(m, a); break;
      case OPS.paintFormXObjectBegin: stack.push([m, fill]); if (a?.[0]) m = mul(m, a[0]); break;
      case OPS.paintFormXObjectEnd: if (stack.length) [m, fill] = stack.pop(); break;
      case OPS.beginAnnotation: inAnnot++; break;
      case OPS.endAnnotation: inAnnot--; break;
      case OPS.setFillRGBColor: fill = typeof a[0] === 'string' ? a[0] : ''; break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject:
        if (!inAnnot) add(boxOf(m, 0, 0, 1, 1), true); break;
      case OPS.constructPath: {
        const mm = a[2];
        if (inAnnot || !mm || a[0] === OPS.endPath || !isFinite(mm[0]) || mm[2] < mm[0]) break;
        if ((a[0] === OPS.fill || a[0] === OPS.eoFill) && fill.toLowerCase() === '#ffffff') break;
        const b = boxOf(m, mm[0], mm[1], mm[2], mm[3]);
        if (b.x1 - b.x0 > .85 * W && b.bot - b.top > .85 * H) break; // page background or border
        add(b, false);
      }
    }
  }
  return out;
}

function cluster(boxes, pad) {
  let list = boxes;
  for (let pass = 0; pass < 8; pass++) {
    const next = [];
    for (const b of list) {
      const hit = next.find(c => b.x0 <= c.x1 + pad && b.x1 >= c.x0 - pad && b.top <= c.bot + pad && b.bot >= c.top - pad);
      if (hit) {
        hit.x0 = Math.min(hit.x0, b.x0); hit.x1 = Math.max(hit.x1, b.x1);
        hit.top = Math.min(hit.top, b.top); hit.bot = Math.max(hit.bot, b.bot);
        hit.n += b.n; hit.img ||= b.img;
      } else {
        if (next.length > 1500) return next;
        next.push({ ...b });
      }
    }
    if (next.length === list.length) return next;
    list = next;
  }
  return list;
}

function segments(items, styles, page, T) {
  const flagsFor = {}, segs = [];
  let s = null;
  for (const it of items) {
    if (it.str === undefined) continue;
    const m = mul(T, it.transform), size = Math.hypot(m[2], m[3]);
    const str = clean(it.str);
    if (!str || !size) continue;
    if (Math.abs(m[1]) > .3 * Math.abs(m[0])) { s = null; continue; } // sideways text: margin stamps, watermarks
    const x0 = m[4], y = m[5], x1 = x0 + it.width, blank = !str.trim();
    const f = flagsFor[it.fontName] ??= { v: fontFlags(page, it.fontName) };
    const em = s ? Math.max(s.size, size) : size, gap = s ? x0 - s.x1 : 0;
    const joins = s && Math.abs(y - s.y) < .45 * em && gap > -.6 * em && gap < 1.15 * em;
    if (!joins) {
      if (blank) continue;
      s = { x0, x1, y, size, w: 0, runs: [] };
      segs.push(s);
    } else if (blank) { // spacing only counts once something follows it
      s.sp = true; continue;
    }
    let flags = f.v;
    if (joins) {
      if (size > s.size * 1.25 && s.w < 4) { s.runs.forEach(r => r[1] |= y > s.y + .1 * size ? F_SUP : 0); s.size = size; s.y = y; s.w = 0; }
      else if (size < s.size * .82) {
        if (y < s.y - .15 * s.size) flags |= F_SUP; else if (y > s.y + .08 * s.size) flags |= F_SUB;
      }
    }
    const last = s.runs.at(-1);
    let space = last && (s.sp || gap > .17 * em) && !/\s$/.test(last[0]) && !/^\s/.test(str) ? ' ' : '';
    if (space && flags & F_MONO) space = ' '.repeat(Math.max(1, Math.round(gap / (it.width / str.length))));
    s.sp = false;
    if (last && last[1] === flags) last[0] += space + str;
    else { if (space) last[0] += space; s.runs.push([str, flags]); }
    if (!(flags & (F_SUP | F_SUB))) { if (size > s.size) s.size = size; s.w += str.length; }
    s.x1 = Math.max(s.x1, x1);
  }
  for (const g of segs) {
    g.runs[0][0] = g.runs[0][0].trimStart(); g.runs.at(-1)[0] = g.runs.at(-1)[0].trimEnd();
    g.runs = g.runs.filter(r => r[0]); g.runs.forEach(r => r[0] = accents(r[0]));
    g.text = textOf(g.runs);
    g.top = g.y - .8 * g.size; g.bot = g.y + .22 * g.size;
    const n = f => g.runs.reduce((a, r) => a + (r[1] & f ? r[0].length : 0), 0) / (g.text.length || 1);
    g.mono = n(F_MONO) > .85; g.bold = n(F_BOLD) > .85;
  }
  return segs.filter(g => g.text);
}

export async function readPage(page, OPS) {
  const vp = page.getViewport({ scale: 1 }), W = vp.width, H = vp.height;
  const ops = await page.getOperatorList(); // first: this is what makes font names available
  const tc = await page.getTextContent();
  let segs = segments(tc.items, tc.styles, page, vp.transform)
    .filter(s => s.x1 > 0 && s.x0 < W && s.y > 0 && s.top < H);
  // Bold is often faked by printing the same words twice, slightly offset.
  const seen = new Map();
  segs = segs.filter(s => {
    const k = s.text, p = seen.get(k);
    if (p && Math.abs(p.x0 - s.x0) < 1.5 && Math.abs(p.y - s.y) < 1.5) return false;
    seen.set(k, s); return true;
  });
  const n = page.pageNumber, chars = segs.reduce((a, s) => a + s.text.length, 0);
  const junk = segs.reduce((a, s) => a + (s.text.match(/[\ufffd\ue000-\uf8ff]/g)?.length || 0), 0);
  segs = segs.filter(s => !/^[\ufffd\ue000-\uf8ff\s]+$/.test(s.text)); // icon-font glyphs
  const draws = drawings(ops, OPS, vp.transform, W, H);
  const covers = draws.some(d => d.img && (d.x1 - d.x0) * (d.bot - d.top) > .75 * W * H);
  const whole = { n, W, H, chars: 0, segs: [], figs: [{ x0: 0, x1: W, top: 0, bot: H, kind: 'page' }] };
  if (covers && chars < 200) return whole;              // scan, or a full-page cover picture
  if (chars > 40 && junk > .2 * chars) return whole;    // text without usable character codes
  const figs = [];
  if (draws.length) {
    const boxes = covers ? draws.filter(d => (d.x1 - d.x0) * (d.bot - d.top) < .75 * W * H) : draws;
    for (const c of cluster(boxes, 5)) {
      const w = c.x1 - c.x0, h = c.bot - c.top;
      if (c.img ? (w < 45 || h < 30) : (c.n < 4 || w < 90 || h < 35)) continue;
      const inside = segs.filter(s => (s.x0 + s.x1) / 2 > c.x0 && (s.x0 + s.x1) / 2 < c.x1 && s.y > c.top && s.y < c.bot + 2);
      const prose = inside.filter(s => s.text.length > 38 && s.x1 - s.x0 > .55 * w).length;
      const mono = inside.filter(s => s.mono).length;
      if (inside.length && (prose > 1 && prose > .12 * inside.length || prose > .3 * inside.length || mono > .5 * inside.length)) continue;
      figs.push({ x0: c.x0, x1: c.x1, top: c.top, bot: c.bot, kind: c.img ? 'image' : 'drawing' });
    }
  }
  return { n, W, H, chars, segs, figs };
}

// ---------------------------------------------------------------- whole book

function bodySize(pages) {
  const h = new Map();
  for (const p of pages) for (const s of p.segs) {
    if (s.mono) continue;
    const k = Math.round(s.size * 4) / 4; h.set(k, (h.get(k) || 0) + s.text.length);
  }
  return [...h].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
}

// How far a printed page number at either end of a line is from the PDF's own page count.
const folio = (t, n) => [t.match(/^\d{1,4}\b/), t.match(/\b\d{1,4}$/)].filter(Boolean).map(m => m[0] - n);

// Running heads, page numbers and other text repeated in the margins.
function dropFurniture(pages) {
  const edge = pages.map(p => {
    const rows = new Map();
    for (const s of p.segs) {
      const top = s.y < .13 * p.H, low = s.y > .87 * p.H;
      if (top || low) { const k = Math.round(s.y / 3); (rows.get(k) || rows.set(k, []).get(k)).push(s); }
    }
    return [...rows.values()].map(r => ({
      segs: r, off: folio(r.sort((a, b) => a.x0 - b.x0).map(s => s.text).join(' '), p.n), y: r[0].y, low: r[0].y > p.H / 2,
      key: r.sort((a, b) => a.x0 - b.x0).map(s => s.text).join(' ').toLowerCase().replace(/\b[ivxlc]+\b|\d+/g, '#').replace(/\s+/g, ' '),
    }));
  });
  pages.forEach((p, i) => {
    const gone = new Set(), ys = p.segs.map(s => s.y), min = Math.min(...ys), max = Math.max(...ys);
    for (const r of edge[i]) {
      const number = /^\W*(page )?#(\W+(of )?#)?\W*$/.test(r.key) && (r.low ? r.y > max - 3 : r.y < min + 3);
      let same = 0;
      for (let d = 1; d <= 6; d++) for (const j of [i - d, i + d])
        if (edge[j]?.some(q => q.key === r.key && q.low === r.low && Math.abs(q.y - r.y) < 4)) same++;
      // Chapter titles change, but the page number beside them keeps counting.
      const counts = r.off.length && [-2, -1, 1, 2].some(d => edge[i + d]?.some(q => Math.abs(q.y - r.y) < 4 && q.off.some(o => r.off.includes(o))));
      if (counts || number || same >= 2) r.segs.forEach(s => gone.add(s));
    }
    if (gone.size) p.segs = p.segs.filter(s => !gone.has(s));
  });
}

function dropCaps(p, body) {
  for (const s of p.segs) {
    if (s.text.length > 2 || s.size < 1.8 * body || !/^["“‘]?[A-Z]$/.test(s.text)) continue;
    const next = p.segs.filter(q => q !== s && q.x0 >= s.x1 - 3 && q.x0 < s.x1 + 2 * body && q.y > s.top - 2 && q.y <= s.y + 2)
      .sort((a, b) => a.y - b.y)[0];
    if (!next) continue;
    const beside = p.segs.filter(q => q !== s && Math.abs(q.x0 - next.x0) < 4 && q.y >= next.y && q.y <= s.y + 2);
    next.runs[0][0] = s.text + next.runs[0][0]; next.text = s.text + next.text;
    beside.forEach(q => q.x0 = s.x0);
    s.gone = true;
  }
  p.segs = p.segs.filter(s => !s.gone);
}

// Split boxes into columns of text, in reading order.
function columns(boxes, depth = 0) {
  const whole = split(boxes, depth);
  if (whole || boxes.length < 12 || depth > 3) return whole || [boxes];
  // No split fits the full height. A table may sit above or below two columns of text,
  // so cut across at the larger vertical gaps and try each part on its own.
  const sorted = [...boxes].sort((a, b) => a.top - b.top), gaps = [];
  let low = sorted[0].bot;
  sorted.forEach((b, i) => { if (b.top > low + 2) gaps.push([b.top - low, i]); low = Math.max(low, b.bot); });
  for (const [, i] of gaps.sort((a, b) => b[0] - a[0]).slice(0, 8)) {
    const a = sorted.slice(0, i), b = sorted.slice(i), sa = split(a, depth + 1), sb = split(b, depth + 1);
    if (sa || sb) return [...(sa || columns(a, depth + 1)), ...(sb || columns(b, depth + 1))];
  }
  return [boxes];
}

function split(boxes, depth) {
  if (boxes.length < 8 || depth > 4) return null;
  const x0 = Math.min(...boxes.map(b => b.x0)), x1 = Math.max(...boxes.map(b => b.x1)), w = x1 - x0;
  let best = null;
  for (let x = x0 + .22 * w; x < x0 + .78 * w; x += 2) {
    let cross = 0, l = -Infinity, r = Infinity, nl = 0, nr = 0;
    for (const b of boxes) {
      if (b.x1 <= x) { nl++; l = Math.max(l, b.x1); } else if (b.x0 >= x) { nr++; r = Math.min(r, b.x0); } else cross++;
    }
    if (nl < 4 || nr < 4 || cross > .5 * Math.min(nl, nr) + 2) continue;
    if (!best || cross < best.cross || cross === best.cross && r - l > best.gap) best = { cross, x: (l + r) / 2, gap: r - l };
  }
  if (!best || best.gap < 5) return null;
  const { x } = best, left = boxes.filter(b => b.x1 <= x), right = boxes.filter(b => b.x0 >= x);
  // Two columns of prose have lines that mostly fill them. Table cells and labels do not.
  const fill = side => {
    const t = side.filter(b => b.text), a = Math.min(...side.map(b => b.x0)), z = Math.max(...side.map(b => b.x1));
    return !t.length || median(t.map(b => b.x1 - b.x0)) > .6 * (z - a) && median(t.map(b => b.text.length)) > 14;
  };
  if (!fill(left) || !fill(right)) return null;
  const out = [], walls = boxes.filter(b => b.x0 < x && b.x1 > x).sort((a, b) => a.top - b.top);
  let band = [];
  const flush = () => {
    const l = band.filter(b => b.x1 <= x), r = band.filter(b => b.x0 >= x);
    if (l.length) out.push(...columns(l, depth + 1));
    if (r.length) out.push(...columns(r, depth + 1));
    band = [];
  };
  let rest = [...left, ...right], wide = [];
  for (const wall of walls) {
    const above = rest.filter(b => (b.top + b.bot) / 2 < (wall.top + wall.bot) / 2);
    if (above.length) { if (wide.length) out.push(wide); wide = []; band = above; flush(); rest = rest.filter(b => !above.includes(b)); }
    wide.push(wall);
  }
  if (wide.length) out.push(wide);
  band = rest; flush();
  return out;
}

const joinSegs = row => row.reduce((a, s) => {
  if (!a) return { ...s };
  const sep = a.mono && s.mono ? ' '.repeat(Math.max(1, Math.round((s.x0 - a.x1) / ((s.x1 - s.x0) / s.text.length)))) : ' ';
  return { ...a, x1: Math.max(a.x1, s.x1), top: Math.min(a.top, s.top), bot: Math.max(a.bot, s.bot), size: Math.max(a.size, s.size),
  text: a.text + sep + s.text, runs: [...a.runs.slice(0, -1), [a.runs.at(-1)[0] + sep, a.runs.at(-1)[1]], ...s.runs],
  mono: a.mono && s.mono, bold: a.bold && s.bold };
}, null);

// One column of boxes -> ordered lines and figures; grids of cells become a table picture.
function toLines(boxes, p) {
  const rows = [];
  for (const b of [...boxes].sort((a, z) => (a.y ?? a.top) - (z.y ?? z.top))) {
    const r = rows.at(-1);
    if (b.text && r?.[0].text && Math.abs(b.y - r[0].y) < .35 * Math.max(b.size, r[0].size)) r.push(b); else rows.push([b]);
  }
  rows.forEach(r => r.sort((a, b) => a.x0 - b.x0));
  const cells = r => {
    if (!r[0].text) return 0;
    if (r.length === 1 || r.every(s => s.mono)) return 1;
    let c = r;
    if (LONE_MARKER.test(c[0].text)) c = c.slice(1);
    if (c.length > 1 && /^[\divxlc]+$/i.test(c.at(-1).text) && (c.length === 2 || LEADERS.test(r.map(s => s.text).join(' ')))) return 1; // contents entry
    if (r.some(s => LEADERS.test(s.text))) return 1;
    if (c.length === 2 && term(c)) return 1;
    return c.length;
  };
  // "term    explanation": reads better as a list than as a picture of a table.
  const term = r => r.length === 2 && r[0].text.length < 30 && r[1].text.length > 34 && r[1].x0 - r[0].x1 > 1.3 * r[1].size;
  const n = rows.map(cells), out = [];
  for (let i = 0; i < rows.length; i++) {
    if (n[i] > 1) {
      let j = i, multi = 0, end = i;
      for (; j < rows.length && n[j] > 0; j++) {
        if (j > i && rows[j][0].top - rows[j - 1][0].bot > 2.2 * rows[j][0].size) break;
        if (n[j] > 1) { multi++; end = j; } else if (rows[j][0].x1 - rows[j][0].x0 > .6 * p.W || j - end > 2) break;
      }
      const starts = rows.slice(i, end + 1).filter((_, k) => n[i + k] > 1).map(r => r.at(-1).x0);
      const aligned = starts.filter(x => Math.abs(x - median(starts)) < 6).length;
      if (multi >= 3 && (aligned >= .5 * multi || multi >= 3 && n[i] > 2)) {
        const all = rows.slice(i, end + 1).flat();
        out.push({ x0: Math.min(...all.map(s => s.x0)) - 3, x1: Math.max(...all.map(s => s.x1)) + 3,
          top: Math.min(...all.map(s => s.top)) - 2, bot: Math.max(...all.map(s => s.bot)) + 1, kind: 'table' });
        i = end; continue;
      }
    }
    if (!rows[i][0].text) { out.push(...rows[i]); continue; }
    const row = rows[i], line = joinSegs(row);
    if (row.length > 1 && !line.mono && /^[\divxlc]+$/i.test(row.at(-1).text) && row.at(-1).x0 - row.at(-2).x1 > 2 * line.size) line.toc = true;
    if (LEADERS.test(line.text)) line.toc = true;
    if (row.length === 2 && !line.mono && term(row) && !LONE_MARKER.test(row[0].text)) {
      line.item = true; line.runs = [...row[0].runs.map(([t, f]) => [t, f | F_BOLD]), ['  ', 0], ...row[1].runs];
    }
    out.push(line);
  }
  return out;
}

export function buildBook(pages, outline = []) {
  const body = bodySize(pages);
  const scanned = pages.filter(p => p.figs[0]?.kind === 'page').length;
  dropFurniture(pages);

  // Words as printed mid-line, used to decide whether a line-end hyphen belongs to the word.
  const words = new Set();
  for (const p of pages) p.segs.forEach((s, i) => {
    let t = s.text.toLowerCase().replace(/\p{L}+[-\u00ad]$/u, '');
    if (/[-\u00ad]$/.test(p.segs[i - 1]?.text)) t = t.replace(/^\p{L}+/u, '');
    for (const w of t.match(/\p{L}+(-\p{L}+)*/gu) || []) words.add(w);
  });

  const blocks = [];
  let cur = null, held = [], gapStyle = 0, indentStyle = 0;
  const close = () => {
    if (cur) { delete cur.last; delete cur.reg; blocks.push(cur); }
    blocks.push(...held); cur = null; held = [];
  };
  const append = (blk, line) => {
    const last = blk.r.at(-1), next = line.runs.map(r => [...r]);
    if (blk.k === 'pre') last[0] += '\n';
    else if (/\p{L}[-\u00ad]$/u.test(last[0]) && /^\p{L}/u.test(next[0][0])) {
      const a = textOf(blk.r).match(/([\p{L}-]+)[-\u00ad]$/u)?.[1].toLowerCase().split('-').at(-1) || '', b = line.text.match(/^\p{L}+/u)[0].toLowerCase();
      const whole = words.has(a + b), pair = line.text[b.length] === '-' || last[1] & F_MONO || words.has(a + '-' + b) || a.length > 3 && b.length > 3 && words.has(a) && words.has(b);
      if (/\u00ad$/.test(last[0]) || whole || !pair && /^\p{Ll}/u.test(next[0][0])) last[0] = last[0].slice(0, -1);
    } else if (!/[\s—/]$/.test(last[0])) last[0] += ' ';
    if (last[1] === next[0][1]) last[0] += next.shift()[0];
    blk.r.push(...next);
  };

  for (const p of pages) {
    dropCaps(p, body);
    for (const f of p.figs) { // text drawn as part of a figure belongs to its picture
      if (f.kind === 'page') continue;
      p.segs = p.segs.filter(s => {
        const mx = (s.x0 + s.x1) / 2, inside = mx > f.x0 && mx < f.x1 && s.y > f.top && s.y < f.bot + 2;
        const label = !inside && s.size < .97 * body && s.text.length < 25 && !CAPTION.test(s.text) &&
          s.x1 > f.x0 - 12 && s.x0 < f.x1 + 12 && s.bot > f.top - 9 && s.top < f.bot + 9 && s.x1 - s.x0 < .5 * (f.x1 - f.x0);
        if (inside || label) {
          f.x0 = Math.min(f.x0, s.x0 - 2); f.x1 = Math.max(f.x1, s.x1 + 2); f.top = Math.min(f.top, s.top - 1); f.bot = Math.max(f.bot, s.bot + 1);
        }
        return !(inside || label);
      });
    }
    for (const col of columns([...p.segs, ...p.figs])) {
      const lines = toLines(col, p), text = lines.filter(l => l.text);
      const main = text.filter(l => Math.abs(l.size - body) < .08 * body && !l.mono);
      const ref = main.length > 2 ? main : text;
      const L = Math.min(...ref.map(l => l.x0)), R = Math.max(...ref.map(l => l.x1));
      const gaps = [];
      for (let i = 1; i < text.length; i++) if (Math.abs(text[i].size - text[i - 1].size) < .5) {
        const g = (text[i].y - text[i - 1].y) / text[i].size; if (g > .8 && g < 3) gaps.push(g);
      }
      // The usual line spacing is the tighter end of the gaps seen, not the paragraph gaps.
      const lead = gaps.length > 2 ? gaps.sort((a, b) => a - b)[gaps.length * .3 | 0] : 1.25;
      const lastBody = text.reduce((a, l, i) => l.size > .93 * body ? i : a, -1);
      let prev = null, inNotes = false, note = null;

      lines.forEach(l => {
        if (!l.text) {
          const e = l.kind === 'table' ? 0 : 1, fig = { k: 'fig', pg: p.n, t: Math.round(l.top), fig: { p: p.n, x: Math.max(0, l.x0 - e), y: Math.max(0, l.top - e), w: Math.min(p.W, l.x1 + e) - Math.max(0, l.x0 - e), h: Math.min(p.H, l.bot + e) - Math.max(0, l.top - e), kind: l.kind } };
          for (const k of ['x', 'y', 'w', 'h']) fig.fig[k] = Math.round(fig.fig[k] * 10) / 10;
          // A picture interrupting a sentence waits until the paragraph ends.
          if (cur && cur.k === 'p' && !/[.!?:"”)]$/.test(textOf(cur.r))) held.push(fig); else { close(); blocks.push(fig); }
          prev = null; return;
        }
        // Footnotes: small print under the last body line, in the lower part of the page.
        const i = text.indexOf(l);
        if (i > lastBody && lastBody >= 0 && l.size < .93 * body && l.y > .45 * p.H && !l.mono && (inNotes || /^[\d*†‡§]/.test(l.text) || l.y > .6 * p.H && prev && (l.y - prev.y) / prev.size > lead * 1.5) && !CAPTION.test(l.text)) {
          if (!inNotes || l.runs[0][1] & F_SUP || /^[*†‡§]|^\d{1,3}\s?\p{Lu}/u.test(l.text)) {
            note = { k: 'note', pg: p.n, t: Math.round(l.top), r: l.runs.map(r => [...r]) }; held.push(note);
          } else append(note, l);
          inNotes = true; return;
        }

        const em = l.size, bullet = l.item || BULLET.test(l.text), numbered = NUMBERED.test(l.text);
        let fresh = true;
        if (cur && !l.toc && !cur.toc) {
          const q = cur.last, sameSize = Math.abs(l.size - q.size) < .08 * q.size;
          const flows = prev && sameSize && /p|li/.test(cur.k) && cur.k !== 'pre' && (l.y - prev.y) / em < lead * 1.28 + .05 &&
            q.x1 + l.text.match(/^\S+/)[0].length * .5 * em > cur.reg.R - em && (Math.abs(l.x0 - q.x0) < .7 * em || cur.k === 'li' || cur.n === 1);
          if (l.mono && flows) fresh = false; // code words that happen to fill a line of a paragraph
          else if (l.mono || cur.k === 'pre') {
            fresh = !(l.mono && cur.k === 'pre' && (!prev || (l.y - prev.y) / em < 3.2));
          } else if (sameSize && !bullet) {
            const word = l.text.match(/^\S+/)[0].length * .5 * em;
            const short = q.x1 + word + 1.2 * em < cur.reg.R && l.size < 1.12 * body;
            const lower = /^\p{Ll}/u.test(l.text);
            if (prev) {
              const g = (l.y - prev.y) / em, dx = l.x0 - q.x0;
              if (g > lead * 1.28 + .05) { fresh = true; if (cur.k === 'p') gapStyle++; }
              else if (short && !(cur.c && lower)) fresh = true;
              else if (l.bold !== q.bold && (cur.n === 1 && q.bold && cur.r.at(-1)[1] & F_BOLD || /[.!?:]$/.test(q.text))) fresh = true;
              else if (cur.k === 'li') fresh = numbered && dx < .5 * em || cur.n > 1 && dx < -.8 * em;
              else if (numbered && Math.abs(dx) > .8 * em) fresh = true;
              else if (dx > .7 * em && !cur.c) { fresh = l.size < 1.12 * body; if (fresh) indentStyle++; }
              else if (dx < -.7 * em && cur.n > 1 && !cur.c) fresh = true;
              else fresh = false;
            } else { // first line of a new column or page: does the sentence carry on?
              const ended = /[.!?:]["”’)]?$/.test(textOf(cur.r));
              if (cur.k === 'h' || l.bold !== q.bold && !lower) fresh = true;
              else if (lower) fresh = false;
              else if (short || numbered) fresh = true;
              else if (l.x0 > L + .7 * em && cur.k === 'p') fresh = true;
              else fresh = ended && gapStyle > indentStyle;
            }
          }
        }
        if (!fresh) {
          if (cur.k === 'pre') {
            if (prev) for (let g = Math.round((l.y - prev.y) / em / Math.max(1, lead)) - 1; g > 0; g--) cur.r.at(-1)[0] += '\n';
            append(cur, { ...l, runs: indent(l, cur.x) });
          } else append(cur, l);
          cur.n++;
        } else {
          close();
          const mid = Math.abs((l.x0 + l.x1) / 2 - (L + R) / 2) < 1.2 * em && l.x0 > L + 2.5 * em;
          cur = { k: l.mono ? 'pre' : bullet || numbered && !l.bold && l.size < 1.12 * body ? 'li' : 'p', pg: p.n, t: Math.round(l.top), r: l.runs.map(r => [...r]), size: l.size, bold: l.bold, n: 1 };
          if (l.mono) cur.x = l.x0;
          if (mid && !l.mono) cur.c = 1;
          if (!prev) cur.first = 1;
          if (l.toc) cur.toc = 1;
          if (cur.k === 'li') { const d = Math.round((l.x0 - L) / (1.8 * body)); if (d > 0) cur.l = Math.min(d, 3); }
          const letters = l.text.replace(/[^\p{L}]/gu, '').length;
          if (cur.k === 'p' && !l.toc && letters > 1 && !CAPTION.test(l.text) && (l.size > 1.12 * body || l.bold && l.size > .93 * body)) cur.k = 'h';
        }
        cur.last = l; cur.reg = { L, R };
        prev = l;
      });
    }
    // A page that is one picture stands alone.
    if (p.figs[0]?.kind === 'page') close();
  }
  close();

  // A sentence cut in two by a figure or listing at the top of a column: rejoin it.
  for (let i = blocks.length - 1; i > 1; i--) {
    const b = blocks[i];
    if (b.k !== 'p' || !/^\p{Ll}/u.test(b.r[0][0])) continue;
    let j = i - 1;
    while (j >= 0 && i - j < 8 && (/fig|pre|note/.test(blocks[j].k) || blocks[j].k === 'p' && CAPTION.test(textOf(blocks[j].r)))) j--;
    if (!b.first && !blocks.slice(j + 1, i).some(x => x.k === 'p')) continue;
    if (j < 0 || j === i - 1 || blocks[j].k !== 'p' || blocks[j].size !== b.size && Math.abs(blocks[j].size - b.size) > .5 || /[.!?:;]["”’)]?$/.test(textOf(blocks[j].r))) continue;
    append(blocks[j], { runs: b.r, text: textOf(b.r) });
    blocks.splice(i, 1);
  }

  // Headings: too long or sentence-like means it was emphasised text after all.
  const sizes = new Map();
  for (const b of blocks) if (b.k === 'h') {
    const t = textOf(b.r);
    if (t.length > 180 || b.size <= 1.12 * body && (t.length > 110 || /[.,;]$/.test(t) && !/^\d/.test(t))) b.k = 'p';
    else sizes.set(Math.round(b.size * 2), (sizes.get(Math.round(b.size * 2)) || 0) + 1);
  }
  const rank = [...sizes.keys()].sort((a, b) => b - a);
  // A size used once or twice is the title page; do not let it push real chapters down a level.
  while (rank.length > 3 && sizes.get(rank[0]) < 3 && sizes.get(rank[1]) > 1) rank.shift();
  for (const b of blocks) {
    if (b.k === 'h') {
      const i = rank.indexOf(Math.round(b.size * 2));
      b.l = Math.min(4, Math.max(1, i + 1)); if (b.size <= 1.12 * body) b.l = Math.max(b.l, 3);
      b.r = b.r.map(([t, f]) => [t, f & ~F_BOLD]);
    }
    if (b.toc) b.r = b.r.map(([t, f]) => [t.replace(LEADERS, ' … '), f]);
    if (b.k === 'pre') b.r = [[textOf(b.r), F_MONO]];
    for (const k of ['size', 'bold', 'n', 'x', 'toc', 'first']) delete b[k];
  }

  let toc = [];
  for (const o of outline) {
    let i = blocks.findIndex(b => b.pg === o.page && b.t >= o.top - 14);
    if (i < 0) i = blocks.findIndex(b => b.pg >= o.page);
    if (i >= 0) toc.push({ title: o.title, level: o.level, i });
  }
  if (toc.length < 2) toc = blocks.flatMap((b, i) => b.k === 'h' && b.l <= 2 ? [{ title: textOf(b.r).trim(), level: b.l, i }] : []);
  return { version: EXTRACT_VERSION, blocks, toc: toc.slice(0, 1500), pages: pages.length, spaced: gapStyle > indentStyle,
    scanned, chars: blocks.reduce((a, b) => a + (b.r ? textOf(b.r).length : 0), 0) };
}

const indent = (l, x) => {
  const runs = l.runs.map(r => [...r]), ch = (l.x1 - l.x0) / Math.max(1, l.text.length);
  runs[0][0] = ' '.repeat(Math.max(0, Math.min(40, Math.round((l.x0 - x) / ch)))) + runs[0][0];
  return runs;
};

export async function readOutline(doc) {
  const out = [];
  const walk = async (items, level) => {
    for (const it of items || []) {
      try {
        const d = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        if (d) {
          const page = (typeof d[0] === 'object' ? await doc.getPageIndex(d[0]) : d[0]) + 1;
          const kind = d[1]?.name, y = kind === 'XYZ' ? d[3] : /^FitB?H$/.test(kind) ? d[2] : null;
          let top = 0;
          if (y != null) top = (await doc.getPage(page)).getViewport({ scale: 1 }).convertToViewportPoint(0, y)[1];
          out.push({ title: clean(it.title).trim(), level, page, top });
        }
      } catch { /* a bookmark pointing nowhere */ }
      if (level < 3) await walk(it.items, level + 1);
    }
  };
  try { await walk(await doc.getOutline(), 1); } catch { /* no usable outline */ }
  return out;
}
