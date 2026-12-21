// Lays blocks out as pages using CSS columns, one section of the book at a time.
// A position in the book is { i, o }: block index and character offset, so it survives
// any change of text size, font or screen shape.
import { element, sizeFigure, charRect, len } from './blocks.js';

// Break the book into sections, at headings where possible, so only a little is laid out at once.
export function sections(blocks) {
  const out = [];
  let from = 0, size = 0;
  blocks.forEach((b, i) => {
    const h = b.k === 'h' && blocks[i - 1]?.k !== 'h';
    if (i > from && (h && b.l === 1 && size > 1500 || h && b.l === 2 && size > 7000 || h && size > 26000 || size > 60000)) {
      out.push({ from, to: i, size }); from = i; size = 0;
    }
    size += len(b);
  });
  if (blocks.length) out.push({ from, to: blocks.length, size });
  let sum = 0;
  for (const s of out) { s.start = sum; sum += s.size; }
  return out;
}

export class Pager {
  constructor(stage, flow) { this.stage = stage; this.flow = flow; this.page = 0; this.count = 1; this.s = -1; }

  setBook(content) {
    this.blocks = content.blocks; this.secs = sections(content.blocks);
    this.total = this.secs.reduce((a, s) => a + s.size, 0) || 1; this.s = -1;
    this.flow.classList.toggle('spaced', !!content.spaced);
  }

  // Shape the page. `o` = { size, leading, margin, font, top, bottom }
  layout(o) {
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    const cols = W > H && W >= 900 ? 2 : 1, each = W / cols;
    // Keep lines to a readable length on wide screens, whatever the margin setting.
    const m = Math.max(Math.round(each * o.margin), Math.round((each - o.size * 38) / 2), 18);
    const line = Math.round(o.size * o.leading), top = o.top, room = H - top - o.bottom;
    Object.assign(this, { W, cols, each, m, colW: each - 2 * m, height: Math.max(line * 3, Math.floor(room / line) * line) });
    this.flow.style.cssText = `left:${m}px;top:${top}px;width:${this.colW * cols + 2 * m * (cols - 1)}px;height:${this.height}px;` +
      `column-width:${this.colW}px;column-gap:${2 * m}px;font-size:${o.size}px;line-height:${line}px;font-family:${o.font}`;
    this.stage.parentElement.style.setProperty('--m', m + 'px');
    this.stage.classList.toggle('spread', cols === 2);
    this.flow.querySelectorAll('figure').forEach(f => sizeFigure(f, this.blocks, this.colW, this.height - 8));
    this.measure();
  }

  // Safari ignores "keep with next", so push a heading that ends a column over to the next one.
  keepHeadings() {
    const col = x => Math.floor((x + this.m / 2) / this.each), all = [...this.flow.querySelectorAll('h2,h3,h4,h5')];
    all.forEach(h => h.classList.remove('push'));
    for (const h of all) {
      if (/^H/.test(h.previousElementSibling?.tagName)) continue; // moves with the heading above it
      let next = h.nextElementSibling; while (next && /^H/.test(next.tagName)) next = next.nextElementSibling;
      if (next && h.previousElementSibling && col(this.lefts(next)[0]) > col(this.lefts(h)[0])) h.classList.add('push');
    }
  }

  measure() {
    this.keepHeadings();
    // Trailing margins can add an empty column, so count from where the last content ends.
    const last = this.flow.lastElementChild;
    if (!last) { this.count = 1; return; }
    const x = this.lefts(last).at(-1);
    this.count = Math.floor((x + 2) / this.W) + 1;
  }

  load(s) {
    this.s = s;
    const { from, to } = this.secs[s];
    this.flow.replaceChildren(...this.blocks.slice(from, to).map((b, k) => element(b, from + k)));
    this.flow.querySelectorAll('figure').forEach(f => sizeFigure(f, this.blocks, this.colW, this.height - 8));
    this.measure();
  }

  // ---- geometry: x positions are measured from the left edge of page 0 ----
  origin() { return this.flow.getBoundingClientRect().left; }
  charX(el, o) { return charRect(el, o).left - this.origin(); }
  lefts(el) {
    if (el.tagName === 'FIGURE') return [el.getBoundingClientRect().left - this.origin()];
    return [this.charX(el, 0), this.charX(el, Math.max(0, el.textContent.trimEnd().length - 1))];
  }
  pageAt(x) { return Math.max(0, Math.min(this.count - 1, Math.floor((x + this.m / 2) / this.W))); }

  pageOf({ i, o = 0 }) {
    const el = this.flow.children[i - this.secs[this.s].from];
    return !el ? 0 : this.pageAt(el.tagName === 'FIGURE' ? this.lefts(el)[0] : this.charX(el, o));
  }

  // First thing visible on a page.
  posOf(page) {
    const kids = this.flow.children;
    let a = 0, b = kids.length - 1;
    while (a < b) { // first element whose end is on or after this page
      const mid = a + b >> 1;
      if (this.pageAt(this.lefts(kids[mid]).at(-1)) >= page) b = mid; else a = mid + 1;
    }
    const el = kids[a];
    if (!el) return { i: 0, o: 0 };
    let lo = 0;
    if (el.tagName !== 'FIGURE' && this.pageAt(this.charX(el, 0)) < page) {
      let hi = el.textContent.length - 1;
      while (lo < hi) { const mid = lo + hi >> 1; if (this.pageAt(this.charX(el, mid)) >= page) hi = mid; else lo = mid + 1; }
    }
    return { i: +el.dataset.i, o: lo };
  }

  sectionOf(i) { const s = this.secs.findIndex(s => i < s.to); return s < 0 ? this.secs.length - 1 : s; }

  show(page, dx = 0, ms = 0) {
    this.page = page;
    this.flow.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,.7,.3,1)` : 'none';
    this.flow.style.transform = `translate3d(${-page * this.W + dx}px,0,0)`;
  }

  clear() { this.s = -1; this.flow.replaceChildren(); }

  goTo(pos) {
    const s = this.sectionOf(pos.i);
    if (s !== this.s) this.load(s);
    this.show(this.pageOf(pos));
  }

  progress() { // 0..1 at the end of the visible page
    const s = this.secs[this.s];
    return (s.start + s.size * (this.page + 1) / this.count) / this.total;
  }
  atFraction(f) {
    const at = f * this.total; let s = this.secs.findIndex(s => at < s.start + s.size); if (s < 0) s = this.secs.length - 1;
    const sec = this.secs[s]; let sum = sec.start;
    for (let i = sec.from; i < sec.to; i++) { const n = len(this.blocks[i]); if (sum + n > at) return { i, o: this.blocks[i].r ? Math.max(0, Math.floor(at - sum)) : 0 }; sum += n; }
    return { i: sec.to - 1, o: 0 };
  }

  near(f) { return Math.abs(this.pageAt(this.lefts(f)[0]) - this.page) <= 1; }
}
