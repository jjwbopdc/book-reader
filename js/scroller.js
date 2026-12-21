// The whole book as one long column, scrolled by the browser itself.
// Uses the same { i, o } position as the pager, so switching views keeps the place.
import { element, sizeFigure, charRect } from './blocks.js';
import { sections } from './pager.js';

const GAP = 10; // space left above the line that is scrolled to

export class Scroller {
  constructor(box, text) { this.box = box; this.text = text; this.kids = []; this.set = -1; }

  setBook(content) { this.content = content; this.clear(); this.text.classList.toggle('spaced', !!content.spaced); }
  clear() { this.kids = []; this.text.replaceChildren(); }

  build() {
    const { blocks } = this.content, secs = sections(blocks);
    // Very long books skip the layout of parts that are off screen.
    const huge = secs.reduce((a, s) => a + s.size, 0) > 2e6;
    this.text.replaceChildren(...secs.map(s => {
      const d = document.createElement('div');
      if (huge) { d.className = 'far'; d.style.containIntrinsicSize = `auto ${Math.round(s.size * .55)}px`; }
      for (let i = s.from; i < s.to; i++) { const e = element(blocks[i], i); d.append(e); this.kids.push(e); }
      return d;
    }));
    this.figures = [...this.text.querySelectorAll('figure')];
  }

  // `o` = { size, leading, margin, font }
  layout(o) {
    if (!this.kids.length) this.build();
    const W = this.box.clientWidth, m = Math.max(Math.round(W * o.margin), Math.round((W - o.size * 38) / 2), 18);
    this.line = Math.round(o.size * o.leading);
    this.text.style.cssText = `padding:24px ${m}px 40vh;font-size:${o.size}px;line-height:${this.line}px;font-family:${o.font}`;
    this.box.parentElement.style.setProperty('--m', m + 'px');
    this.figures.forEach(f => sizeFigure(f, this.content.blocks, W - 2 * m, this.box.clientHeight * .9));
  }

  scrollTo(y) { this.box.scrollTop = y; this.set = this.box.scrollTop; }
  // True once the reader has moved, rather than the app placing the page.
  moved() { return Math.abs(this.box.scrollTop - this.set) > 1; }

  goTo({ i, o = 0 }) {
    const el = this.kids[i]; if (!el) return;
    if (!i && !o) { this.scrollTo(0); return; }
    // Twice, because in very long books the first jump replaces estimated heights with real ones.
    for (let n = 0; n < 2; n++) {
      const r = el.tagName === 'FIGURE' ? el.getBoundingClientRect() : charRect(el, o);
      this.scrollTo(this.box.scrollTop + r.top - this.box.getBoundingClientRect().top - GAP);
    }
  }

  // The first line at the top of the screen.
  pos() {
    if (this.box.scrollTop < 4) return { i: 0, o: 0 };
    const top = this.box.getBoundingClientRect().top + GAP - this.line * .4;
    let a = 0, b = this.kids.length - 1;
    while (a < b) { const mid = a + b >> 1; if (this.kids[mid].getBoundingClientRect().bottom > top + this.line * .5) b = mid; else a = mid + 1; }
    const el = this.kids[a]; let lo = 0;
    if (el.tagName !== 'FIGURE' && charRect(el, 0).top < top) {
      let hi = el.textContent.length - 1;
      while (lo < hi) { const mid = lo + hi >> 1; if (charRect(el, mid).top >= top) hi = mid; else lo = mid + 1; }
    }
    return { i: a, o: lo };
  }

  end() { return Math.max(1, this.box.scrollHeight - this.box.clientHeight); }
  progress() { return Math.min(1, this.box.scrollTop / this.end()); }
  toFraction(f) { this.scrollTo(f * this.end()); return this.pos(); }
  step(dir) { this.box.scrollBy({ top: dir * (this.box.clientHeight - 2 * this.line), behavior: 'smooth' }); }
  near(f) { const r = f.getBoundingClientRect(), H = this.box.clientHeight; return r.bottom > -H && r.top < 2 * H; }
}
