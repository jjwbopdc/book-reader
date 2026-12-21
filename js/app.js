import * as store from './store.js';
import { openPdf, extract, describe, drawRegion, pageSize } from './pdf.js';
import { EXTRACT_VERSION } from './extract.js';
import { Pager } from './pager.js';
import { Scroller } from './scroller.js';

const $ = id => document.getElementById(id);
const root = document.documentElement, reader = $('reader'), stage = $('stage'), flow = $('flow');
const pager = new Pager(stage, flow), scroller = new Scroller($('scroll'), $('column'));
const scrolling = () => prefs.flow === 'scroll', view = () => scrolling() ? scroller : pager;
const calm = matchMedia('(prefers-reduced-motion: reduce)'), night = matchMedia('(prefers-color-scheme: dark)');

// ------------------------------------------------------------ appearance

const FONTS = {
  iowan: ['Iowan', '"Iowan Old Style", Palatino, Georgia, serif'],
  newyork: ['New York', 'ui-serif, "New York", Georgia, serif'],
  georgia: ['Georgia', 'Georgia, serif'],
  system: ['San Francisco', 'system-ui, -apple-system, sans-serif'],
};
const CHOICES = {
  flow: { pages: 'Turn pages', scroll: 'Scroll' },
  theme: { auto: 'Match device', light: 'Light', dark: 'Dark' },
  font: Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, v[0]])),
  leading: { 1.35: 'Tight', 1.5: 'Normal', 1.7: 'Open' },
  margin: { .05: 'Narrow', .08: 'Normal', .13: 'Wide' },
};
const prefs = { flow: 'pages', theme: 'auto', font: 'iowan', leading: '1.5', margin: '0.08', size: 19, justify: Math.min(screen.width, screen.height) >= 700 /* gaps get ugly on a phone */ };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('prefs'))); } catch { /* first run */ }

for (const set of document.querySelectorAll('[data-set]')) {
  const key = set.dataset.set;
  for (const [value, label] of Object.entries(CHOICES[key])) {
    const l = document.createElement('label'), i = document.createElement('input'), s = document.createElement('span');
    Object.assign(i, { type: 'radio', name: key, value, checked: String(prefs[key]) === value });
    s.textContent = label; if (key === 'font') s.style.fontFamily = FONTS[value][1];
    i.onchange = () => setPref(key, value);
    l.append(i, s); set.append(l);
  }
}
$('size').value = prefs.size; $('justify').checked = prefs.justify;
$('size').oninput = e => setPref('size', +e.target.value);
$('justify').onchange = e => setPref('justify', e.target.checked);
document.querySelectorAll('[data-size]').forEach(b => b.onclick = () => {
  const v = Math.max(12, Math.min(44, prefs.size + +b.dataset.size)); $('size').value = v; setPref('size', v);
});

function setPref(key, value) {
  prefs[key] = value;
  try { localStorage.setItem('prefs', JSON.stringify(prefs)); } catch { /* not saved */ }
  paint(); if (!book) return;
  if (key === 'flow') { turn++; stopWatching(); (scrolling() ? pager : scroller).clear(); }
  relayout(); if (key === 'flow') save();
}

function paint() {
  const dark = prefs.theme === 'dark' || prefs.theme === 'auto' && night.matches;
  root.classList.toggle('dark', dark);
  flow.classList.toggle('just', prefs.justify); $('column').classList.toggle('just', prefs.justify);
  reader.classList.toggle('scrolling', scrolling());
  const ipad = navigator.standalone && Math.min(screen.width, screen.height) >= 700;
  root.classList.toggle('windowed', !!ipad && (innerWidth < Math.min(screen.width, screen.height) - 4 || innerHeight < Math.min(screen.width, screen.height) - 60));
  const c = getComputedStyle(root);
  document.querySelector('meta[name=theme-color]').content = c.getPropertyValue(book ? '--page' : '--desk').trim();
}
night.addEventListener('change', paint);

// ------------------------------------------------------------ sheets

for (const d of document.querySelectorAll('dialog')) {
  d.querySelector('.done').onclick = () => d.close();
  d.addEventListener('click', e => { if (e.target === d && d.id !== 'viewer') d.close(); });
}
$('settings').onclick = $('lib-settings').onclick = () => $('settings-sheet').showModal();

// ------------------------------------------------------------ library

async function drawShelf() {
  const books = (await store.listBooks()).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
  $('shelf').querySelectorAll('li:not(.adding)').forEach(e => e.remove());
  for (const b of books) {
    const li = document.createElement('li');
    li.innerHTML = '<button class="cover"><span class="art"><img alt=""></span></button><div class="meta"><div><b></b><span></span></div><button class="icon"><svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg></button></div>';
    li.querySelector('img').src = b.cover; li.querySelector('b').textContent = b.title;
    if (b.ratio > 1) li.querySelector('.art').style.aspectRatio = b.ratio;
    const pct = Math.round((b.progress || 0) * 100);
    li.querySelector('.meta span').textContent = (!b.opened ? 'New' : pct > 99 ? 'Finished' : pct + '% read') + (b.scanned > b.pages / 2 ? ', scanned' : '');
    const [open, more] = li.querySelectorAll('button');
    open.setAttribute('aria-label', 'Open ' + b.title); open.onclick = () => openBook(b.id);
    more.setAttribute('aria-label', 'Options for ' + b.title); more.onclick = () => bookOptions(b);
    $('shelf').append(li);
  }
  $('empty').hidden = books.length > 0 || !!$('shelf').querySelector('.adding');
}

function bookOptions(b) {
  $('new-title').value = b.title;
  $('rename').onsubmit = async e => {
    e.preventDefault(); const title = $('new-title').value.trim();
    if (title) await store.updateBook(b.id, { title });
    $('book-sheet').close(); drawShelf();
  };
  const r = $('remove'); r.textContent = 'Remove from library'; r.dataset.sure = '';
  r.onclick = async () => {
    if (!r.dataset.sure) { r.dataset.sure = 1; r.textContent = 'Tap again to remove. Your original PDF is not touched.'; return; }
    await store.removeBook(b.id); $('book-sheet').close(); drawShelf();
  };
  $('book-sheet').showModal();
}

const say = text => { $('notice').textContent = text; $('notice').hidden = !text; };

$('files').onchange = async e => { const files = [...e.target.files]; e.target.value = ''; await addFiles(files); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!book) addFiles([...e.dataTransfer.files]); });

let adding = false;
async function addFiles(files) {
  if (adding || !files.length) return;
  adding = true; $('add').classList.add('wait'); say(''); $('empty').hidden = true;
  const problems = [], have = await store.listBooks();
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  const cards = files.map(f => {
    const li = document.createElement('li'); li.className = 'adding';
    li.innerHTML = '<div class="cover"><span class="art"><em>Waiting</em><i></i></span></div><div class="meta"><div><b></b><span></span></div></div>';
    li.querySelector('b').textContent = f.name.replace(/\.pdf$/i, ''); li.querySelector('.meta span').textContent = 'Keep the app open';
    return li;
  });
  $('shelf').prepend(...cards);
  for (const [n, f] of files.entries()) {
    const label = cards[n].querySelector('em'), bar = cards[n].querySelector('i');
    label.textContent = 'Opening';
    try {
      if (have.some(b => b.file === f.name && b.size === f.size)) throw new Error('it is already in your library.');
      await importFile(f, x => { label.textContent = Math.round(x * 100) + '%'; bar.style.width = x * 100 + '%'; });
    } catch (err) { console.warn(err); problems.push(`${f.name}: ${explain(err)}`); }
    cards[n].remove(); await drawShelf();
  }
  if (problems.length) say('Not added:\n' + problems.join('\n'));
  lock?.release?.().catch(() => {});
  adding = false; $('add').classList.remove('wait'); drawShelf();
}

function explain(e) {
  if (e.name === 'InvalidPDFException') return 'this file is not a readable PDF.';
  if (e.name === 'PasswordException') return 'it needs a password.';
  if (e.name === 'QuotaExceededError') return 'this device has no room left for it.';
  if (e.name === 'NotReadableError' || e.name === 'NotFoundError') return 'the file could not be read. Open it once in the Files app so iCloud downloads it, then try again.';
  return e.message;
}

const askPassword = (name, again) => new Promise(ok => {
  const d = $('password-sheet'); let given = null;
  $('password-label').textContent = again ? `That password did not open ${name}. Try again.` : `${name} needs a password.`;
  $('password').value = '';
  $('unlock').onsubmit = e => { e.preventDefault(); given = $('password').value; d.close(); };
  d.addEventListener('close', () => ok(given), { once: true });
  d.showModal();
});

async function importFile(file, onProgress) {
  const data = await file.arrayBuffer();
  if (!data.byteLength) throw Object.assign(new Error(), { name: 'NotReadableError' });
  let password, task, doc;
  for (;;) {
    task = openPdf(data.slice(0), password);
    try { doc = await task.promise; break; } catch (e) {
      await task.destroy();
      if (e.name !== 'PasswordException') throw e;
      const p = await askPassword(file.name, password !== undefined);
      if (p === null) throw e;
      password = p;
    }
  }
  try {
    const about = await describe(doc, file.name), content = await extract(doc, onProgress);
    if (!content.blocks.length) throw new Error('no pages could be read from it.');
    await store.addBook({ id: crypto.randomUUID?.() || String(Date.now() + Math.random()), ...about, file: file.name, size: file.size, password,
      added: Date.now(), pages: content.pages, scanned: content.scanned, pos: { i: 0, o: 0 }, progress: 0 }, content, data);
    navigator.storage?.persist?.().catch(() => {});
  } finally { await task.destroy(); }
}

// ------------------------------------------------------------ reading

let book = null, content = null, pdf = null, pos = null, turn = 0;

const getPdf = () => pdf ??= (async b => { const f = await store.getFile(b.id); const t = openPdf(f.data, b.password); const doc = await t.promise; doc.close = () => t.destroy(); return doc; })(book);
const closePdf = () => { pdf?.then(d => d.close()).catch(() => {}); pdf = null; };
const busy = text => { $('busy').textContent = text; $('busy').hidden = !text; };

async function openBook(id) {
  book = await store.getBook(id); if (!book) return;
  document.body.classList.add('reading'); $('library').hidden = true; reader.hidden = false; reader.classList.remove('chrome');
  $('book-title').textContent = book.title; pager.clear(); scroller.clear(); $('where').textContent = $('count').textContent = '';
  paint(); busy('Opening');
  try {
    content = await store.getContent(id); pos = book.pos || { i: 0, o: 0 };
    if (content.version < EXTRACT_VERSION) { // made by an older version of the app: redo it, keep the place
      const page = content.blocks[pos.i]?.pg || 1;
      content = await extract(await getPdf(), x => busy(`Updating this book: ${Math.round(x * 100)}%`));
      await store.putContent(id, content);
      pos = { i: Math.max(0, content.blocks.findIndex(b => b.pg >= page)), o: 0 };
    }
    if (pos.i >= content.blocks.length) pos = { i: 0, o: 0 };
    pager.setBook(content); scroller.setBook(content); drawContents();
    relayout(); busy('');
    save(true);
  } catch (e) { console.error(e); closeBook(); say(`Could not open that book: ${explain(e)}`); }
}

function closeBook() {
  if (!book) return;
  settle(); save(); const last = flush(); closePdf(); book = content = null;
  document.body.classList.remove('reading'); reader.hidden = true; $('library').hidden = false; pager.clear(); scroller.clear();
  paint(); last.finally(drawShelf);
}
$('back').onclick = closeBook;

let saveTimer = 0, unsaved = null;
function save(now) {
  if (!book) return;
  unsaved = { id: book.id, pos, progress: view().progress(), opened: Date.now() };
  if (now) flush(); else saveTimer ||= setTimeout(flush, 600); // not restarted, so long scrolls still save as they go
}
async function flush() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!unsaved) return; const { id, ...change } = unsaved; unsaved = null;
  try { await store.updateBook(id, change); } catch (e) { console.warn('place not saved', e); }
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (book && scrolling()) { settle(); save(); } flush(); } });

const inset = name => parseFloat(getComputedStyle($(name === 'top' ? 'top' : 'bottom'))[name === 'top' ? 'paddingTop' : 'paddingBottom']) || 0;
function relayout() {
  if (!book || !content || !pos) return;
  if (scrolling()) {
    scroller.layout({ size: prefs.size, leading: +prefs.leading, margin: +prefs.margin, font: FONTS[prefs.font]?.[1] || FONTS.iowan[1] });
    scroller.goTo(pos); after(); return;
  }
  const tall = stage.clientHeight > 600;
  pager.layout({ size: prefs.size, leading: +prefs.leading, margin: +prefs.margin, font: FONTS[prefs.font]?.[1] || FONTS.iowan[1],
    top: inset('top') + (tall ? 34 : 16), bottom: (inset('bottom') - 6) * .6 + (tall ? 48 : 32) });
  pager.goTo(pos); after();
}
let sizeTimer;
new ResizeObserver(() => { clearTimeout(sizeTimer); sizeTimer = setTimeout(() => { stopWatching(); paint(); relayout(); }, 60); }).observe(reader);
document.fonts?.addEventListener?.('loadingdone', () => relayout());

const chapterAt = i => { let hit = -1; content.toc.forEach((t, k) => { if (t.i <= i && (hit < 0 || t.i >= content.toc[hit].i)) hit = k; }); return hit; };
function after() {
  const left = pager.count - pager.page - 1, f = view().progress(), ch = content.toc[chapterAt(pos.i)];
  $('where').textContent = ch?.title || book.title;
  $('count').textContent = scrolling() ? Math.round(f * 100) + '%' : left ? `${left} ${left === 1 ? 'page' : 'pages'} left in section` : 'Last page of section';
  $('percent').textContent = Math.round(f * 100) + '%'; $('seek').value = Math.round((scrolling() || pager.page || pager.s ? f : 0) * 1000);
  drawFigures();
}

function go(dir) {
  if (scrolling()) { scroller.step(dir); return; }
  const next = pager.page + dir, ms = calm.matches ? 0 : 260;
  if (next >= 0 && next < pager.count) pager.show(next, 0, ms);
  else {
    const s = pager.s + dir;
    if (s < 0 || s >= pager.secs.length) { pager.show(pager.page, 0, ms); return; }
    pager.load(s); const p = dir > 0 ? 0 : pager.count - 1;
    pager.show(p, dir * pager.W); flow.getBoundingClientRect(); pager.show(p, 0, ms);
  }
  // Measuring forces layout, so let the page start moving first.
  const t = ++turn;
  setTimeout(() => { if (t === turn && book) { pos = pager.posOf(pager.page); after(); save(); } }, ms ? 40 : 0);
}
function jump(p) { turn++; pos = p; view().goTo(p); after(); save(); }

// ---- scrolling: the browser moves the text, this keeps the place and the footer up to date
let watch = 0;
const stopWatching = () => { clearTimeout(watch); watch = 0; };
function settle() { // take the place from the screen, but only if the reader has moved it
  stopWatching(); if (book && content && scrolling() && scroller.kids.length && scroller.moved()) { pos = scroller.pos(); scroller.set = scroller.box.scrollTop; return true; }
}
$('scroll').addEventListener('scroll', () => {
  watch ||= setTimeout(() => { if (settle()) { after(); save(); } }, 140);
}, { passive: true });
$('scroll').addEventListener('click', e => {
  if (String(getSelection())) return;
  if (reader.classList.contains('chrome')) { reader.classList.remove('chrome'); return; }
  const g = e.target.closest('figure') && content.blocks[+e.target.closest('figure').dataset.i].fig;
  if (g && g.kind !== 'page') openViewer(g); else reader.classList.add('chrome');
});

// ---- pictures, drawn from the PDF only when they come near the screen
let drawing = Promise.resolve();
function drawFigures() {
  const v = view(), near = new Set((scrolling() ? scroller.figures : [...flow.querySelectorAll('figure')]).filter(f => v.near(f)));
  reader.querySelectorAll('figure canvas').forEach(c => { if (!near.has(c.parentNode)) { c.width = 0; c.remove(); } }); // iOS caps canvas memory
  for (const f of near) {
    if (f.firstChild) continue;
    const b = book, g = content.blocks[+f.dataset.i].fig;
    drawing = drawing.then(async () => {
      if (book !== b || !f.isConnected || f.firstChild || !v.near(f)) return;
      const c = document.createElement('canvas');
      await drawRegion(await getPdf(), c, g, f.clientWidth * Math.min(devicePixelRatio, 3));
      if (f.isConnected && !f.firstChild) { f.append(c); f.classList.add('drawn'); }
    }).catch(e => { console.warn('picture', e); if (e?.message?.includes('destroyed')) closePdf(); });
  }
}

// ---- touch: swipe or tap the sides to turn, tap the middle for controls
let press = null;
stage.addEventListener('pointerdown', e => {
  if (press) { press = null; pager.show(pager.page); return; } // second finger
  if (e.button) return;
  press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, dx: 0, drag: false, sel: !!String(getSelection()) };
});
stage.addEventListener('pointermove', e => {
  if (!press || e.pointerId !== press.id) return;
  const dx = e.clientX - press.x, dy = e.clientY - press.y;
  if (!press.drag) {
    if (e.pointerType === 'mouse' || Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy) || String(getSelection())) return;
    press.drag = true; try { stage.setPointerCapture(e.pointerId); } catch { /* already up */ }
  }
  press.dx = dx;
  const edge = pager.page + (dx < 0 ? 1 : -1) < 0 || pager.page + (dx < 0 ? 1 : -1) >= pager.count;
  pager.show(pager.page, edge ? dx * .35 : dx);
});
const lift = e => {
  if (!press || e.pointerId !== press.id) return;
  const p = press, dt = e.timeStamp - p.t; press = null;
  if (p.drag) {
    if (e.type === 'pointerup' && (Math.abs(p.dx) > pager.W * .22 || Math.abs(p.dx) > 24 && Math.abs(p.dx) / dt > .3)) go(p.dx < 0 ? 1 : -1);
    else pager.show(pager.page, 0, 180);
    return;
  }
  if (e.type !== 'pointerup' || dt > 450 || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9) return;
  if (p.sel || String(getSelection())) { getSelection().removeAllRanges(); return; }
  const fig = e.target.closest?.('figure');
  if (reader.classList.contains('chrome')) { reader.classList.remove('chrome'); return; }
  const g = fig && content.blocks[+fig.dataset.i].fig, at = e.clientX / stage.clientWidth;
  if (at < .28) go(-1); else if (at > .72) go(1); else if (g && g.kind !== 'page') openViewer(g); else reader.classList.add('chrome');
};
stage.addEventListener('pointerup', lift); stage.addEventListener('pointercancel', lift);

addEventListener('keydown', e => {
  if (!book || document.querySelector('dialog[open]') || e.target.matches('input')) return;
  if (['ArrowRight', 'PageDown', ' '].includes(e.key) && e.target.tagName !== 'BUTTON') { e.preventDefault(); go(1); }
  else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(-1); }
  else if (e.key === 'Enter' && e.target.tagName === 'FIGURE') openViewer(content.blocks[+e.target.dataset.i].fig);
  else if (e.key === 'Escape') reader.classList.toggle('chrome');
});
$('seek').oninput = e => { $('percent').textContent = Math.round(e.target.value / 10) + '%'; };
$('seek').onchange = e => {
  const f = e.target.value / 1000;
  if (scrolling()) { pos = scroller.toFraction(f); after(); save(); } else jump(pager.atFraction(Math.min(.9999, f)));
};

// ---- contents
function drawContents() {
  $('toc').replaceChildren(...content.toc.map(t => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.className = 't' + Math.min(3, t.level); b.textContent = t.title;
    b.onclick = () => { $('contents-sheet').close(); reader.classList.remove('chrome'); jump({ i: t.i, o: 0 }); };
    li.append(b); return li;
  }));
  if (!content.toc.length) $('toc').textContent = 'This PDF has no headings or bookmarks to list.';
}
$('contents').onclick = () => {
  const now = chapterAt(pos.i), items = $('toc').querySelectorAll('button');
  items.forEach((b, k) => k === now ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  $('contents-sheet').showModal(); items[now]?.scrollIntoView({ block: 'center' });
};

// ------------------------------------------------------------ zoomable page or picture

const pan = $('pan'), sheet = $('sheet'), zoomed = { x: 0, y: 0, z: 1, w: 0, h: 0, page: 0 }, touches = new Map();
let viewing = 0;

// Every original page in one scrolling list. Pages are drawn as they come near the screen.
const list = $('page-list');
let listing = 0, drawTimer = 0;
$('original').onclick = async () => {
  settle(); const n = ++listing, at = content.blocks[pos.i].pg;
  list.replaceChildren(); $('pages-label').textContent = 'Opening'; $('pages').showModal();
  try {
    const doc = await getPdf(), W = list.clientWidth - 16, sizes = [];
    for (let p = 1; p <= doc.numPages; p++) { sizes.push(await pageSize(doc, p)); if (n !== listing) return; }
    const wide = Math.max(...sizes.map(s => s.w));
    list.replaceChildren(...sizes.map(s => {
      const b = document.createElement('button'), w = Math.min(W, 900) * Math.max(.5, s.w / wide);
      b.region = s; b.style.width = w + 'px'; b.style.height = w * s.h / s.w + 'px'; b.setAttribute('aria-label', `Page ${s.p}. Tap to zoom.`);
      return b;
    }));
    list.scrollTop = list.children[at - 1].offsetTop - 8; showPages();
  } catch (e) { console.warn(e); $('pages-label').textContent = 'The pages could not be opened'; }
};
$('pages').addEventListener('close', () => { listing++; list.querySelectorAll('canvas').forEach(c => c.width = 0); list.replaceChildren(); });
list.addEventListener('scroll', () => { drawTimer ||= setTimeout(showPages, 120); }, { passive: true });
list.addEventListener('click', e => { const b = e.target.closest('button'); if (b) openViewer(b.region, b.region.p); });
function showPages() {
  drawTimer = 0; const n = listing, H = list.clientHeight, kids = list.children; if (!kids.length) return;
  let a = 0, b = kids.length - 1; const y = list.scrollTop;
  while (a < b) { const m = a + b >> 1; if (kids[m].offsetTop + kids[m].offsetHeight > y + H * .4) b = m; else a = m + 1; }
  $('pages-label').textContent = `PDF page ${a + 1} of ${kids.length}`;
  const near = [...kids].filter(k => k.offsetTop < y + 1.8 * H && k.offsetTop + k.offsetHeight > y - .8 * H);
  list.querySelectorAll('canvas').forEach(c => { if (!near.includes(c.parentNode)) { c.width = 0; c.remove(); } });
  for (const k of near) drawing = drawing.then(async () => {
    if (n !== listing || k.firstChild || k.offsetTop > list.scrollTop + 2.2 * H || k.offsetTop + k.offsetHeight < list.scrollTop - 1.2 * H) return;
    const c = document.createElement('canvas'); await drawRegion(await getPdf(), c, k.region, k.clientWidth * Math.min(devicePixelRatio, 3));
    if (n === listing && !k.firstChild) k.append(c);
  }).catch(e => console.warn('page', e));
}

async function showPage(p) { const doc = await getPdf(); openViewer(await pageSize(doc, p), p); }

async function openViewer(region, page = 0) {
  const n = ++viewing;
  try {
    const doc = await getPdf();
    if (!$('viewer').open) $('viewer').showModal();
    zoomed.page = page;
    $('prev-page').style.visibility = $('next-page').style.visibility = page ? '' : 'hidden';
    $('prev-page').disabled = page <= 1; $('next-page').disabled = page >= content.pages;
    $('viewer-label').textContent = `PDF page ${region.p} of ${content.pages}`;
    const c = document.createElement('canvas');
    const W = pan.clientWidth, H = pan.clientHeight - 60, fit = Math.min(W / region.w, H / region.h);
    await drawRegion(doc, c, region, region.w * fit * Math.min(devicePixelRatio, 3) * 1.8);
    if (n !== viewing) return;
    sheet.width = c.width; sheet.height = c.height; sheet.getContext('2d').drawImage(c, 0, 0); c.width = 0;
    Object.assign(zoomed, { w: region.w * fit, h: region.h * fit, z: 1 });
    sheet.style.width = zoomed.w + 'px'; sheet.style.height = zoomed.h + 'px'; place();
  } catch (e) { console.warn(e); $('viewer-label').textContent = 'This page could not be drawn'; }
}
function place() {
  const W = pan.clientWidth, H = pan.clientHeight - 60, w = zoomed.w * zoomed.z, h = zoomed.h * zoomed.z;
  zoomed.x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, zoomed.x));
  zoomed.y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, zoomed.y));
  sheet.style.transform = `translate(${zoomed.x}px,${zoomed.y}px) scale(${zoomed.z})`;
}
function zoom(z, cx, cy) {
  z = Math.max(1, Math.min(6, z)); zoomed.x = cx - (cx - zoomed.x) * z / zoomed.z; zoomed.y = cy - (cy - zoomed.y) * z / zoomed.z; zoomed.z = z; place();
}
const middle = () => { const [a, b] = [...touches.values()]; return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { ...a, d: 0 }; };
let lastTap = 0;
pan.addEventListener('pointerdown', e => { touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); try { pan.setPointerCapture(e.pointerId); } catch { /* gone */ } });
pan.addEventListener('pointermove', e => {
  const t = touches.get(e.pointerId); if (!t) return;
  const a = middle(); t.x = e.clientX; t.y = e.clientY; const b = middle();
  zoomed.x += b.x - a.x; zoomed.y += b.y - a.y;
  if (a.d && b.d) zoom(zoomed.z * b.d / a.d, b.x, b.y); else place();
});
for (const type of ['pointerup', 'pointercancel']) pan.addEventListener(type, e => {
  const t = touches.get(e.pointerId); touches.delete(e.pointerId);
  if (!t || type !== 'pointerup' || touches.size || Math.hypot(t.x - t.x0, t.y - t.y0) > 9) return;
  if (e.timeStamp - lastTap < 320) { zoom(zoomed.z > 1.2 ? 1 : 2.5, e.clientX, e.clientY); lastTap = 0; } else lastTap = e.timeStamp;
});
pan.addEventListener('wheel', e => { e.preventDefault(); zoom(zoomed.z * Math.exp(-e.deltaY / 300), e.clientX, e.clientY); }, { passive: false });
$('viewer').addEventListener('close', () => { viewing++; touches.clear(); sheet.width = 0; });
$('prev-page').onclick = () => zoomed.page > 1 && showPage(zoomed.page - 1);
$('next-page').onclick = () => zoomed.page && zoomed.page < content.pages && showPage(zoomed.page + 1);

// ------------------------------------------------------------ start

paint();
drawShelf().catch(e => { console.error(e); $('empty').hidden = false; say('This browser is not allowing the app to store books. Private browsing causes this.'); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const had = navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => { /* offline */ }); });
  }).catch(() => { /* works online only */ });
  // A new version has arrived: switch to it straight away, unless a book is open or being added.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !book && !adding && !document.querySelector('dialog[open]')) location.reload(); });
}
