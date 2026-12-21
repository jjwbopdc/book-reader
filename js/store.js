// The library, kept in this browser's IndexedDB.
//   books    { id, title, author, file, size, added, opened, pages, scanned, cover, pos, progress }
//   content  { id, version, blocks, toc, pages, spaced, scanned, chars }
//   files    { id, data }   the PDF itself, for pictures and the original-page view

let ready;
const open = () => ready ??= new Promise((ok, no) => {
  const q = indexedDB.open('book-reader', 1);
  q.onupgradeneeded = () => ['books', 'content', 'files'].forEach(s => q.result.createObjectStore(s, { keyPath: 'id' }));
  q.onsuccess = () => {
    q.result.onclose = () => ready = null; // iOS can drop the connection while the app sleeps
    q.result.onversionchange = () => { q.result.close(); ready = null; };
    ok(q.result);
  };
  q.onerror = () => { ready = null; no(q.error); };
});

async function run(stores, mode, work, retry = true) {
  try {
    const db = await open();
    return await new Promise((ok, no) => {
      const t = db.transaction(stores, mode), q = work(...stores.map(s => t.objectStore(s)));
      t.oncomplete = () => ok(q?.result);
      t.onabort = t.onerror = () => no(t.error || new Error('Storage failed'));
    });
  } catch (e) {
    if (retry && e.name === 'InvalidStateError') { ready = null; return run(stores, mode, work, false); }
    throw e;
  }
}

export const listBooks = () => run(['books'], 'readonly', s => s.getAll());
export const getBook = id => run(['books'], 'readonly', s => s.get(id));
export const getContent = id => run(['content'], 'readonly', s => s.get(id));
export const getFile = id => run(['files'], 'readonly', s => s.get(id));
export const addBook = (book, content, data) => run(['books', 'content', 'files'], 'readwrite', (b, c, f) => {
  b.put(book); c.put({ ...content, id: book.id }); f.put({ id: book.id, data });
});
export const putContent = (id, content) => run(['content'], 'readwrite', c => c.put({ ...content, id }));
export const removeBook = id => run(['books', 'content', 'files'], 'readwrite', (...s) => { s.forEach(x => x.delete(id)); });
// Read and write in one transaction, so saving the page never undoes a rename.
export const updateBook = (id, change) => run(['books'], 'readwrite', s => {
  const q = s.get(id); q.onsuccess = () => q.result && s.put({ ...q.result, ...change });
});
