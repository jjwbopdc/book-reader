// Turns extracted blocks into page elements. Shared by the paged and scrolling views.
import { F_BOLD, F_ITALIC, F_MONO, F_SUP, F_SUB } from './extract.js';

export const len = b => b.r ? b.r.reduce((a, r) => a + r[0].length, 0) : 400;

export function element(b, i) {
  const el = document.createElement({ h: 'h' + (b.l + 1), pre: 'pre', fig: 'figure' }[b.k] || (b.k === 'p' ? 'p' : 'div'));
  el.dataset.i = i;
  if (b.k === 'li') el.className = 'li' + (b.l ? ' l' + b.l : '');
  if (b.k === 'note') el.className = 'note';
  if (b.c) el.classList.add('c');
  if (b.k === 'fig') {
    if (b.fig.kind === 'table' || b.fig.kind === 'drawing') el.classList.add('line');
    el.setAttribute('role', 'button'); el.tabIndex = 0;
    el.setAttribute('aria-label', `${b.fig.kind === 'table' ? 'Table' : 'Picture'} from page ${b.pg}. Tap to enlarge.`);
    return el;
  }
  let runs = b.r;
  const mark = b.k === 'li' && runs[0][0].match(/^\S{1,5}\s+/);
  if (mark) { // the bullet or number gets its own box so the text beside it lines up
    const m = document.createElement('span'); m.className = 'mark'; m.textContent = mark[0]; el.append(m);
    runs = [[runs[0][0].slice(mark[0].length), runs[0][1]], ...runs.slice(1)].filter(r => r[0]);
  }
  for (const [text, f] of runs) {
    let n = document.createTextNode(text);
    const wrap = tag => { const e = document.createElement(tag); e.append(n); n = e; };
    if (b.k !== 'pre' && f & F_MONO) wrap('code');
    if (f & F_ITALIC) wrap('i');
    if (f & F_BOLD) wrap('b');
    if (f & F_SUP) wrap('sup'); else if (f & F_SUB) wrap('sub');
    el.append(n);
  }
  return el;
}

// Pictures get their final size before they are drawn, so nothing moves when they appear.
export function sizeFigure(f, blocks, width, height) {
  const g = blocks[+f.dataset.i].fig, r = g.w / g.h;
  const wide = g.kind === 'table' || g.kind === 'page' || g.w > 300;
  const w = Math.min(width, wide ? width : g.w * 1.35, height * r);
  f.style.width = w + 'px'; f.style.height = w / r + 'px';
}

// Where character `o` of an element sits on screen.
export function charRect(el, o) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  let n, skip = o;
  while ((n = walk.nextNode())) {
    // A collapsed space has no box, so carry on to the next character that does.
    for (; skip < n.length; skip++) {
      r.setStart(n, skip); r.setEnd(n, skip + 1);
      const b = [...r.getClientRects()].filter(b => b.width).at(-1);
      if (b) return b;
    }
    skip -= n.length;
  }
  return el.getBoundingClientRect();
}
