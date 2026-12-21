# Book Reader

A web app that opens PDFs as paged, reflowed books on iPhone and iPad. It runs entirely on the device: PDFs are never uploaded.

## Put it on your iPhone and iPad

The app needs a web address (https). Any static host works; nothing has to be built.

**GitHub Pages**: in the repository, open Settings > Pages, choose "Deploy from a branch", branch `main`, folder `/ (root)`, and save. The address appears on the same page after a minute or two. On a free GitHub account the repository must be public. It holds only the app, never your PDFs.

Then, on each device:

1. Open the address in Safari.
2. Tap Share, then Add to Home Screen. If it offers "Open as Web App", leave that on.
3. Open Book Reader from the Home Screen **before** adding books. The Home Screen app and Safari keep separate libraries.
4. Tap Add PDFs, choose Browse or Choose File, and pick from iCloud Drive.

## Using it

- Tap the right or left side, or swipe, to turn pages. Arrow keys work on an iPad keyboard.
- Prefer scrolling? In Aa, set Reading to Scroll. Tap anywhere for the controls.
- Tap the middle for the controls: contents, original PDF page, and Aa for text size, font, spacing, margins and light or dark.
- Tap a picture or table to enlarge it. Pinch or double tap to zoom.

## Limits

- Scanned PDFs have no text, so their pages show as pictures and text size has no effect.
- Tables and drawings are shown as pictures cut from the page. They do not wrap.
- A PDF stores positions, not paragraphs, so the layout is worked out by rules and is sometimes wrong. The original page is one tap away.
- Each device has its own library and reading position.
- Deleting the Home Screen icon deletes that library. Your PDFs in iCloud are not touched.

## For whoever changes the code

| File | What it does |
| --- | --- |
| `js/extract.js` | PDF page to paragraphs, headings, lists and pictures. No browser dependency. |
| `js/pager.js` | Lays blocks out as pages and tracks the reading position |
| `js/scroller.js` | The same book as one scrolling column |
| `js/blocks.js` | Builds the text and picture elements both views use |
| `js/pdf.js` | Opens files and draws page regions, using pdf.js |
| `js/store.js` | The library, in IndexedDB |
| `js/app.js` | Screens, gestures and settings |
| `sw.js` | Offline copy. **Change `VERSION` with every release**, or devices keep the old app |

Raise `EXTRACT_VERSION` in `js/extract.js` when its output changes; books are then reprocessed when next opened.

Run locally: `python3 -m http.server`. See what a PDF turns into: `npm install`, then `node test/dump.mjs file.pdf`.

pdf.js 6.5.438 (Apache 2.0) is in `vendor/pdfjs`.
