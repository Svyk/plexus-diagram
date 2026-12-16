# Spec: Margin notes, links to highlights, print as text, drop chutes (round "margin notes", 3.69.0)

Status: written from the code as merged on `feat/marginalia-int` for 3.69.0. Where an older plan and the code differ, this file follows the code. Module contracts are in `docs/api-plexus-3.0.md`; the item, edge and board keys are in `docs/spec-plexus-3.0.md`.

## 0. What this round adds

One note can sit beside the text it is about and link, with a label, to one or more highlights. The note is an ordinary Roam block, and each link is an ordinary Roam attribute on it, so the graph holds everything and nothing needs the plugin to be read. On top of that storage:

1. A margin column beside the PDF, web and EPUB readers (sections 3 to 5).
2. Board arrows that end on a highlight: a highlight painted inside a clipping, or highlighted words inside a block card (section 6).
3. Print a web article, an EPUB chapter or a Roam page as text with a note margin, and lift a photo of the marked-up paper back (sections 7 and 8).
4. A handwritten note tied to several marks keeps every one of them as a link (section 8).
5. Drop chutes: a pill that sends dropped cards to a far section (section 9).

The storage rules and the parsing and planning code are shared with the roam-margin-notes extension and Roam Plexus through a copied folder (section 10).

## 1. Storage

Checked against Roam's attribute model (`attributes-data-model-new.md` and `data-model.md` in the Roam developer docs).

- **Anchor.** A block. A Roam PDF highlight block, a web or EPUB highlight row (`> "quote"` under the card's `Highlights`), or any Roam block. A link can narrow a block to one span of its text with a quote.
- **Note.** Any block.
- **Link**, note to anchor, in one of two forms:
  1. *Child.* The note is a child of a highlight block. This is Roam's own rule for PDF highlight notes. No label.
  2. *Attribute.* A direct child of the note, or of a `roam/meta::` child of the note, with the string `label:: ((anchorUid))`.

An outline, made-up text:

```
- Steeping green tea hotter than 80 °C mostly brings out bitterness     <- the note
    - contradicts:: ((hl-steep))                                           <- one link, label "contradicts"
    - supports:: ((hl-water)) ((hl-leaf))                                  <- two links, one label (refs-only tail)
    - see also::                                                           <- bare attribute
        - ((hl-cup))                                                       <- one link per refs-only child
    - questions:: ((blk-brew))                                             <- a span link: exactly one reference
        - quote:: a short steep at a lower heat                            <- names the span
```

Rules (the shared core holds them; every writer in this repo goes through it):

- A tail made only of references and whitespace gives one value per reference. A tail with anything else (a comma counts) is text, not a link.
- A non-blank tail takes the value position; children of that block are sub-content. A bare `label::` takes refs-only children as values.
- A span link always has its own attribute block: one reference and one `quote::` child. A second reference is never added to a block with a `quote::` child, and a `quote::` child is never added to a block with several references.
- Only block references `((uid))` are link targets. Page references and tags in the same attribute are kept and ignored.
- Label: trimmed, 1 to 60 characters, no colon at all, no line break, nothing Roam would not read back as the same attribute name (`[[page]]`, `#.class`), does not start with `BT_attr`, is not `quote`, is not a pass-through name (`roam/meta` plus the board's own list). Default label `about`. The board's arrow labels, the lift dialog's link labels and the margin's label editor all use this one check (`checkLabel` in the core; `checkLinkLabel` in `src/model/attr-model.js` and `src/model/lift-links.js` call it).
- No props are written for notes or links. `:harc/*` and `:entity/attrs` are never written. A user's attribute block is never reshaped beyond adding or removing one reference, and `BT_attr*` blocks are never touched.
- Graph writes happen only on an explicit user action; one action is one undo step.
- Unlink removes one reference. The attribute block goes only when that was its last value and it has no children other than `quote::`. A plan that would turn a reference under the block into a new value is refused (`sub-content`). A note block is never deleted as a side effect.
- A reference to a deleted block shows as missing, with a remove action. Nothing is cleaned up silently.

New places a note is made:

| Made from | The new note lives |
|---|---|
| Note in a reader (PDF, web, EPUB) | A child of the highlight |
| An arrow drawn on a board from a block card to a highlight | The source card's block holds the attribute; no new note |
| A lift of a marked-up text sheet | A child of its first passage's block, with an ink child (section 8) |
| A lift of a PDF sheet | A child of the first highlight, as before; further passages as attributes |

Files: `src/vendor/margin/core/` (rules), `src/margin/read.js`, `src/margin/index.js`, `src/session.js` (`planGraphLink`, `planGraphUnlink`, `planGraphChange`). Tests: `test/margin-read.test.js`, `test/margin-write.test.js`, `test/mn-bfa-core-fit.test.js` (24 shapes against the core), `test/mn-be4-core-fit.test.js`, `test/mn-fin-label-fit.test.js` (1,152 labels through every check).

## 2. `session.margin`

`session.margin` is `null` until a reader asks for it; `session.ensureMargin()` makes it. The code lives in the reader piece; start code holds only the forwarder (`src/session-margin.js`), and the session's end destroys it.

- **Read.** `margin.read(anchors)` takes the highlight blocks a pane shows, in reading order, and returns what core `buildMargin` returns plus `anchors` (a 60-character preview per anchor), `missing` and `rev`. It is at most three `pull_many` reads: the anchors with their child notes (six levels) and reverse references (`(limit :block/_refs nil)`, six parents up); the notes found through references; a check that link targets outside the anchors still exist. A note found through a reference is kept only when the core reads a link out of that very block. An attribute block is never a note, and an attribute child or a child highlight of a highlight is not one either. A read where Roam answered only in part comes back `failed: true, partial: true`, and the panes keep what they show until a full read.
- **Watch.** `margin.watch(anchors, onChange)` calls back at most once per frame: after our own writes, on `refresh()`, when the window becomes visible, and when the anchors' source changes. A source change is heard through the reader's own page watch where it has one, otherwise one light watch per source. Source notices wait for 500 ms of quiet (`SETTLE_MS`), so typing a note costs one full read after the typing stops, not one per save. `stop()` removes the watch; an idle margin holds no watch, listener or timer.
- **Write.** `addNote`, `link`, `unlink`, `relabel`, each one `host.group` on the session's write queue, each reading the note fresh and applying the core's plan in order. A relabel writes the new link before removing the old one: a refused create leaves the old link, a refused removal leaves both and says so. Expected refusals return `{ ok: false, reason }` with the core's words plus `locked`, `missing`, `offline`, `partial`.
- **Labels.** `margin.labels()` gives recent labels (12, kept per graph in localStorage `plexus-diagram:mgn-labels:<graph>`), then the labels in view and Roam Compass relation names when Compass is loaded (24 suggestions).
- **Kit host.** `margin.kitHost({ doc, root })` gives the kit column its adapter: a note mounts as a real Roam block (`renderBlock`, folded), Escape ends the edit and gives focus back to the note's box, and the theme maps `--mgn-*` to `--pxd-*` under `.pxd-mgn-root`.

Files: `src/session-margin.js`, `src/margin/index.js`, `src/margin/read.js`, `src/margin/kit-host.js`, `src/css/margin-theme.css`; host `marginPull`, `watchMarginSource` in `src/host/roam.js`. Tests: `test/margin-*.test.js` (read, write, watch, labels, host, kit-host, session, speed), `test/mn-fin-margin-life.test.js`. Speed: 300 anchors with 60 linked notes, our own code under 10 ms (20 in CI) in `test/margin-speed.test.js`.

## 3. The PDF reader margin

- The kit column sits in our own `div.pxd-mgn` inside the reader's scroller, so it scrolls with the pages and nothing runs on scroll. The pages make room through one class and one variable on our pane (`.pxd-read--mgn`, `--pxd-mgn-reserve`).
- Notes are placed from each highlight's stored `:pdf-highlight` position times the page boxes, so notes beside pages not painted yet are already in place. One change notice (a ResizeObserver on the scroller and on the viewer) drops the caches and tells the kit once.
- The `Margin notes` pill (¶) turns the margin off on this device (localStorage `pxd-read-margin`, on by default).
- Layout: a 240 px column with a 16 px gap when a page of at least 320 px fits beside it; otherwise a slim strip of markers (20 px) whose markers open the note in a popover. Fit width leaves the column free.
- **Note** is first on the selection bar when the margin is on. Over an existing highlight it focuses that highlight's note or makes one. On a fresh selection it asks Roam to make the highlight and the note follows when the new highlight appears; a dismissed colour picker, a new press or Escape cancels that waiting note, so no note is ever written later that nobody asked for.
- Link: press the note's dot and pick highlights (Done finishes), or drag from the dot onto a highlight. Both write `about:: ((highlight))`. The label chip renames, a chip for a highlight in this PDF jumps there with a `Back` button, a chip for anything else opens it in the sidebar, a missing target offers remove.
- The highlight drawer shows each highlight's margin note (first line, 80 characters) and how many links it has; a click opens the note, or makes one.
- The note menu (`⋯`) has Add to board (the note and its highlights placed beside the PDF card in one step, arrows coming from the board's derived links) and Open in sidebar.
- Opening a second PDF never shows the first PDF's notes.

Files: `src/view/read-margin.js`, `src/css/read-margin.css`; `src/view/read-pane.js`, `src/view/read-drawer.js`, `src/view/make-highlight.js` (`position`), `placeManyPlan`. Tests: `test/read-margin-mn3.test.js`, `test/read-pane-mn3.test.js`. Speed: 300 highlights and 60 notes, one change notice plus layout under 12 ms (24 in CI).

## 4. The web and EPUB margins

- The kit column is mounted inside the text column. Geometry is read in one pass over the painted marks (`mark[data-pxd-hl]`) and cached until the next change notice (the pane's `onLayout` and a ResizeObserver). No scroll listener.
- **Wide and narrow.** A scroll box of 600 px or more gets a 220 px column on the right and the pane grows by 240 px. A narrower one puts each note inline under its paragraph, with a coloured tag that names its highlight and jumps to it. Switching keeps the first paragraph on screen in place.
- **EPUB.** The same per chapter; only the open chapter's highlights are anchors.
- **Note** on the selection bar makes the highlight and its empty note child in the highlight's own write: one undo step removes both. A write that fails part way deletes what it made in the same step. The note's box is focused.
- A web highlight's quote is built from the article's paragraph text, never from the page selection's string, so a drag across an inline note quotes only the article. A selection that starts or ends in a note is not offered as a highlight. Keys and selections inside a note stay the note's, and Escape in an EPUB note, the label editor or pick mode ends that, not the reader.
- **Long articles.** Notes whose highlight is past the loaded rows are listed under "Further down (N)" at the end (12 rows, then "N more"); choosing one loads the article to it and focuses the note.

Files: `src/view/text-margin.js`, `src/css/text-margin.css`, `src/view/web-pane.js`, `src/view/epub-pane.js`, `src/view/board-view.js` (EPUB key branch). Tests: `test/mn9-text-margin.test.js`, `test/mn9-web-margin.test.js`, `test/mn9-epub-margin.test.js`, `test/mfa-1-reader-keys.test.js`, `test/mfa-2-note-undo.test.js`, `test/mfa-3-quote.test.js`. Speed: 200 highlights and 60 notes, our work after a width change under 8 ms.

### 4.1 Web highlights, second pass

- A web highlight row keeps `props["plexus-web"] = { web, color, mark?, para, offset, length }` beside the quote; old quote-only rows still work, and the row string is plain `> "quote"`.
- Painting uses the stored position when the words there equal the quote, else the nearest occurrence, else the first. A quote can run over several paragraphs (up to 4,000 characters).
- The selection bar offers the five colours, and Highlight, Underline and Bar, in the web reader and the EPUB pane (`mark` in `plexus-web` and `plexus-epub`). A bar is a line in the left margin beside the passage, placed again on reflow; bars over the same lines stand side by side, and highlights over the same words nest.
- A card keeps up to 200 article rows (was 40); the pane shows 40, then "Show N more". A drawer quote loads what it needs and jumps there. A fetch of more than 45 writes is one undo step that puts the old readable block back whole (open state, headings, props and children under its rows), or Roam's own steps when the old tree is larger than 2,000 blocks or 12 levels.

Files: `src/model/web-card.js`, `src/view/mark-layout.js`, `src/model/epub.js`, `src/model/epub-source.js`. Tests: `test/mn-web-highlights.test.js`, `test/r11-w3b-epub.test.js`, `test/mn-bfb-web-undo.test.js`.

### 4.2 Handwritten notes show their ink

- Ink is the `plexus-ink` block prop (`{ v: 1, color, paths, page?, sheet?, box?, lift? }`, paths in 0..1000 on both axes of the page or sheet). Two holders: a PDF pen note, whose `✎ Ink · N strokes` child holds the prop itself and is read as the note; and a text-sheet note, whose typed block has that child holding the prop with `sheet` and `box`.
- The margin read pulls `:block/props` on each note and its direct children (limit form kept) and returns `inks`; the box is worked out at read time. `session.margin` adds `inkOf(noteUid)`, `onInk(fn)` and `removeInk(noteUid)`.
- `src/margin/ink-note.js` (pure): `inkBoxOf` crops to the ink with a pad of max(3, 4 %) in one even unit (`ky` is the paper's height over width, from `sheet`, else the PDF page size, else 1); `inkSvg` draws at most the column width and 160 px tall, never above the paper's natural size, with lines of 1 to 2.2 CSS px (`vector-effect="non-scaling-stroke"`, a highlighter three times that); `readableInk` moves only lightness until the pen reaches 3:1 on the note surface of both themes, keeping hue, saturation and a highlighter's alpha.
- The kit host puts a `button.pxd-mgn-ink` before the element the Roam block renders into, in column, inline and popover modes; a note without ink mounts as before. A click opens a larger view (`.pxd-mgn-inkpop`, up to 480 × 360) that Escape, × or a press outside closes, focus going back to the ink. A theme change redraws ink drawn for the other theme.
- **Remove ink…** in the PDF note menu shows only on a note with ink and asks first ("Remove this note's ink? Its words stay."). It deletes the ink child, or drops the prop from a pen note through `host.dropProp`, in one `host.group`. On a PDF pen note this also takes the strokes off the PDF page, and the `✎ Ink · N strokes` text stays.
- The ink styles load with the reader piece. 60 notes with 20 inked: the ink adds under 3 ms (6 in CI), with no scroll listener, frame or timer.

Files: `src/margin/ink-note.js`, `src/css/margin-ink.css`, `src/margin/read.js` (`inkHolderOf`, `pageSizeOf`), `src/margin/index.js`, `src/margin/kit-host.js`, `src/view/read-margin.js` (`openMenu`), `src/host/roam.js` (`dropProp`). Tests: `test/mn14-ink-note.test.js`, `test/mn14-ink-mount.test.js`, `test/mn14-ink-menu.test.js`, `test/mn14-ink-speed.test.js`. Not checked live in Roam yet: the three modes, the dark theme, Escape order against the board and reader, one undo after Remove.

## 5. The margin's code and styles load with the reader

The margin code, the kit and the kit stylesheet are part of the reader piece. The piece splitter (`scripts/pieces.mjs`) reads `.mgn-*` classes as well as `.pxd-*`, so the kit's rules sit in the reader piece's sheet and the start sheet has none; the Depot build keeps one sheet with all of them. Tests: `test/mn-fin-kit-sheet.test.js`, `test/margin-session.test.js`, `test/pieces.test.js`.

## 6. Highlights as arrow ends on a board

### 6.1 A highlight inside a clipping

- A highlight painted inside a live clipping is an arrow end. Connect (or Option-drag from the mark) finds it by a geometry hit test; mark nodes keep `pointer-events: none`. The edge stores the highlight uid in `fromBlock` / `toBlock`, the end is drawn on the mark and follows repaint, move and zoom, and falls back to the clipping's edge when the mark is out of the visible part.
- Attribute links to a highlight that is on the board only as a mark land on that mark (link key `from->to#hl`); a highlight card wins over a mark, and two links into one clipping stay two arrows. The clipping view reports which highlights it painted, and the session re-reads only the references of new marks, so panning and zooming make no Roam query.

### 6.2 Highlighted words inside a block card

- While a connect gesture is over `^^highlighted words^^` in a block card, the words outline (our own `.pxd-span-ol` element; nothing is added to Roam's nodes) and the arrow ends on them. Only connect and edge-end gestures ask; hovering and card drags never do, and a drag reads the card's spans once.
- The end follows zoom and the card body's scroll, and falls back to the card when the words are out of view.
- Spans inside block refs, embeds, the editor, clippings and page cards are skipped. A span whose words hold a `{{macro}}` or a block reference, or are longer than 500 characters, is not quoted: the arrow ends on the block as a whole.
- An arrow that ends on words cannot be reversed.

### 6.3 Drawing writes the link at once

- An arrow from a block card (a card whose target is a block) to a highlight card, a clipping mark or highlighted words writes the attribute under the source block in the same undo step: `about:: ((highlight))`, or `about:: ((block))` with a `quote::` child for words. The edge keeps `graphFrom` / `graphTo` (and `toQuote`).
- Renaming the arrow relabels the link; moving either end moves the link (the old one unlinked, the new one linked, one step); moved onto a card that cannot hold it, the arrow becomes a plain board arrow and the old link goes. Deleting the arrow leaves the attribute, and the derived arrow takes its place; the derived arrow's bar has Remove link from graph. A whole-block graph-link arrow cannot be reversed either. A pinned derived link, single or in a batch, takes over its graph link.
- Every plan goes through the core's `planLink`, `planUnlink`, `planRelabel` and `planSetQuote` over the note's own children only, and a plan that would delete a block whose children were not read is refused with a toast. Write to graph on an ordinary arrow uses the same label check.
- Span links already in the graph (an attribute with one block ref and a `quote::` child) draw as faint arrows onto the words.

Files: `src/model/mark-ends.js`, `src/model/span-ends.js`, `src/css/span-ends.css`, `src/model/links.js` (`reduceLinks`), `src/view/edges.js` (`setLinkMeasures`), `src/view/cards.js` (`spanAt`, `measureRow`, `clipMarksOf`), `src/view/clipping-view.js` (`markAt`, `markIndex`), `src/session.js`, `src/model/schema.js` (`edgeQuote`), `src/model/attr-model.js` (`planRemoveValue` `ref` mode), `src/host/roam.js` (`linkRowsOf` quote read, `ownAttrKidsMany`). Tests: `test/mn-be-*.test.js`, `test/mn-be4-*.test.js`, `test/mn-bfa-*.test.js`, `test/mn-bfb-span-opaque.test.js`, `test/mn-bfb-span-drag.test.js`, `test/mn-bfb-row-measure.test.js`. Speed: 20 clippings with 200 marks, 0.55 ms a settle (budget 4 ms); 400 cards with no quotes, no hit tests.

## 7. Print as text and the line map

- **Print for markup…** on a web card, a page card, the web reader (Print…) and the EPUB reader (⎙) lays the text out line by line itself: one column with a 58 mm note margin (on the right, or outside on two-sided prints) or two columns with a 16 mm margin beside each; Letter or A4; up to 60 sheets a print. Every printed line is one SVG `<text>` at its mapped place and width; highlights already on the text print as light bands; the running head carries the title and the sheet number; corner marks and the sheet code are the poster round's.
- Sources: a web article is fetched in full for the print (up to 2,000 paragraphs, nothing written), with the stored rows as a fallback; an EPUB prints the open chapter; a Roam page prints its blocks as paragraphs indented by depth, headings kept, code, embeds, queries and lone pictures as one placeholder line, up to 2,000 blocks.
- Print writes one `text` sheet record per sheet under the board, in one write. The record keeps the line map: for each line its box, block and character range; the column and margin boxes; the printed highlight bands; and a hash of each block's printed text. A full sheet's map is 1.3 KB (one column) to 2.6 KB (two columns).

```
{"kind":"text","paper":"letter",
 "source":{"kind":"web","uid":"cardUid01","url":"https://example.com/tea","title":"A note on tea","full":true},
 "layout":{"paper":"letter","columns":1,"side":"right","note":58,"size":3.7},
 "map":{"v":1,"col":[[24.5,30.64,102.9,224.26]],"mar":[[133.4,30.64,58,224.26]],
  "b":[["","1ftmtgr","title",8.94],["p0","1wxq6hj","p",5.11]],
  "l":[[245,306,421,0,0,13],[245,419,962,1,0,52]],"hl":[[1,0,9,"yellow"]]}}
```

Files: `src/model/print-text.js`, `src/model/print-sheet.js` (`sheetRecord`, `parseSheetRecord`), `src/view/print-dialog.js` (`openTextPrintDialog`, `loadTextSource`, `liftTextSource`). Tests: `test/print-text.test.js`, `test/print-text-dialog.test.js`, `test/print-text-lift.test.js`, `test/print-text-speed.test.js` (2,000 blocks under 150 ms).

## 8. Lifting marks and notes back

### 8.1 Several anchors per note (all sheets)

The lift core gives every handwritten note `anchors: [{ mark, via, by }]`: an arrow with one end at the note and the other on a highlight, underline or side bar (`arrow`); a plain line from the note to such a mark (`line`); or the nearest mark when neither exists (`near`). `anchor` stays the first one for older callers.

- **PDF sheet.** The note becomes a child of its first anchor's new highlight; every further anchor becomes `label:: ((highlight))` under the note, with targets made in the same lift or in an earlier one.
- **Board sheet.** A typed note tied only to one clipping highlight stays its child; any other note becomes a card with one labelled connection per link, and `label:: ((highlight))` under the card when the anchor is a clipping highlight made in the same lift.
- **The dialog** lists each note's links, one row per anchor: a keep tick, the anchor's first words and a label field (default `about`, checked as in section 1). Unticking a link drops it and lifts its line as ink.

### 8.2 Text sheets

A photo of a printed text sheet is read through its line map:

- Highlight and underline bands become word ranges; a side bar covers whole lines; a note's column comes from the map.
- Web articles and EPUB chapters get highlight rows with the mark kind (highlight, underline, bar); a Roam page gets `^^…^^` around the words in its blocks (a bar alone is kept as ink).
- A handwritten note becomes a margin note: a child of its first passage's block, with its ink as a `✎ Ink · N strokes` child (`plexus-ink`), its text empty or prefilled by the image helper, and one link per further passage (a span link with `quote::` when it is a span of a Roam block, also a second span in the same block). A note with no line or arrow is tied to the lines beside it.
- Marks on a block whose text changed since printing go to **Place by hand**, with a reason and a Show button; nothing is guessed. So do marks that run across formatting or code, a mark on an attribute line or on a value under one, and a band over a task's checkbox alone; a highlight over a task starts after its `{{[[TODO]]}}`.
- **Apply** is one undo step, and nothing is written before it. A block changed or open in Roam's editor after the dialog read the page is left alone and listed under Place by hand. Lifting the same photo again adds nothing.

Files: `src/model/lift/classify.js` (shared with Roam Plexus), `src/model/lift-apply.js` (`planPdfLift`, `planBoardLift`, `planTextLift`, `textWriteOps`), `src/model/lift-links.js`, `src/model/lift-text.js`, `src/view/lift-dialog.js`, `src/session.js` (`writeLift`). Tests: `test/lift-links.test.js`, `test/lift-link-sheets.test.js`, `test/lift-link-plans.test.js`, `test/lift-dialog-links.test.js`, `test/lift-text*.test.js`. Accuracy on generated text-sheet photos (`tools/lift-text-bench.mjs`, 20 sheets): highlight ranges exact at both ends 99 of 100, note anchors 10 of 10, underlines 5 of 5, no mark in the wrong block. Speed: 60 marks on a 12-sheet print planned and turned into writes in under 30 ms.

## 9. Drop chutes

- A chute is a `text` item whose block string is exactly `((targetUid))` and whose plexus carries `chute: true`. Its target is a section on the board or a nested board card. In the outline it reads as a reference to the section.
- Make one with "Make a drop chute" in a section's menu (placed at the pointer) or from the command sheet with a section selected. The pill shows an arrow, the section's title and colour, and a plain count; it moves, pins and locks like any item and is never resized, connected or edited as text. A chute whose section is gone shows "Section missing" with a remove button.
- Drop cards on the pill, or on its entry in the tool dock's chute strip: they go into the section at free spots, in reading order, in one undo step (14 at a time); tag and attribute sections tag them, and auto-fit sections grow, as a drag does. Locked or pinned cards, sections and other chutes stay put.
- Hover shows a dashed line to the section; a click goes there with a pulse and a `← Back` button for 8 seconds. The count is the cards sent since the board was opened, kept in memory only.
- A board without chutes does no chute work during a drag.

Files: `src/model/chute.js`, `src/view/chute-view.js`, `src/css/chute.css`, `src/model/board.js` (`buildBoard`), `src/session.js` (`createChute`, `commitMove(uids, dx, dy, { into, at })`), `src/view/interactions.js`, `src/view/chrome.js` (dock strip). Tests: `test/dc-chute-*.test.js`. Speed: 400 items with 10 chutes, best 0.017 ms a drop decision (budget 4 ms).

## 10. The shared code under `src/vendor/margin/`

- `core/` (pure: `attr`, `labels`, `links`, `plan`, `spans`, `anchor`, `model`; `CORE_REV` 1) and `kit/` (DOM pieces with no Roam calls: column, chips, label editor, connectors, pick mode, layout, theme, `kit.css` under `.mgn-root`; `KIT_REV` 2) are byte-for-byte copies from the roam-margin-notes repository. `SOURCE.md` and `manifest.json` name the source commit and hold the sha256 of every file.
- Never edit them here. Fix in roam-margin-notes, then refresh with `node tools/vendor-margin.mjs <path to roam-margin-notes> <commit>`, build, and commit the copy with its manifest. `test/vendor-margin.test.js` fails when a copied file differs from its sum, and checks that the core holds no DOM, `window` or Roam API use.
- `tools/doc-check.mjs` skips `src/vendor/`; those exports are documented in the source repository.

## 11. Not built, and open

- A margin beside ordinary Roam pages in the main window: that is the roam-margin-notes extension, not this one.
- PDF underlines and side bars as their own kinds (they lift as highlights).
- EPUB lifts without the book open in the reader.
- Printed words for changed blocks in the Place by hand list (the record keeps hashes only).
- An in-place relabel for a span link block that holds exactly one reference (the core unlinks and links again, so the remark under the old block stays there).
- A toast when an arrow lands on a whole block because its words could not be quoted.
- Releasing the margin when the last reader closes (the session's end releases it today).
- Found by the live checks on this build, fixes not merged yet:
  - PDF margin: **Note** on a fresh selection writes nothing (Roam's current reader passes `onSelection` and a tip context, so `makeHighlight` never reaches Roam's write path). **Note** on a highlight focuses the note's box, not Roam's editor, so typing goes nowhere.
  - Web and EPUB: after **Note** the focus lands on the note box, not Roam's editor; the web reader's Close button sits under the actions row.
  - Board: renaming a graph-link arrow changes only the arrow, and a refused label such as `quote` is taken on the arrow with no toast (section 6.3 describes the intended behaviour).
  - Print as text: undo of a print removes the record but leaves an empty `Print sheets` block, so it takes two steps.
- Not checked live in Roam yet: PDF pick mode on real marks and its Back button, Fit width with the margin on, the lift dialog's link rows, the image card's print offer, the text-sheet lift, and a real browser's line measure against the line map.
