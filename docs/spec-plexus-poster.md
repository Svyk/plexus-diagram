# Spec: Posters, live clippings and paper lift (round "poster")

Source: Andy Matuschak, "Thinking with posters" (Patreon, 2026-11-06; paywalled past the intro) and the
demo on X (2026-12-14, status 2132613774347530364). Demo frames: `~/wo/pxd-poster/andy/`.

## What the demo shows

1. A poster: one large sheet holding excerpt clippings cut from a paper. Each clipping is the real typeset
   page region (fonts, figures), not retyped text. Handwritten notes sit around and on the clippings.
2. A reader pane beside the poster shows the clean PDF. Highlighting in the reader repaints the same passage
   on the poster clipping, and the other way round. A "This poster" filter, a pen, a colour and a scissors
   tool sit in the reader header.
3. Paper round trip ("lifting"): the poster is printed, written on by hand, photographed. The ink is
   separated from the printed text and recomposited onto the clean digital original, at the right place.

## What his earlier posts add (Bluesky and X, 2026-09 to 2026-12; media in `~/wo/pxd-poster/andy/`)

- 2026-09-07 "annotation fusion" (`fusion.mp4`, `fusion-reply.jpg`): photo of an inked paper, markup segmented
  into four layers (Highlights, Notes, Arrows, Drawings), each handwritten note grouped with the passage it
  points at, then written back into the PDF as native annotations. His verdict: "conceptually wrong.
  Encourages a write-only stance: no good way to continue working with this markup in context." His list of
  what is missing is the requirement list for this round:
  - elaborate handwritten notes (turn them into notes you can keep writing in);
  - change a highlight's extent;
  - connect annotations to each other, across pages;
  - work the annotations into a precis or synthesis bit by bit; see the whole;
  - incremental edits to the paper version over time;
  - cut out parts (original text and markup together) and arrange them into a composition of your own;
    grab annotations "as things".
  "A missing medium that lets me point at something in a paper in context, but also manipulate those
  pointings as first-class objects of their own right, in some other surface."
- 2026-09-10 "poster-ification" (`poster.jpg`, 8064x6048): the poster is a real collage. Printed pages are cut
  up with scissors and glued on a large sheet, with handwriting between the pieces. "Marginalia feel too
  subordinate to the text's structure. A separate precis feels too decontextualized. I want to see the whole
  without leaving the parts behind. And a material I can work with over time."
- 2026-09-15 programmable highlighters (`highlighter.mp4`): green highlight on a citation finds and prints the
  cited paper; orange on a claim prints a skeptical fact-check (verdict, what holds up, what needs
  qualification, sources); a handwritten question circled in purple goes to an agent with its surrounding text.
- 2026-12-15, asked how the digital canvas knows where each physical snippet came from: "Substring matching
  with an index of PDFs on my disk." The physical poster comes first; the digital canvas is built from a photo
  of it, not printed from the computer.

- 2026-09-10 on X (status 2098137186319114310, the same poster): the paper on the poster is Liu et al.,
  "Creative Reading: Scaffolding Reading for Transformation" (arXiv 2606.04308), his favourite HCI paper of the
  year. Its point: reading tools that summarise and extract frame reading as "reading to discard" and hand the
  interpretation to the machine; the "danger zone" is a tool that substitutes for the reader's work. Visible
  X replies (logged out, 2 of 13): one about a shared canvas where people cut up and re-cluster each other's
  posters (sociality; out of scope here).

## Design principle (from that paper and his "write-only" critique)

Every part of this round keeps the reader doing the reading. Clippings, lifted notes and arrows are material
the reader keeps working with, not a finished record. P7 actions scaffold and never substitute: they fetch a
cited paper, or put a skeptical counter-reading or a question back to the reader. No action writes a summary of
a paper onto the board, and an AI result card always leaves an empty "My take" child block under it for the
reader's own judgement.

## What Plexus Diagram has already (3.66.0)

| Demo part | Have | Where |
|---|---|---|
| Reader pane beside the board | yes | PDF side pane, `src/view/read-pane*`, `src/model/read-pane-model.js` |
| Highlight card that jumps back to the passage | yes | `src/model/highlight.js`, `pdf-drag.js` |
| Page region cut from a PDF (scissors) | yes, as area highlight / source pin | `src/model/pdf-pin.js`, `regions.js` |
| Pen on the board and on PDF pages | yes | `src/model/ink.js`, `src/model/pdf-annotate.js` |
| Handwriting read to text | yes, via parse helper (Vision / Qwen3-VL) | `src/host/helper-image-ocr.js` |
| Clipping that shows the real typeset region with live highlights | no | this round, P2 |
| Reader marks for what is on this board ("This poster") | partial (library chip only) | this round, P2 |
| Print a board or PDF pages for markup | no (SVG/PNG export only) | this round, P3 |
| Lift ink from a photo onto the board / PDF | no | this round, P1 + P4 |

## Scope of this round

- P1 Lift core (pure, shared with roam-plexus). `src/model/lift/`.
- P2 Live clippings on the board.
- P3 Print for markup: board region as a poster sheet, PDF pages as markup sheets.
- P4 Lift a photo back: onto the board, onto PDF pages, and through clippings onto their source PDF.
- P5 Collage import: a photo of a cut-and-glued paper poster becomes a board laid out the same way, each paper
  piece a live clipping of its source PDF (found by text matching), the ink between pieces on the board.
- P6 Marks as structure, not pictures: notes, arrows, highlights and drawings are told apart; a handwritten
  note becomes a Roam block grouped with the passage it points at, so it can be written on further.
- P7 Programmable highlights: a colour can carry an action (find the cited paper, skeptical fact-check, ask
  with context), for highlights made on screen and for highlights lifted from paper.

Not in scope: overhead camera, e-ink displays, AR, live capture while writing, a QR library, thermal printers.
Order: P1 and P2 first (running), then P6 (it shapes what P4 and P5 write), then P3 + P4, P5, P7.

## P1 Lift core (`src/model/lift/`, no DOM, no Roam)

Images are `{ width, height, data: Uint8ClampedArray RGBA }` (ImageData shape). Every function is pure and
runs in Node tests. No runtime npm deps. Budget: a 12 MP photo lifts in under 3 s on Svy's Mac in the page
(downsample to a working size of about 2400 px on the long side; keep full size only for the final warp).

### P1.1 Marks (`marks.js`)
- Printed sheets carry four corner finder marks (QR-style 7:7 square, ring 1, gap 1, core 3) inset 8 mm from
  the paper edge, and a sheet code: 24 cells along the bottom margin between the bottom two marks
  (20 data bits + 4 check bits, CRC-4). Bits name the sheet record (P3).
- `renderMarks(sheet)` gives SVG for the marks and code. `detectMarks(img)` finds the four marks by the
  1:1:3:1:1 run-length scan on rows and columns (QR finder method), clusters, and orders them TL TR BR BL.
  Returns `{ corners, score }` or null.
- `readSheetCode(img, H)` samples the code cells through the homography; returns `{ id, ok }`.

### P1.2 Geometry (`homography.js`)
- `homographyFrom4(src, dst)` (DLT, normalised), `invert`, `apply`, `warp(img, H, outW, outH)` bilinear.
- `pageQuadGuess(img)` for photos with no marks (plain printed PDF pages): brightest large quad from
  downsampled edge map; the dialog lets the user drag the four corners when this is wrong.

### P1.3 Registration (`register.js`)
- After the 4-point warp, refine against the rendered original: coarse-to-fine (3 levels) search on gradient
  magnitude images, translation then a small affine (scale, shear, rotation up to 2 deg). Returns the refined
  transform and a residual. Residual above a set limit means "could not line up": say so in the dialog.

### P1.4 Separation (`separate.js`)
- Flatten lighting: divide by a large-radius background estimate (max filter then blur), so paper reads white.
- `inkMask(photoFlat, original)`: a pixel is ink when it is darker than the original by more than a set
  margin, or its chroma differs from the original's by more than a set margin. The original's dark pixels are
  dilated by 1-2 px first, so a small misregistration does not leave printed text as "ink".
- Classes: `pen` (dark or saturated, thin), `highlighter` (light, saturated, broad, sits over text lines),
  `other`. Highlighter colour snaps to the Plexus highlight palette (`HIGHLIGHT_COLORS`).
- Output: `{ penMask, highlights: [{ color, mask }], inkLayer: RGBA with transparent paper }`.

### P1.5 Vectorise (`vectorize.js`)
- Pen mask to strokes: Zhang-Suen thinning, trace the skeleton into polylines, width from a distance
  transform, mapped to pressure `p` in 0..1. Output is the stroke format of `src/model/ink.js`
  (`{ points: [{ x, y, p }] }`), simplified with its `simplifyStroke`.
- Highlight mask to rectangles: connected components, per text line, in sheet coordinates (0..1).

### P1.6 Fixtures and scores (`test/lift-*.test.js`, `tools/lift-bench.mjs`)
- Synthetic set built at test time: a rendered page (pdfjs-dist, dev only) or a drawn text page, known pen
  strokes and highlighter bands, then a random perspective warp, a lighting gradient, paper tint, noise and
  JPEG at q70. Ground truth is kept.
- Scores: corner error (px), ink IoU against the true pen mask, stroke coverage, highlight span F1.
  Gate: corners under 3 px at 2400 px, ink IoU at least 0.80, highlight F1 at least 0.90 on the synthetic
  set. Real photos from Svy are a second set (ask him for three: poster sheet, PDF page, phone at an angle).

## P2 Live clippings (board)

- A clipping is a source pin (`plexus-pin`, kind `pdf`) with a page rectangle, so no new storage. A clipping
  card renders that rectangle of the PDF page through pdf.js at card zoom (cache per zoom level, the way PDF
  covers are cached), with every highlight on that page that overlaps the rectangle painted on top.
- Make one: in the reader, select text or drag a region, then "Clip to board" (or drag onto the board).
  The rectangle defaults to the paragraph around the selection; handles on the card grow or shrink it.
  An existing highlight card gets "Show as clipping" (and back).
- Both ways: a highlight added, recoloured or deleted in the reader repaints every clipping of that page
  (watch the page's highlight blocks, the same watch the reader uses). Selecting text on a clipping and
  picking a colour writes a normal Roam PDF highlight (the reader's writer), which the reader then shows.
- Reader marks: the reader outlines regions that are clipped on this board, in the board colour. The header
  gets a "This board" toggle that limits the highlight list to highlights inside this board's clippings.
- Click a clipping: the reader opens at that page, scrolls to the rectangle and flashes it.

## P3 Print for markup

- Board: "Print as poster..." in the board menu. Pick the area (view, selection, whole board), paper (Letter,
  A4, Tabloid, A3, or tiled N x M of Letter/A4), and margin. Renders with `boardToSvg` (clippings painted as
  page images), adds marks and code, opens the system print dialog from a hidden iframe.
- PDF: "Print pages for markup..." in the PDF reader menu, page range; each page printed full-bleed in the
  marked frame.
- Sheet record: one block under the board (or under the PDF block) inside a collapsed `Print sheets` child,
  string `{{[[plexus-sheet]]}} <date> <paper>`, props `plexus.sheet = { id, kind: "board"|"pdf", rect (world
  units, board) or page (pdf), paper, w, h, made }`. `rect` is the world rectangle the whole paper covers
  (not only the printed content), the same convention as roam-plexus `sceneRect`, so photo-to-board mapping
  is one linear step and either plugin can read the other's sheets. The `id` is the 20-bit code. Printing writes nothing
  else. A sheet record is never written for a board the user has not printed.

## P4 Lift a photo back

- Entry: drop or paste a photo onto the board, or "Lift a photo..." in the board menu and the PDF reader menu.
  On drop, a photo whose marks are found gets a "Lift onto board?" prompt; otherwise it is an ordinary
  picture card, as today.
- Dialog: before/after view, pen / highlighter / other toggles, one strength slider, corner handles when
  marks were not found, and the sheet it matched. Nothing is written until Apply.
- Apply, one undo step:
  - Board sheet: pen strokes become ink items (`plexus.ink`) at their world position; strokes over a card are
    grouped into one ink item per card area. Highlighter over a clipping becomes a real highlight on the
    source PDF at the matching text (text layer span match), so it shows in the reader and every clipping.
    Highlighter elsewhere becomes a translucent ink item.
  - PDF sheet: pen strokes become pen notes on that page (`pdf-annotate.js` format, `Notes by` / date);
    highlighter becomes text highlights (span match), area highlight when no text is found.
  - The photo is kept: uploaded to Roam (encrypted graphs stay `.enc`) as a child of the sheet record.
    Setting "Keep lifted photos" (default on).
- Optional after Apply: "Read handwriting" sends the lifted pen layer (not the print) to the existing OCR path
  and offers the text as a card next to the ink.

### Additions to P2 and P4 from his earlier posts
- P2: a clipping paints pen notes and lifted ink that sit inside its rectangle, not only highlights, so a cut
  piece carries "original text and markup together". A clipping's rectangle handles are also the way to change
  a highlight's extent when the clipping was made from a highlight.
- P4: lifting is incremental. `renderOriginal` for a sheet includes every mark already lifted from earlier
  photos of that sheet, so a new photo of the same paper adds only the new marks and never doubles old ones.
  P4 writes through P6 (notes as blocks, arrows as links), not ink alone; raw ink stays as a picture layer the
  user can show or hide.

## P5 Collage import (the poster comes first)

- Entry: "Import a paper poster..." in the board menu (new board) or on a section (into it). Input: one photo
  of a large sheet with glued paper pieces and handwriting, no marks needed.
- Steps, pure where possible (`src/model/lift/collage.js`, shared): flatten lighting; find the sheet; segment
  pieces (regions of printed text with a paper edge or a background change around them; a piece is a
  quadrilateral, possibly rotated); OCR each piece through the existing OCR path (device OCR or the parse
  helper); match each piece's text against the PDF text index (`src/host/pdf-text-index.js`,
  `boxForQuery` in `src/model/pdf-text-search.js`) with a substring match that tolerates OCR errors (word
  n-grams, then edit distance on the best window). A match gives PDF, page and text span, so the piece becomes
  a clipping of that region at the piece's position, size and rotation on the board.
- Ink: ink on a piece is lifted against that PDF region (P1, P4) and written onto the PDF (so it shows in the
  reader and every clipping); ink between pieces becomes board ink and, through P6, note cards and arrows.
- A piece with no match stays a picture card cut from the photo, marked "source not found", with a "Find
  source..." action (search the library) that turns it into a clipping later.
- The photo is kept on the board as a hidden "paper" layer that can be shown under the cards to compare.
- Board item ids are recorded against piece ids in the board props, so a later photo of the same poster (with
  new pieces or new ink) adds only what is new.

## P6 Marks as structure

- Classify connected ink into Highlights (translucent colour over text), Underlines and side bars (thin lines
  under or beside text lines: treated as highlights of those lines), Notes (handwriting: OCR finds words),
  Arrows (a stroke with a head; tail and head ends found), Drawings (the rest).
- Group: a note joined by an arrow, or nearest within a set distance, to a highlight or underline is that
  highlight's note. An arrow between two pieces or notes is a link between them.
- Write (one undo step): a highlight is a Roam PDF highlight block; its grouped note is a child block with the
  OCR text (editable) and the note's ink as a small picture; ungrouped notes are note cards; arrows between
  cards are board connections; drawings stay ink. The OCR text is shown for checking in the lift dialog
  before Apply, and the user can correct it there.
- Lifted notes stay searchable and alive: their OCR text is ordinary Roam block text (found by Roam search) and
  is indexed by the Plexus library search with a link back to the passage and the clipping.

## P7 Programmable highlights

- Setting per board (off by default): colour rules, each `colour -> action`. Built-in actions:
  - Find the cited paper: the highlighted text holds a citation marker or reference; resolve it against the
    PDF's reference list (parse), search the user's library and the web reader (existing web-card path), add
    the paper (or its page) as a card beside the highlight, linked.
  - Skeptical fact-check: the highlighted claim and its paragraph go to Ask AI with a fixed prompt; the answer
    card holds a verdict, what holds up, what needs qualification, and sources, linked to the highlight.
  - Ask with context: a circled or highlighted handwritten question plus the surrounding passage goes to Ask
    AI; the answer is a card beside it.
- Runs when a highlight of that colour is made on screen, lifted from paper, or by "Run highlight actions" on a
  selection. Never runs on board open. Each run is one write group; a run is not repeated for a highlight that
  already has its result card (the card stores the highlight uid).
- Uses the Ask AI models and keys the user already set; nothing new is sent anywhere unless a rule is on.

## Rules for this round

- Pure model modules for P1 and every plan (strings, props, write counts) in P2 to P4; DOM and Roam calls only
  in `src/view` and `src/host`. Nothing is written on open, pan or zoom.
- Clipping rendering must not cost board open time: placeholders paint first, pages render after the board
  settles, off-screen clippings render when they come into view.
- Tests: area tests only per unit (at most 20 files, `--test-concurrency=2`, `run-limited.sh`); the host runs
  the full check. Start-code units also run `test/atlas-build.test.js` and `test/feature.test.js`.
- API rows for new exports go in `docs/api-plexus-3.0.md`.
- Live checks in Readwisenotes scratch pages only. No Copy commands, no theme toggles, no other extensions'
  settings, never Svy's boards.

## Shared with roam-plexus (Excalidraw)

`src/model/lift/` is written to be copied byte for byte into `roam-plexus` (`src/vendor/lift/`), with a test
there that checks the copy matches. The mark layout and the sheet code are the same in both plugins, so a
photo of a sheet printed from either plugin is recognised by either one (the sheet record says which).
