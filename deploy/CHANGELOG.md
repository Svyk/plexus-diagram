# Changelog

## 3.70.0 — 2026-12-16

Board to outline, ink snapshots and resize fixes. Cards, a selection or a whole section now go from the board into any Roam outline as references, a pen drawing leaves a picture of what it circled in its block so the text side shows it, and pictures and tables follow the card as soon as you resize them.

- **Board to outline.** Hold Option and drag a card, a selection or a section out of the board onto any Roam outline, on the page or in the right sidebar, and it drops references in reading order, nested by section, with a drop line and a badge while you drag. Hold Option and Shift to drop aliases instead (`[first words](((uid)))`, up to 60 characters, markup stripped). Page cards drop as `[[Page]]`; pen strokes and drop chutes are skipped. A drop into a board's own outline is refused, so a board never ends up holding references to itself. One undo takes back the whole drop. Escape, losing focus, a release outside an outline, or letting go of the mouse button cancels it and writes nothing. **Copy as references** in the Export menu and the board menu copies the same nested list to the clipboard.
- **Ink snapshots.** Finishing a pen drawing saves a picture of the circled area, the cards and pictures under it plus the strokes, into the ink block as `![Ink sketch](…)`, so outlines, linked references and arrow blocks show what was circled. The board keeps drawing the strokes. The snapshot goes in with the drawing, so one undo takes back both; moving, resizing or recolouring the ink refreshes it a moment later, and undo, redo or deleting the ink cancels a refresh that has not run. A snapshot nobody needs any more is not uploaded, and one superseded while uploading is removed. Older drawings get **Refresh snapshot** in the ink card's menu. Copy as outline, Markdown export and the AI board reader still say `Ink sketch`, and duplicating an ink makes a fresh snapshot for the copy. Encrypted graphs work too.
- **Pictures resize right away.** A picture you paste, drop or upload into a card, including on an encrypted graph, follows the card on the first resize without a reload, and a card that becomes a picture after you edit it counts as one at once.
- **Tables resize right away.** A new Roam Grid or plain table card follows the card's size on the first resize, in width and height, without a reload.
- **Pictures, tables and PDFs stay visible while you type.** Typing in another card no longer blanks picture cards, Roam Grid tables or PDF readers on the board.

## 3.69.0 — 2026-12-16

Margin notes. A note sits beside the passage it is about and links, with a label, to one or more highlights. The note is an ordinary Roam block and each link an ordinary attribute on it (`contradicts:: ((highlight))`), so the graph holds all of it and reads without the plugin. Margins in the PDF, web and EPUB readers; arrows that end on highlighted words; print an article, a book chapter or a Roam page as text and lift the marked-up paper back; drop chutes that send cards to a far section.

- **Margin notes in the PDF reader.** A column beside the pages scrolls with them and shows the notes on the PDF's highlights: their child notes, and notes anywhere in the graph that link to one of its highlights. Opening and scrolling write nothing. The ¶ **Margin notes** pill turns it off on this device. A narrow reader folds the margin to a strip of markers that open their note. **Note** on selected words saves the highlight through Roam's own highlight button and opens its note with the caret in it. Once you have typed, undo takes back the text, then the note, then the highlight. The highlight drawer shows each highlight's note and how many links it has, and a note's ⋯ menu has **Add to board** (the note and its highlights placed beside the PDF card in one step) and **Open in sidebar**.
- **Links with labels.** Drag from a note's dot onto a highlight to link them; the link is written under the note as `about:: ((highlight))`, one undo step. Click the label to rename it; recent labels, the labels in view and Roam Compass relations are suggested. A link to a highlight in the same PDF jumps there, a link to anything else opens it in the sidebar, and a link to a deleted block shows as missing with a remove button. Both link shapes Roam already has are read: `about:: ((a)) ((b))` and a bare `about::` with one reference per child, also under `roam/meta::`.
- **Margin notes in web articles and EPUB books.** Beside the text when the reader is wide, under their paragraph when it is narrow, with a coloured tag that jumps to the highlight. EPUB notes load chapter by chapter. **Note** on the selection bar makes the highlight and its note together and puts the caret in the note. One undo removes both; once you have typed, undo takes back the text, then the note, then the highlight. In a long article, notes further down than you have loaded are listed at the end; choosing one loads the article up to it.
- **Web highlights remember where you made them.** A web highlight keeps its paragraph and position beside the quote, so a repeated phrase paints in the place you chose, and one highlight can run across paragraphs. Web pages get the five colours, and both readers offer Highlight, Underline and Bar (a line in the margin beside the passage). Long articles keep up to 200 paragraphs (was 40), shown 40 at a time with **Show N more**.
- **Arrows onto highlighted words.** While drawing an arrow, hold it over `^^highlighted words^^` in a block card: the words outline, and the arrow ends on them and follows them through zoom and the card's scroll. The link is written at once as `about:: ((block))` with `quote:: the words` under it, in the same undo step, and moving the arrow moves the link. Deleting the arrow leaves the link in the graph. Span links already in the graph draw as faint arrows onto their words. An arrow that ends on words cannot be reversed.
- **Arrows to highlights write the link.** An arrow from a block card to a highlight card writes `about:: ((highlight))` under the block in the same undo step, and moving either end moves the link. An arrow can also end on a highlight painted inside a clipping, and links written as attributes to such a highlight point at it. Deleting the arrow leaves the link, drawn as a faint arrow whose bar has **Remove link from graph**. Renaming the arrow's label renames the attribute in the same undo step; a label Roam would not read is refused and the old label stays. An arrow that is a link in the graph cannot be reversed.
- **Print for markup, as text.** **Print for markup…** on a web card or a page card, **Print…** in the web reader and ⎙ in the EPUB reader print the text line by line with a wide note margin, or in two columns with a margin beside each, on Letter or A4, up to 60 sheets at a time, with corner marks and a sheet code. Highlights already on the text print as light bands. A web article is fetched in full for the print, and nothing is written to it. Each sheet's print record keeps its line map.
- **Lift a marked-up text sheet.** A photo of that paper lifts back through the line map: highlights and underlines land on the words, side bars on their lines (on a Roam page a side bar stays ink), and a handwritten note becomes a margin note with its ink, linked to every mark it points at. Marks on text changed since printing are listed under **Place by hand**, nothing guessed, and so are marks on an attribute line or on a task box alone; a highlight on a task keeps the task macro first. Apply leaves alone a block that changed after the sheet was read or is open in Roam's editor, and lists it under Place by hand. Nothing is written before Apply, and Apply is one undo step. On 20 generated photos, 99 of 100 highlights landed on exactly the right words and all 10 notes on their passages.
- **One handwritten note, several highlights.** On a PDF or board sheet, an arrow or a plain line from a note to each passage keeps every one: on a PDF the note sits under its first highlight with `about:: ((…))` for the others; on a board it is a card with a labelled connection to each.
- **Handwritten margin notes show their ink.** A note written with the PDF pen, or lifted from a marked-up sheet, shows its handwriting in the margin above its words, cropped to what was written and drawn at a readable size, in its pen colour. Click the ink to see it larger. **Remove ink…** in a note's ⋯ menu in the PDF reader asks first, and the words stay; undo brings the ink back.
- **Drop chutes.** **Make a drop chute** in a section's menu (or **Make a drop chute for the selected section** in the command sheet) puts a small pill on the board with the section's name and colour. Drop cards on it, or on its entry in the tool dock, and they go into the section at free spots in one undo step (up to 14 at once); tag and attribute sections tag them as a drag does. Hover shows a dashed line to the section, a click goes there with a **← Back** button for 8 seconds, and the pill counts the cards it sent this visit. A chute whose section was deleted says **Section missing** and offers to remove it.
- **Fixes.** With a board, the map or a full-screen board open, Roam's Daily Notes, the today button and a link to the page you are on now close it and show that page, and Back still takes you where you were. A Roam Plexus drawing opened from the map opens in its full-screen editor. Moving or removing an arrow's span link keeps what you added under the link in Roam, and removing a link that would turn a reference under it into a new link is refused with a message. Links written by arrows always land under the note itself, joined by a space, whatever the comma and remote-attribute settings. A span over a `{{macro}}` or a block reference ends the arrow on the whole block instead of quoting it. Undo after fetching a long article puts the old text back whole, with your notes under its rows. Escape in an EPUB margin note, the label editor or pick mode no longer closes the reader. Cmd+Z with focus on a button in the PDF reader, such as a strip marker after Escape, runs the board's undo; it used to do nothing. A link taken back by undo leaves its note in the web and EPUB margins at once; the chip used to stay and block a new link to the same highlight. A web highlight dragged across a margin note quotes only the article's words. Renaming a margin link writes the new label before removing the old one, so a failed save cannot drop the link. When Roam answers only part of a margin read, the notes on screen stay. A second PDF never shows the first PDF's notes. A lift that ties a second link into the note's own block writes it as a span link. The lift preview's ink stays dark on its white sheet in dark mode. `boardsWith()` no longer keeps an empty answer after a scan finds a board typed without brackets, and a failed read no longer drops those boards from `listBoards()`. The web reader's header keeps its height in a long article, so Close and Print… stay in reach. The text print dialog's preview no longer covers the From and To sheet fields. A right-click on an image card's picture opens the card menu. A reshaped clipping redraws its face, so arrow ends follow the new frame.
- **Labels.** Link labels in the lift, in the margin and on the board's arrows follow one rule: a label with a colon, or one Roam would not read back as an attribute name (such as `[[page]]`), is refused; `Quote` and other case variants of reserved names are allowed.
- **Boards lookups answer at once.** `PlexusDiagram.listBoards()`, `boardsOn()` and `boardsWith()` keep their answers and check them with one small read per call. On a graph with 84 boards a repeat call took: `listBoards` 459 to 3.1 ms, `boardsOn` 456 to 3.0 ms, `boardsWith` 1,537 to 0.2 ms for a page and 192 to 0.1 ms for a block; a repeat `thumbnail()` of an unchanged board 1,048 to 1.1 ms. Board pickers and the AI tools' board list get the same. The first `listBoards()` after a load takes about 200 ms on a graph with 91 boards (was about 490 ms) once this browser has opened the graph before: the uids of diagram blocks typed without brackets are kept per graph in this browser's storage, and a background scan corrects the list. The first `thumbnail()` of the largest board blocks for about 85 ms (was 1.06 s), and a typical board's picture is ready in about 5 ms (was about 1 s). A board typed as `{{diagram}}` without brackets in another window can take up to a minute to appear (ten on an encrypted graph).
- **Under the hood.** Typing a margin note beside a PDF reads the highlights once, half a second after you stop, not on every save (30 reads to 1 in the counting test). Drawing an arrow over highlighted words reads the card's text once per drag (100 reads to 1 over 50 moves). The margin's code and styles load with the reader, never at start. The margin-note rules and pieces are shared with the roam-margin-notes extension, copied byte for byte into `src/vendor/margin/` with a checksum test, and graph links from arrows are planned by that shared code. The lift core's note classifier changed and is shared with Roam Plexus. Spec: `docs/spec-plexus-marginalia.md`.

## 3.68.0 — 2026-12-15

Speed Wave 7. On the 1,500-card stress board, stalls while zooming are 40 to 70% lower than in 3.67.0, opening a daily page and typing in a card are lighter, and the board no longer pays for what other extensions do to the page: slow replaced built-ins, endless animations on cards you cannot see, and style observers woken by Plexus's own CSS.

- **Other extensions' slow built-ins no longer slow the board.** Some extensions replace `String.prototype.trim`, `parseInt`, `parseFloat` and `setImmediate` for the whole page with script versions 30 to 50 times slower. Plexus's parsers no longer call the page's `trim` (they use their own whitespace test, the same set the language defines), block-string classifiers remember their answer per string (speed flag `parseMemo`), badge chips are rebuilt only when what they show changed (`badgeMemo`), and a badge pass allocates nothing per card.
- **Endless animations you cannot see stop ticking (new, speed flag `quietAnims`).** A spinning task checkbox from another extension, on a card attached outside the board's visible box, cannot run on the compositor and ticked on the main thread every frame: 45 to 50 style recalcs a second and 11 to 13% of the main thread on the stress board at rest. Those animations now pause through the Web Animations API (no CSS or class is written) and play again when their card is in view; all of them pause while the board moves.
- **A zoom step settles once.** The hand-off cover is painted once at the next frame instead of in the attach task and again for each queue change (`coverOncePerSettle`); the overview and cover canvases no longer read each PDF card's source block on every paint (`coverKeyMemo`); title fits are reused across zoom steps (`titleFitCache`); slices that run during a gesture fit the display's real frame on 120 and 240 Hz screens (`hzBudget`); the wheel path allocates nothing per event (`wheelNoAlloc`).
- **Pointer path.** Zooming or panning no longer forces a layout to find the row under the pointer; the connect dot is placed from the card layout and the page is read once, in a frame, only when a card is under the pointer (`rowPortLazy`). Hover on a big board finds the card from a grid instead of scanning every item (`hitGrid`).
- **Edits.** Creating or pasting many cards tells the board once per burst (`burstPublish`); adding a card to a big board no longer re-reads every card for chips and connections (`patchListeners`); typing and adding note cards no longer restart the background link read; typing in a card no longer scans the page for menus, sidebars and dialogs on every key (`menuWatch`, `floatSet`, `sidebarSkip`), and the caret keeper reads layout after paint (`caretFrameRead`).
- **Background work stays out of gestures.** The Atlas index builds in the shared background budget (`atlasBudget`); reads you are waiting for (an open Atlas) still run at once. Piece CSS is added through adopted stylesheets (`pieceSheets`), which does not wake other extensions' `<head>` observers.
- **Speed report v2.** "Copy speed report" now names causes: which built-ins the page has replaced and which extension's code did it, repeating causes with their period and count, a "Your gestures" section that books the board's own pans, drags, zooms and rail steps in the display's real frames, and Roam's own work that was queued through a replaced `setImmediate` is booked to Roam, not to the extension (`slowNames`).
- **Fixes found in review.** The dialog key guard no longer keeps closed dialogs in memory, and a reopened video pane takes the keys again; a block that is a connection end on two boards keeps its chip when the other board removes its connection; closed and deleted boards no longer keep their cards' item objects; unloading removes the display frame clock's listeners; a click in the one frame before the deferred cover paint no longer leaves the burst canvas on screen; the child-row connect dot shows again after the pointer leaves a row and comes back to the same pixel.
- **Measured** on the 1,539-item stress board against 3.67.0 (same window, alternating runs, median of 5; stall time is the sum of frames over 50 ms): rail zoom steps 2,441 to 1,467 ms (-40%), wheel zoom 421 to 170 ms (-60%), trackpad pinch 402 to 113 ms (-72%), Fit 438 to 302 ms (-31%) with its content 100 ms sooner, typing in a card 170 to 68 ms (-60%), 50 cards created at once 1,232 to 735 ms (-40%), adding a card 369 to 294 ms (-20%), opening a daily page 593 to 481 ms (-19%). A cold reload is unchanged. One cost: after a wheel zoom the cards' content lands about 65 ms later (435 to 500 ms), and after 50 cards created at once it lands later in the median (261 to 351 ms, runs vary widely). Turning `hzBudget` or `coverOncePerSettle` off does not bring it back, so the cause is open for the next round.
- Dev only: the stress bench gained speed-flag arms, a warm-up after a build swap, relayed `setImmediate` attribution and function-level trace tools (`tools/live/stress/`).

## 3.67.0 — 2026-12-15

Posters: think on paper, then bring the paper back. Live clippings of PDF regions, print a board or PDF pages with corner marks for markup, and lift a photo of the marked-up sheet back onto the board as ink, highlights and notes. Highlight colours can run actions.

- **Live clippings.** Clip to board from a reader selection, a dragged region or a drag onto the board. A clipping shows that part of the page with its current highlights, pen notes and typed notes, and repaints when a highlight changes. Resize it with the card's edge handles (a pin shared with other cards forks; a pin only it uses reshapes in place). Show as clipping / Show as highlight switches a highlight card and a clipping back and forth, Set highlight to this extent moves the highlight to the clipping's rectangle, and clicking a clipping scrolls the reader there and flashes it. A card that refers to a PDF source pin shows that part of the page.
- **Print for markup.** Print as poster… prints the view, the selection (a selected section prints whole) or the whole board across one or more sheets (paper, orientation, across, down, margin), with each card's text and open children and clippings as images. Print pages for markup… prints PDF pages. Every sheet carries corner marks and a sheet code, and the print leaves one record under a collapsed "Print sheets" block (a small "Print sheet" chip, never a card), in one undo step.
- **Photo ink lift.** Drop or paste a photo of a printed sheet and Plexus offers "Lift onto board?". The lift finds the sheet from its code (or asks which sheet), lines the photo up with the corner marks (or corner handles you drag), takes away what was printed and offers what you drew: pen marks as ink sketches, highlighter bands as highlights (on a PDF sheet they become Roam PDF highlights carrying the words under them), handwritten words as notes. A circle drawn round words marks those words; an arrow drawn between two cards or notes becomes a connection. Nothing is written before Apply, Apply is one undo step, and lifting the same photo again adds nothing. Keep lifted photos (on by default) keeps the photo under its print record. A photo with too much ink or texture, or a board with no printed sheet, says so and writes nothing.
- **Marks as structure.** Lifted marks keep their pen width and colour, a note keeps one box per handwritten line, and closed shapes, underlines and side bars stay what they are on paper.
- **Highlight actions (opt-in per board).** Board menu, Highlight actions…: give a highlight colour an action (Find the cited paper, Skeptical reading or Ask with context). A highlight of that colour made in the reading pane, written by a photo lift, or picked with Run highlight actions gets a result card beside it, linked by an arrow, in one undo step. Suggested rules stay off until you press Save; pen notes and typed notes never trigger them.
- **Find the cited paper.** Reads `[12]`, `(Smith 2020)`, superscripts or a highlighted reference, resolves it against the PDF's reference list, and places the library PDF or page, else a DOI link card, else the reference with "Not found: search the library".
- The lift core (`src/model/lift/`) is shared byte for byte with Roam Plexus 0.65.0.

## 3.66.0 — 2026-12-13

Reliable child-row connector dots on large boards, drag-and-drop child bullets directly into other cards or rows, and Speed Wave 6 for instant fast-scrolling and jumping across large boards.

- **Child-row connector dot stays reliable on large boards.** Fixed a big-board hit-shield race where raising `.pxd-hit-shield` fired a synthetic `pointerleave` on `.pxd-root` and hid `.pxd-row-port` one frame after hover created it. `pointerleave` now ignores the shield transition, `sweepMove` tracks `lastPointer` and `pointerInside`, `hitShield` forwards genuine leaves via `onLeave`, and dropping the shield immediately re-syncs `.pxd-row-port` under the cursor. Positioned `.pxd-row-port` at `right: 0; z-index: 5` so low-zoom edge grips and card overflow never clip or cover it.
- **Drag child bullets into another card or under a specific row.** Dragging a child bullet onto another card (note, block, or page) or directly onto one of its child rows now highlights the target (`Move into card` / `Move under row`, with Option/Alt live-toggling `((ref))`), hover-unfolds collapsed or folded target cards, auto-expands the target on drop, guards against cycles, and undoes in one step via `session.moveBlockToCard`. Dropping onto empty board space continues to tear the block off as a standalone card.
- **Speed Wave 6 — instant rendering anywhere on large boards.** Moved viewport-critical settle steps (`applyLod`, `beginSlice`, `scheduleContent`, `settleAttach`, row-port sync) onto animation-frame slices (`queueFrameParts`) so mouse movement never starves visible cards behind `bgBudget`; preempted stalled `bgIdle` margin timers whenever new on-screen cards arrive; triggered coalesced content mounts when `shellQueue`, `revealNear`, or `sliceStep` attaches newly visible shells; added direct fast `<img>` rendering and burst/overview canvas covers for public non-`.enc` image cards on unencrypted graphs (strictly preserving Roam `renderString` on encrypted graphs and `.enc` uploads); excluded sections and zero-React-root fast images from the 80-card Roam-root LRU cap (`FAST_IMG_CAP = 300`); added instant plain-text card previews for note and highlight cards before live mount; and removed the double settle wait after wheel zoom.

## 3.65.0 — 2026-12-13

Real-picture calibration for automatic picture kinds, a card-children overlap fix for Source-linked cards, viewport-clamped kind menus, non-overlapping card placement from readers, and reliable multi-edit derived arrow refreshes.

- **Real-picture calibration for automatic picture kinds (IMG-1).** Re-tuned `classifyImageKind` against 96 hand-labelled real library pictures and a 24-picture unseen validation set (`KIND_REV = 2`). Guards tiny thumbnails and narrow slivers out of Photos/Screenshots/Charts/Diagrams/Pages/Handwriting, separates bordered tables from Screenshots, keeps geometric diagrams out of Pages, routes centered square podcast covers to Covers, and requires light-graphic pixel sanity (plus line/panel structure for tables) before CLIP carries flat graphic kinds. Cached IndexedDB picture records automatically re-score in memory on load without re-downloading images while preserving manual **Change kind…** overrides.
- **No overlapping bullet rows on Source-linked cards.** Fixed flex shrinking inside `.pxd-item__body--source` so wrapped multi-line bullets above tall children (such as Roam `{{[[table]]}}` blocks) keep their natural height instead of collapsing onto the rows below, and made overflowing fixed-height cards with expanded children or a Source chip scroll vertically via mouse wheel so every row, table, and the Source chip stay reachable.
- **Picture kind menu stays inside the viewport.** Clamped `.pxd-panel__kind-menu` against both the panel bounds and `window.innerHeight`/`window.innerWidth` (flipping above the button when space below is short and scrolling if needed) so every option including **Cover** stays clickable in shorter windows.
- **Non-overlapping card placement from readers.** Adding a timestamp, highlight, or excerpt card to the board from the Video, EPUB, Web, or PDF reader now lands in the nearest clear spot beside the source card instead of stacking on top of neighboring cards.
- **Repeated external edits keep derived arrows in sync.** Fixed `watchBoard`'s page-watch bridge (`notifyPages`) so it clears the derived link-row cache and forwards the actual changed page tree (`before` / `after`) on every external attribute rename or edit, not just the first.

## 3.64.0 — 2026-12-13

Video and YouTube cards with Roam-native timestamps, a Depot-safe EPUB reader with highlights, highlightable web page cards, on-device picture OCR in Card Library search and Roam Depot, and automatic picture kind sorting in the Add panel.

- **Video & YouTube cards with clickable native Roam timestamps (HEP-12).** `{{[[video]]}}`, `{{[[youtube]]}}`, `{{[[audio]]}}`, user-uploaded Roam `.mp4`/`.webm`/`.mov` videos (including encrypted `.enc` uploads), and bare media links render lightweight poster cards with play badges and timestamp counts (zero heavy embeds on open). Opening a video docks a Video & Transcript side pane that seeks YouTube/Vimeo via `postMessage` and uploaded `<video>`/`<audio>` directly, inserts Roam-native `{{[[video-timestamp]]: ((uid)) HH:MM:SS}}` child blocks, fetches YouTube captions or accepts pasted VTT/SRT transcripts on demand (never on open, never uploading media externally), and lets you drag or add any timestamp line onto the board as a card whose badge jumps straight back to that moment.
- **EPUB books you can read and highlight — Depot-safe (HEP-13).** `{{[[epub]]: ...}}`, `[Title](...epub)`, and `.epub`/`.epub.enc` cards open a pure-JS, zero-`eval` EPUB 2/3 side-pane reader (using native `DecompressionStream("deflate-raw")`) in both Pages and Roam Depot builds. Includes ToC, chapter navigation, font sizing, text-selection highlights written as child blocks in one undo step, drag/add highlight cards onto the board, and clicking a highlight card jumps directly to its chapter and flashes the exact passage.
- **Web page cards you can highlight (HEP-14).** Web link cards show domain pills, stored cover thumbnails, highlight counts, and **Read** / **Fetch readable text** actions. Fetching runs strictly on demand (never on open), saves clean readable text into collapsed child blocks searchable in Roam, falls back cleanly to title + link with **Paste article text** for CORS-blocked sites, and lets you select passages to create highlight child blocks and board cards.
- **Find words inside pictures in Card Library search & Roam Depot (HEP-15).** **Read text in images** now works in both Roam Depot and Pages builds via the paired local parse helper (`POST /v1/ocr-image` in both the default Mac Rust helper and Python helper using on-device Apple Vision) or in-browser reading models. Card Library **All** and **Pictures** searches match OCR text with matched text snippets and refresh live as background reading finishes; encrypted `.enc` picture text stays memory-only and never writes to IndexedDB.
- **Sort pictures into kinds automatically (IMG-1).** On-device picture classification (`photo`, `screenshot`, `chart`, `diagram`, `table`, `page`, `handwriting`, `cover`) combines 64×64 pixel/shape/palette/text cues with optional CLIP prototypes under high-precision abstention gating, adds kind filter sub-chips and `kind:<name>` search under Pictures in the Add panel, and persists manual **Change kind…** overrides across reloads.
- **Derived arrow label repaint fix.** Editing an attribute name between two existing page cards (e.g. `Owner::` → `Causes::`) now updates the session link fingerprint immediately so arrows and the relation legend repaint without reopening the board.

## 3.63.0 — 2026-12-13

Speed Wave 5: eliminates forced layouts and main-thread stalls on large boards (measured on a 1,579-card, 2,121-edge stress board).

- **Bulk creation & editing stalls cut in half.** Creating 50 cards via the API drops total main-thread stalls by 55% (`2.72 s → 1.22 s`) and Plexus CPU by 62% (`437 ms → 166 ms`). Incremental `DocumentFragment` shell insertion avoids re-placing untouched cards, `diffQuick` compares values without `JSON.stringify`, untouched connections keep their objects across edits/undo/redo, and `split-watch` preserves unchanged subtrees while still publishing 4th-level why-note changes and external edits.
- **Zero forced layout on legend, context bar, rail & fullscreen.** `paintLegend` is memoized and never reads toolbar layout; `--pxd-legend-top` follows the board's `ResizeObserver`. `positionCtx` batches every obstacle read before style writes, the tool rail skips redundant fits, and `.rm-topbar` offset is cached with observer cleanup on unload. Fullscreen exit stalls drop to `0 ms`.
- **Faster overview panning, zooming & search indexing.** Underlay title wrapping caches word widths and em-width buckets, skips tiny cards, and caches palette reads across non-theme class toggles. `refreshRegionLayers` tracks mounted region layers directly without DOM scans. The search index keeps nested-board parses across non-nested edits and stays within 6 ms slices.
- **Quieter cold opens & lighter Roam reads.** Atlas prewarm waits 3.5 s of board quiet time and slices at 6 ms. Derived link rows cache per target (validated by reverse-ref `:edit/time` and external write/page invalidation), card stats stay warm across fast reopens, and board snapshot `readStyle` reads only listed inline properties.

## 3.62.0 — 2026-12-13

Draw freehand on the board, browse boards and sections in a cover-grid Gallery view, study any board as spaced-repetition flashcards, and add pen or typed text annotations directly on PDF pages.

- **Pen on the board (handwriting & sketches).** New **Pen** tool (`D`) on the tool dock with pressure-sensitive freehand strokes, colour/width options, and an **Eraser** (`E` while Pen is active or stylus eraser end). Strokes drawn within a second group into one ink item in one undo step, movable, resizable, recolourable and connectable with arrows, with **Open in Excalidraw** to promote an ink item into a Roam Plexus drawing when installed. Respects locked boards and locked items.
- **Gallery view.** New **Gallery** view toggle next to Kanban and Table, plus **Open in Gallery view** on followed sections and query cards. Shows cards as a cover grid (first image, PDF cover, Excalidraw/shape cover or text excerpt) sorted by title, created or edited date, with lazy visible-only cover loading, Quick Look on click and zero graph writes.
- **Study a board as flashcards.** **Study this board** in the board More menu and command sheet walks the board's cards in Trail order (or reading order), showing the first line as question and children as answer with SM-2 ratings (`Again`, `Hard`, `Good`, `Easy`). Detects `#memo` cards and rates them in session without altering Roam Memo's card text, writing clean `Next review::`, `Interval::` and `Ease::` attributes on plain cards in one undo step per rating.
- **Pen & text notes on PDF pages.** Toggleable **Pen** and **Note** buttons in the PDF side pane header (beside `⚙` and `✕`) let you sketch freehand marks or drop typed notes directly onto PDF pages, saved as Roam-compatible PDF highlight blocks (`Notes by` → date) with an ink or note child so they list in the highlight drawer and drag onto the board as cards. Also keeps the board's relation legend and selection bar cleanly behind and to the left of an open PDF reader so they never cover the reader toolbar.

## 3.61.0 — 2026-12-12

Lock boards and cards, browse a board as a folding outline, focus chosen blocks on a page card, sort loose fragments into ghost piles, use Roam Compass's relation vocabulary on arrows, filter the map by board tags or recent 30d/90d graph activity, plus 7 new AI tools, mind-map editing upgrades, and Round 10 polish.

- **Lock boards, cards and sections.** Lock/Unlock in the board's More menu and on card/section menus (`plexus.locked`). Locked boards and items still pan, zoom and edit card text, while drag, resize, Delete, Cmd+X and Tidy up are blocked with a toast until unlocked.
- **Contents tab.** A folding Contents outline in the side panel lists sections, nested boards, cards, trails and views in reading order, highlights what is in view, filters as you type, flies to clicked rows, and moves cards across sections by drag.
- **Focus chosen blocks of a page card.** Card menu **Show only these blocks…** picks specific child blocks (`plexus.focus` in card props) without touching the source page, shows a `"N of M blocks"` chip with **Show all**, and edits shown rows in place.
- **Sort into piles & loose fragments.** Group selected cards, the Following tray, linked references, or loose blocks from the last 7 daily pages by shared `[[page links]]` (with an optional semantic-search pass on leftovers) into editable ghost sections that commit in one undo step. Exposed via `window.PlexusDiagram.sortIntoPiles` and `sendFragmentsToBoard`.
- **Compass relation vocabulary on arrows.** When Roam Compass is loaded, its relation names appear as quick picks in the arrow label popover and inline editor while keeping free text.
- **Board tags & Active (30d/90d) view in the map.** Board block tags and attributes show on Atlas map tiles with a **Tags** filter chip and inline **Edit tags…** menu item. An on-demand **Active** chip shows the most active pages from the last 30 or 90 days sized by fragment count, with one-click jump to Compass or boards.
- **More AI tools & mind-map editing.** Seven new AI tools (`add_text_or_shape`, `add_mindmap`, `recolor_items`, `move_items`, `read_pdf_highlights`, `delete_items`, `restore_items`, 13 total). Mind maps gain `Alt+Delete` / `Alt+Backspace` (delete node and lift children) and **Turn into cards**, both in one undo step.
- **Round 10 polish.** Open Kanban and Table repaint when **Commas between refs** toggles, `None` stays the last Kanban column, Kanban drags no longer select page text, `roam/meta::` and empty `Name::` blocks plus proxy attributes are watched under a bounded total watch cap, new page attributes refresh derived arrows promptly, export pulls are bounded, multi-view PDF text indices stay in sync, card toolbars avoid the left rail and neighbouring cards, legend chips stay below wrapped toolbars, More menus clamp inside the board, unframed shape cards have a transparent background, Calendar headings reflect visible counts under **Not on this board**, and map Esc after Shift-opening into the sidebar returns focus to the active board.

## 3.60.0 — 2026-12-12

The map finds your Excalidraw drawings, and the leftovers from 3.58.0 and 3.59.0 are done. Kanban and the table undo and refuse the way the board does, lanes make room for themselves, the library and the map are quicker to use from the keyboard, and Advanced settings let you change three of 3.59.0's choices.

- **Excalidraw in the map.** With Roam Plexus installed, the map of all diagrams has an **Excalidraw** chip next to Recent, Daily notes and Pages. It shows your drawings in their own region, and the count line says how many (`27 diagrams · 5 drawings`). Search finds a drawing by its name, its page or the words inside it. Open a drawing from its tile, or open it in the sidebar.
- **Kanban and the table.** Cmd+Z and Cmd+Shift+Z undo and redo a move. A card that holds several values of the column's attribute shows the first one with a `+N` mark, and a drop that would lose a value is refused with a note that says why. The views stay current when a card's attributes change somewhere else in Roam. The legend is hidden in both views.
- **Lanes make room.** A bound lane that grows pushes the cards and sections beside it out of the way, in one undo step. A new card from Cmd+Enter does not land inside a lane it does not belong to. Lanes now follow changes as they happen instead of checking every second and a half.
- **Library.** Search with several words finds items that have all of them. A dropped stack never lands under the board's header. The calendar shows the day's PDFs. Empty headings are hidden. A board row comes back after Undo. A cover that failed to load is tried again after 30 seconds and after 2 minutes. Drawings from Roam Plexus join the list when it loads after Plexus. Quick look shows a small map of a board. Focus goes back to the right place after Hide and Close.
- **Map and keyboard.** Opening the map moves focus into it, Tab stays inside, and Esc or Close returns focus to where it was. The map's counts refresh in the background without slowing the board.
- **Toolbar and export.** The card toolbar no longer covers its own card. Copy as text prints a referenced or embedded block with its children, and the AI tool `read_board` says what a card points at.
- **Advanced settings.** Three new settings under Advanced. **Commas between refs** (off): when on, `Tags:: [[a]], [[b]]` is two values. **Attributes reached through another block** (off): when on, chips, lanes, Kanban and the table show them too, not only Info and arrows. **Shape cards** (Framed): Unframed shows only the drawing, and the frame comes back while the card is selected.

## 3.59.0 — 2026-12-11

Attributes read the way Roam's new attribute model reads them, and Roam Plexus drawings and shapes join the library. Lanes, Kanban, the table, bound sections, property chips, the Info tab, the timeline and the attribute arrows now agree with Roam on what an attribute's values are, and a drop never changes which blocks are values. The library's filter chips say what they do when you rest on them.

- **Values under an attribute count.** A bare `Status::` with child blocks holds its values in the children, the way Roam's new attribute model reads it. Lanes, Kanban columns, table cells, bound sections, property chips, the Info tab and the timeline's `Date::` and `Due::` now read those values; before, such a card looked empty. A child that is only links gives each link as a value; a child with other text is one value. Text after `::` on the same line takes the value spot, so its child blocks are notes, not values.
- **Drops keep the shape of your attributes.** Dropping a card into a lane, a Kanban column or a table cell rewrites the block that holds the value: the text after `::`, or the child that holds it. Plexus never adds text after a `Name::` whose children are its values, and never clears that text over child blocks. Choosing none for a value held in a child deletes that child, and Undo brings it back. A card with several values moves only when the drop cannot lose one.
- **Whose attributes a card shows.** A page card shows the page's own attributes and the ones under its card on the board. A card that points at a block shows that block's attributes, and new ones from the table or Kanban go on that block. Before, the table, the Info tab and lanes each read a different place.
- **Write to graph adds to the line that is there.** When the source already has `Owner:: [[A]]`, writing an Owner arrow to B makes it `Owner:: [[A]] [[B]]` instead of a second `Owner::` block. A link that is already a value writes nothing, and `roam/meta` and other pass-through attributes are refused.
- **Attribute arrows match Roam.** A link inside text after `::` (`Status:: see [[B]]`), or inside a child with other text, is a mention, not an attribute. An attribute nested under another attribute describes that link, not the page (`Owner:: [[Jane]]` with `Role:: [[Lead]]` under it gives no Role arrow from the page). Attributes tucked under `roam/meta::` belong to the block above it. A block that is only `[[Project]]`, with `Owner:: [[Jane]]` under it on a daily page, gives a Project to Jane Owner arrow. `Tags:: [[a]], [[b]]` with a comma is one text value; without the comma it is two links.
- **Roam Plexus in the library.** With Roam Plexus installed, the library has two more chips. **Drawings** lists your Excalidraw drawings with their thumbnail; add one and it becomes the drawing card that opens the drawing. **Shapes** lists the shapes in your `Plexus/Libraries` pages, drawn from their saved shape; add one and it becomes a picture card that points at the shape, so the library page stays the one copy. Space gives a quick look of either. Nothing is written to the drawing or the library page. Without Roam Plexus the chips do not show.
- **Chip tooltips.** Rest the pointer on a library chip, or reach it with Tab, and a tooltip names it and says what it shows; Not on this board says whether results are hidden.

## 3.58.0 — 2026-12-10

The library and the map, tightened. PDF results show their cover, a Not on this board chip hides what the board already has, and Space gives a quick look of a result without placing it. Library search keeps up with typing, the map's counts stay current while it is open, and Copy board as text prints block references as text. The rest is focus, Escape and overlap fixes from 3.57.0.

- **PDF covers in the library.** In Cards view a PDF result shows page 1 of the PDF. A cover the board already made paints at once. A new one is made only for a result you can see, one at a time, after the panel has been still for a moment, and at most 12 each time the library opens. Only a PDF kept in Roam's own file storage gets a cover; a PDF on another site keeps its icon and name, and nothing is fetched from that site. Covers stop while you pan, zoom or read a PDF, and with Settings, Prepare PDF covers in the background, off the library makes none.
- **Not on this board.** A chip after the type chips hides every result that is already on the board, in the library and in a calendar day's lists. The foot says how many are hidden (`8 results · 4 on this board hidden`), a heading whose results are all hidden goes away, and a result you add leaves the list at once. Hidden results are not picked, added or stepped to. The choice is kept on this device.
- **Space for a quick look.** Choose a result with the arrow keys and press Space: the page, block, board or PDF opens in Quick Look, and nothing is placed or written. Space or Esc closes it and the arrows step to the next result while it is open. It works on a calendar day's results too, which Tab now reaches (one stop per list, Enter adds the result). A space typed as part of the search stays text. Quick Look of a page that holds a board shows the board's name where Roam used to print "Failed to render".
- **Library search keeps up with typing.** Keys show at once and the results already listed narrow as you type. The search itself waits for a pause that follows your typing rhythm, so a steady typist no longer waits on a search after every key: a ten-letter word typed at four keys a second took about 7 s to settle before and takes about 3 s now. While PDFs are being indexed, the results refresh at most every 5 seconds and once at the end, never while you type, and not at all when the search is empty.
- **Escape and focus in the library.** On a chip or a button, Escape closes what is open first (a list in Filters, Filters, Sort, More), then goes back to the search field; in the search field it closes the panel. On the calendar it clears the run, then closes the panel. The Calendar dialog gives focus back to **More options…**, switching back to Cards puts the caret in the search field, and closing the panel hands focus to the board. Focus no longer drops to the page, and Escape in the library no longer clears the board's selection. Closing Roam's command palette with Escape gives focus back to the library field, chip, calendar day or board you came from.
- **The Boards chip follows the map.** A board deleted from the map leaves the library's results at once and comes back on Undo (the map's or Roam's Cmd+Z). A board result's count and small map follow the board.
- **Drops land in free space.** A result or a stack dragged from the library onto the bare board lands in the nearest free space, clear of sections and cards, and the landing outline shows that place while you drag. A drop on a section still goes into the section.
- **The map counts as you work.** While the map is open, a tile's and a chip's card count follows changes made elsewhere, within a few seconds and only when Roam is idle; before, they changed the next time the map opened. Every board in an unfolded tile shows its count.
- **Map keys.** After a board is deleted from an unfolded tile, the next board in it has the keyboard. A tile or chip menu takes the keyboard when it opens (right-click, the menu key or Shift+F10): arrows, Home and End move in it, Esc closes it, and Tab closes it and moves on. The unfolded tile stays over its tile when the map changes size.
- **Undo stays clickable.** A toast on the map or a board moves up when another extension's bar covers the bottom of the window, for example Roam Plexus's PDF region bar over the delete toast's Undo.
- **A selected card's toolbar no longer blocks its neighbour.** The invisible strip that lets the pointer reach the toolbar now covers only the part of the toolbar over its own card, so the first line of the card beside it can be clicked.
- **Copy board as text prints block references as text.** A card that is a block reference, and a `((reference))` inside a card, a child row or an arrow label, print the referenced block's text, two levels deep. An alias keeps its label, and a block that cannot be read prints `(block reference)` instead of its uid.

## 3.57.0 — 2026-12-09

A card library and a calendar. The board header has a Library button that finds pages, blocks, days, PDFs, pictures and boards and shows them as cards you drag onto the board, and the Calendar tab shows your daily pages as a month. A board can be deleted from its tile in the map, with a warning that counts what goes. Commands are named Plexus Diagram, so they no longer clash with Roam Plexus. Links to a board open it in place, and exports carry the board's tone and grid.

- **Library.** The board header has a Library button right after the board name, with a dot until you first press it, and a plain + beside it that opens the Add menu. With an empty search the library shows Recent and For this board: pages and blocks the cards here link to that are not on the board yet. Search the library… finds pages, blocks, days, PDFs, pictures and boards. The chips (All, Pages, Blocks, Days, PDFs, Pictures, Boards) narrow it to one or more types, Cards or List switches the view, and Filters holds sort, tag, days and the other filters, with a count of the ones that are on. Each result is a card: its title, a few of its lines, where it lives and when it changed. A result already on the board says On board, and a click on it takes you to its card. A board result counts its cards the way the map does, and a result's lines show an edit within about 10 seconds.
- **Drag from the library.** While you drag a result, the board shows an outline where it will land and a line under it says what the drop will do: New card, Into a section, Already on this board: adds a second card, or Not here. Cmd-click (Ctrl-click) picks several results and Shift-click extends the pick; drag one of them and they land as a grid, leaving out cards already on the board. Dropped on a section, the whole grid goes into it and the section grows to fit. At most 45 new cards go in at a time, and the count on the drag, the line under it and the Add all question say so. Picks stay picked when the list repaints. Add all at the foot adds every result the same way (Add 3 with three picked), asks first when there are more than 40, and says how many were already here. One Undo removes them.
- **Library keys.** Up and Down move between results, and Left and Right at the ends of the search text. Enter adds the result and goes to the board; Cmd+Enter adds it and stays in the library. Esc closes the library. Roam does not see these keys, except Cmd+P (Ctrl+P), which still opens Roam's command palette.
- **One block out of a page.** A page or day result lists its blocks. Drag a line to add only that block, or press Right to step into the lines, move with Up and Down, and press Enter. Show more blocks shows the next ten; Show fewer folds them again.
- **Calendar.** The Journal tab is now Calendar, and Cards and Calendar at the top of the panel switch between the library and the calendar. Each month starts on Monday; click the weekday row to start on Sunday. Up to three dots show how much a day's page holds, a small number counts the pages made that day, and a ring marks a day whose page is on the board. Rest on a day for a preview. Click it for its sections: Daily page, On this day, Created that day and Last edited that day. They are library cards, the same as the Library tab's, with one Cards or List choice for both, and each is one click or one drag from the board. A day with very many blocks shows the first 200 and ends with N more on the page, which opens the daily page. Shift-click or sweep across days for a run, or pick This week, Last 7 days, This month or Last month; Place on board adds the run as a Calendar or a Grid, Only days with notes leaves out empty days, and More options… opens the Calendar dialog. Both remember the same choices. Drag a day or a run onto the board. The month title opens a year view. Scrolling a day's cards folds the month to its week; the title or the chevron unfolds it. Keys: arrows, Shift+arrows, PageUp and PageDown, Home or T for today, Enter and Esc.
- **Delete a board from the map.** Delete board… is the last item in a board tile's menu and in a chip's menu. The dialog counts what goes: cards, sections, arrows, the boards inside and their cards, and the blocks in all. It says which cards only point at a page or block that stays, and how many blocks elsewhere link to the board or to something in it (Show lists them). Roam puts the text in place of each of those links, shortcuts and embeds included, and Undo puts the links back, except ones you edited since the delete. Boards under a card's child rows count as boards inside. Cancel has the focus, and Enter never deletes. If the board changes while the dialog is open, the dialog shows the new numbers and says so, and nothing is deleted until you confirm again. A board of 25 blocks or more, or with a board inside, is deleted only after you hold the button for a second. For 12 seconds, Undo in the toast rebuilds the board with the same blocks and puts the links to them back. Undo brings back the blocks' ids, text, order and layout, but not their created and edited times or their authors: Roam stamps new ones. An Undo that stops part way says how far it got (Restored 75 of 301 blocks) and offers Retry. Several deletes each keep their own Undo, another message shows as a second line under it, and if the map closes the Undo moves to a toast on the page. A board over 2,000 blocks, or with Roam's own diagram shapes, can only come back with Roam's Cmd+Z, and the dialog says so. A board that Roam's Cmd+Z brings back shows in the open map again.
- **Move up a level.** The menu of a nested board's tile or chip has Move up a level, with where it goes beside it. The board lands next to the board it came from, and one Undo puts it back. Two or more levels deep there is also Move out to page.
- **`+ N more` unfolds the tile.** The tile opens in place and shows every board inside it, grouped under the board each one sits in, with a filter when there are more than 12 and up to 300 chips. A chip opens its board, F2 renames it, and a right-click gives the tile menu. Esc, Show less, a click outside, a pan or a zoom fold it back; a rename or a background refresh keeps it open with its filter. With a chip's menu open, Esc closes the menu first.
- **Commands are named Plexus Diagram.** Every command in Roam's command palette, slash menu and block menu starts with Plexus Diagram:, so none has the same name as a Roam Plexus command. Before, the palette could list Plexus: Commands… twice, and one of the two did nothing. Show on board and Add to board… in the block menu carry the name too. Roam stores hotkeys by command name: a hotkey you set on an old Plexus: command has to be set again in Roam's hotkey settings.
- **Command sheet.** Plexus Diagram: Commands… opens a sheet titled Plexus Diagram with a search field, the commands in groups (Board, View, Export, Convert and repair, PDF, Settings and help), and the last three you ran under Recent. Type to filter; arrows and Enter run a command, Tab stays inside the sheet, and Esc closes it and gives focus back where it was. The board's More menu starts with Commands…. The sheet has a new command, Open the library.
- **Board links open in place.** A plain click on a link to a Plexus board (a block alias, a Roam link to the board, or an alias in a card) opens the board full screen over the page you are on, without changing Roam's page, from the first click of a session. Back returns to the page at the same scroll. A full URL opens in place only when it is on the Roam site you are using and names this graph. A link to the board already open makes its name pulse. Shift-click and Cmd-click keep Roam's handling. New setting, Board links open in place (on), turns it off.
- **Exports look like the board.** Export as SVG, Export as PNG, Save PNG and Copy selection as PNG carry the board's tone and its dots, lines or grid as they show at 100 % zoom, over the whole picture. New setting, Export background: board background (the default) or transparent, which draws no canvas at all, only the cards, sections and arrows. The static picture stays plain and light. Exports also draw arrows under cards, leave a section unfilled where the board does (an uncoloured section, and every section in dark mode), and show the text of a card that is only a block reference instead of `((uid))`. A mind map node that is a block reference is sized for that block's text, on the board and in exports.
- **Also:** "On board" marks in the library and the calendar no longer slow down boards of about 1,500 cards; the library and the calendar read every top-level block of a page, past Roam's limit of 1,000 children in one read. Reopening the library or the calendar paints in about 20 ms (about 240 ms before). Cards are counted by one rule everywhere: section members count, and sections, boards inside and arrows do not. A map tile's count follows blocks added, moved or deleted under its board from the page outline. Copy as outline lists each level's cards before its sections, so a card below a section no longer reads as part of that section.

## 3.56.0 — 2026-12-09

Getting around, adding things, and speed. Back comes first in the board header, a board opens in place without leaving the page you were on, new boards stay where you make them, and you can arrange a page's boards by hand. The canvas menu is now a grouped Add menu with a shape gallery, mind maps, whiteboard shortcuts, uploads, a calendar of daily pages and chat. Large boards open faster.

- **Back comes first.** The board header starts with a Back button that returns to where you came from. The page crumb goes up to that page in the map; Cmd-click opens the page in Roam, Shift-click opens it in the sidebar.
- **Boards open in place.** Opening a board from the map, the finder, the board switcher, a crumb or a card no longer changes the Roam page: the board grows from what you pressed, Back returns to where you were, and Forward opens it again. A board on the page you are reading goes full screen where it is. Reloading Roam reopens the board you had open. Board menu, Copy board link, copies a link that opens the board.
- **Large boards open faster.** On a board of about 1,500 cards, opening from the map, the finder, a crumb or another board takes about 0.2 s; 3.55.0 took 0.7 to 2.5 s in the same test. The first open from the map after Roam reloads shows the board in about 0.3 s (1.0 s before) and is ready in about 1 s (1.9 s before). The biggest single cost was not in the board: Plexus wrote its page state as classes on Roam's `<body>`, and with some extensions installed every such change made the browser restyle the whole page. That state is now kept as data attributes, for card edits too. Resting on a map tile or a finder row gets that board ready, so the click has less to do. After a board is live, Plexus keeps its background work for moments when Roam is idle. A board opened by Roam's own route (a link to its block, a reload on its page) takes about as long as before, because Roam draws the page first; it no longer adds "on board" labels to the outline hidden behind it until it leaves full screen.
- **`+ N more`** on a board tile opens a list of every board inside it, with a filter when there are many. The click no longer goes through to the board.
- **New boards stay put.** New diagram and New sub-page stay in the map, with the new tile selected and its name ready to type. A new sub-whiteboard on a board stays on the board the same way, and Cmd+Z in its untouched name removes it. Rename a tile with F2 or its menu.
- **Arrange a page's boards by hand.** Drag tiles, stacks and sub-pages in the map; they snap to their neighbours and never overlap. Tidy up puts the automatic layout back.
- **Page levels in the map** open near the top with tiles at full size. Far out, tiles keep their names. Empty boards and boards whose block is gone say so.
- **Add menu.** The canvas menu is grouped, with icons and submenus: Card, Chat, Upload, Journal, Calendar, Page, Text, Sticky, Shape, Section, Table, Drawing, Sub-whiteboard, Whiteboard shortcut, From template, Paste. Type to filter every row, nested ones too.
- **Shapes.** 35 shapes in a gallery (15 shown, the rest behind Show more), border width and dash, and text alignment. The Shape tool shows where the shape will land. Shapes other than the rounded rectangle need 3.56 on every device that opens the board.
- **Mind maps.** Show any outline card as a mind map, or back. Add nodes with Tab and Enter, fold with Roam's own collapse, drag a node to give it a new parent or a new place among its siblings, rotate the map, copy a branch as an outline. The Mind map tool (key O) drops a new map.
- **Whiteboard shortcuts.** Add, Whiteboard shortcut puts another board on this one as a card with its name, its page, its picture and what it holds; Open goes in through it. It is a Roam embed of the board block. A shortcut whose board was deleted says so. Drag a board from the panel or the finder to make one.
- **Upload several files at once.** They land in a row, and one Undo removes them all.
- **Journal and calendar.** Add a range of daily pages as a grid or a month calendar, with presets for this week, the last 7 days, this month and last month. Only days with notes leaves out empty days; Keep up to date follows the range as days pass. Pick a day adds one.
- **Chat.** Add, Chat asks AI about the selected cards or the whole board in the Ask AI window; Add as card puts the answer next to them. It needs the Live AI Assistant extension.
- **Turn into sub-board** on a section's menu moves the section's cards into a new board that takes its place. One Undo puts everything back.
- **Tools.** Mind map has its own button next to Shape. A standard board shows all 12 tools; on a short board the last ones fold into More tools, which shows the one you have armed. Every create tool shows where its object will land at real size, and Escape puts an armed tool down, Connect and Hand too, before it leaves the board.
- **Dot grid.** The grid fades between two levels as you zoom, so it stays readable at any zoom.
- **Copy speed report.** Plexus keeps a short list of slow moments (200 ms or more) with what caused each: Roam, Plexus or another extension. Commands, Copy speed report copies it as text. It holds no titles or block text and sends nothing anywhere.
- **Also:** closing a second full-screen board over one that stays full screen no longer drops the page's full-screen state; the board you came from has a quiet mark on the map, so only the selected tile has a ring; far out at the top level of the map, the Recent heading and the tiles' names stay; the map's hover tip no longer shows through a menu; a shape keeps the size you gave it when its edit ends; Move into new board is one undo step however many cards move; menus, dialogs and the map's moves follow the Motion setting; typing with an input method in a menu or a name field no longer picks or commits by accident; a small section or board drag lands on the outline you drew; undo of a PDF upload keeps a page you have highlighted since.

## 3.55.0 — 2026-12-07

Know where you are. Nested boards look nested, the breadcrumb names the page a board lives on, tools move to a bar on the left, and the side panel gets lighter. Plus fixes for typing next to pictures and tables, page cards, resizing pictures and tables, and a slow first open after Roam starts.

- **Nested boards look nested.** A board inside a board shows as a stack of sheets with its own boards as chips and a count of what is inside, on the board and in the map. In the map, rest on a chip for a preview.
- **Breadcrumbs that say where you are.** The first crumb is the page the board lives on; a board on a daily note shows the date with a calendar icon. A board with no name shows its first card's text with a pencil. Click the name of the board you are in to rename it; Enter saves, Esc cancels, an empty name is refused, and one Undo puts the old name back. Rest on a crumb above for a preview of that board.
- **Switch board.** The chevron after the breadcrumb opens the board finder under the header: search, recent boards and the tree, with the board you are on marked. It stays open until you pick a board, press Esc or click the chevron again.
- **Board finder.** The tree is flatter, with guide lines, and remembers which branches you folded. It opens on the path to the board you are on. Search lists matches with their path. Sort by outline, title or recent. Boards that are linked from another page show there too, with ↗.
- **Tools on the left.** The tool bar is now a vertical bar on the board's left edge. A tool's colours and shapes open beside it, the lock shows a badge, and a short board puts the rest under More. Esc unlocks a locked tool. Settings, Tool dock position, puts it back at the bottom or top; existing installs move to the left once.
- **A lighter side panel.** Search and Info stay on top; the other tabs sit in a Tools list that remembers the last one you used. Style replaces the floating properties panel. Cmd+Option+\ opens and closes the panel. The panel and a PDF reader share the space: both get narrower before either one closes.
- **Typing next to a picture or a table** no longer makes the picture or table disappear.
- **Page cards.** Editing a page card keeps its linked references and lines where they were, the edited line matches the others, the caret lands where you click, and references you opened stay open after you leave the card.
- **Resizing pictures and tables.** A picture keeps its shape and fills the card from any side or corner, with the corner grip following the pointer. A table or a PDF highlight scales with the card and the card fits its height when you let go; a height you drag yourself stays put. The middle of a card's bottom edge resizes again (the connection dot moved just below it).
- **Faster start.** After Roam starts, Plexus reads only each board's card list, in small pieces, and waits until Roam is quiet, so the first board you open no longer stalls for about a second. Checking for a colour highlighter no longer reads every stylesheet again, and the check runs in small pieces. Each board open does a little less work.
- **PDF highlights.** Add highlights shows area highlights as pictures and dates as plain text, and the reader and the PDF card's count update when you add one, including the first highlight on a new PDF. The reader's divider can be dragged along its whole height and resizes the reader as you drag.
- **Linked references** on a page card count the same rows the list shows, and the count and an open list update when a new reference lands or you come back to the board.
- **Board labels on cards.** Cards on boards you have not opened in this window get their "on board" labels too.
- **Also:** the map follows a theme change while it is open; the rail on a short board puts its extra buttons under More instead of cutting them off; the click that closes a menu no longer acts on the board; menus are no longer see-through and their tooltips stay out of the way; grey text in the light theme is darker and easier to read; boards you make show in the finder at once, and boards have the same name in the map, the finder and the breadcrumb; Esc in the tag lens closes the lens and keeps full screen; a table card never shows the table's rows as an outline and fits without a scrollbar; the toolbar under a card no longer covers its bottom connection dot; the rail shows the whole version number; Settings → Integrations lists each extension once; a card's toolbar shows on the first click and stays next to the card; highlights placed as a column or grid move clear of cards already there; the toolbar stays with the card after you scroll or zoom the board; clicking a row in a page card's linked references selects the card; leaving an edit in a card, a page card line or the Info panel now ends Roam's edit, so Cmd+Z undoes the board and Roam never writes an old copy of the line back later; you can select text in a linked reference by dragging across it.

## 3.54.1 — 2026-12-07

- **Undo stays undone.** Undoing a card text edit right after leaving the card no longer brings the text back when you open the next card, and the card shows the undone text at once.

## 3.54.0 — 2026-12-07

Editing and moving around boards, after a study of how Heptabase does both, with each idea reworked for Roam. Cards make room as they grow, fit their text, and keep a height you set; a board finder opens from a hover; a block on several boards lets you pick one.

- **A growing card makes room.** When a card grows at the end of an edit, the cards it would cover glide down or right, never up or left. A column moves as one, so edges that lined up stay lined up, and pinned cards are left alone. One Undo puts the growth and every move back. Pushing no longer depends on Auto-fit sections.
- **Cards fit their text.** A card you have not sized by hand grows or shrinks to its text when you finish an edit, and only if you changed something; closing a card without typing writes nothing. Cards on boards made before this release grow but never shrink. Fit height and Reset size make a card automatic again.
- **Fixed height.** Drag a card's height and it keeps it: the bottom grip shows a pin dot ("Fixed height · double-click to fit"), and text that does not fit fades at the bottom edge and scrolls while you edit. Double-click the bottom grip to fit it again. You can also resize the card you are editing without leaving the edit.
- **Click the selected card to edit.** A click on the text of the one selected card opens it with the caret where you clicked; the pointer turns into a text cursor wherever a click would edit. New setting, Edit with one click (this device, off): the first click on a card's text edits it. Dragging still moves the card.
- **Typing in Japanese, Chinese or Korean** no longer adds lines, ends edits, deletes cards or submits fields while a candidate is still being chosen.
- **Board finder.** Rest on Plexus Diagrams in the left sidebar, or on the top bar button, and a finder opens: search, your recent boards, and every diagram as a tree by page and namespace, with nested boards under their board and the board you are on marked. Arrow keys, Enter and Esc work; Open map opens the full map. It reads nothing from the graph while the map's index is warm, and does not take the cursor from a block you are typing in.
- **Pick a board.** When a block is on several boards, Show on board and the `+N` chip under the block list them, with each board's page, when you last visited it, and a small preview when the map has one. The Info tab marks the board you are on.
- **Zoom and fit.** Zoom keys keep the selected card where it is on screen. On a board too large to fit, Fit all shows its busiest area, with a Fit all action for the whole board.
- **Arrow labels in place.** Double-click an arrow to edit its label right on the arrow, in a pill that stays readable at any zoom. Enter saves, Esc puts it back. Boards that ask why on new connections still open the why note.
- **Drag preview from the Add panel.** Dragging a row shows the card you will get, at its real size, where it will land, and the section it will join lights up.
- **Rename the board you are in.** Double-click its crumb, or click the pencil, to rename it in place. One Undo restores the name.
- **Popups keep their keys.** While a Plexus popup has the focus, keys never act on the board or the map behind it.

## 3.53.0 — 2026-12-07

Pages open inside the map. A click on a page in Plexus Diagrams no longer leaves for Roam's page view: the map shows that page's diagrams and the pages under it, so pages and diagrams nest the way Roam's namespaces do (`Projects/Alpha` sits inside `Projects`). A diagram always opens full screen.

- **Open a page inside the map.** A click on a page card, a sub-page chip or a page header enters that page. The map shows its diagrams, then its sub-pages as cards with up to four previews and their counts, then the sub-pages with no diagram yet as small chips (24, then `+ N more`). The title becomes a breadcrumb (`All diagrams › Projects › Alpha`); a crumb goes back to that page. Shift- or Cmd/Ctrl-click opens the page in the right sidebar, Alt-click opens it in Roam's page view, and the toolbar's Open page does the same for the page you are in. A namespace with no page of its own shows dashed and offers Create & open page. Nothing is stored: the hierarchy is Roam's page titles.
- **The top level stays small.** A page with up to six diagrams (boards nested in its boards count) and nothing under it keeps showing its tiles; bigger pages and namespaces fold into one card, and a namespace with one page in it shows that page.
- **Back, Forward and Esc.** Each page you enter is a step in the browser's history: Back and Forward walk the pages visited, and Back from a board you opened returns to the page it was on with its tile focused. Esc goes up one page, and closes the map at the top. The close button, the sidebar entry and the top bar button leave the map in one step from any depth.
- **New sub-page.** In a page, New sub-page asks for a name under it (`Projects/Alpha/`) and makes that page, or opens it when it exists. New diagram adds the board at the end of the page you are in (at the top level, today's daily page as before), making the page first for a namespace.
- **Go to the page you were reading.** At the top level a `Go to <page>` chip enters the page Roam shows under the map.
- **Drop a tile on a page.** Drag a tile onto a page card, a chip or a crumb to move the diagram to that page, making the page when it does not exist. One Undo moves it back and leaves the page.
- **Search** keeps its text from page to page. In a page it counts the matches there and in the whole graph, and offers the rest of the graph when nothing in the page matches.
- **A diagram always opens full screen.** Trails, Show on board, saved view chips, images and PDF pins that point at a board, the Boards panel, a board card's Open own page, Plexus: New whiteboard here, `PlexusDiagram.open`, and opening a nested board from a board shown inline on a page now open that board on its own route, full screen, with Fullscreen on zoom off too. Unchanged: boards you read inline on a page, a daily note or linked references; the right sidebar and Shift-click; Roam's own bullet zoom (it follows Fullscreen on zoom); the board toolbar's full screen button.
- **Speed.** Entering a page reads nothing before the first frame; page names are read in idle slices after the diagrams, at most once in 10 seconds, and never per keystroke. Closed, the map still holds no listener, timer or observer.
- **Not in this release:** a New page button at the top level (make the page in Roam, then use Go to), renaming a page by dragging its card, a page for daily notes, and remembering an empty top-level page after a reload.

## 3.52.0 — 2026-12-06

Adds a Plexus Diagrams button to Roam's top bar, so the map of every diagram is one click away with the left sidebar collapsed.

- **Plexus Diagrams button in the top bar.** An icon button with the Plexus glyph at the end of the left-hand group of Roam's top bar, after the back and forward arrows and after other extensions' buttons there. It looks like its neighbours in light and dark themes, opens and closes the map like the left sidebar entry (click, Enter or Space; resting on it warms the map up), and shows pressed while the map is open, however the map is closed. It stays in place when the left sidebar opens or closes and when other extensions add buttons, with no observer and no polling. Turning Plexus off removes it and the sidebar entry at once and closes an open map.
- **Setting.** Plexus Diagrams button in the top bar (on). It is separate from Plexus Diagrams in the left sidebar: either, both or neither can be on.

## 3.51.0 — 2026-12-06

Adds the Atlas: one map of every diagram in the graph, opened from a Plexus Diagrams entry in the left sidebar, an All diagrams button on every board, or Plexus: All diagrams. Every diagram is a Plexus board by default again, and Convert all brings diagrams that still have Roam's shapes over in one run.

- **Plexus Diagrams in the left sidebar.** A new entry under All Pages opens the map over the main area; Roam's top bar and both sidebars stay usable. Each diagram is a tile with a drawing of its cards, sections and arrows, under its page, with daily pages grouped by year and month, namespaces grouped, nested boards inside their board's tile, and a Recent row. Search, arrow keys, Enter, and Esc work as on a board. Setting: Plexus Diagrams in the left sidebar (on).
- **Open a board from its tile.** The tile grows into the board, which opens full screen even with Fullscreen on zoom off; Back brings the map back with that tile focused. Cmd/Ctrl- or Shift-click opens it in the right sidebar, Alt-click goes to its block, and a page header opens the page.
- **All diagrams on every board.** The first button in each board's toolbar opens the map centred on that board, in full screen, inline and in the sidebar. A third command palette entry, Plexus: All diagrams, can take a hotkey.
- **Move boards by dragging tiles.** Drop a tile on another board to move it in, on a page to move it there, or on empty space inside its board to move it out, with one Undo for 10 seconds. Breadcrumbs of open boards follow the move.
- **New diagram** in the map adds an Untitled board at the end of today's daily page and opens it.
- **Convert all Roam diagrams to Plexus boards** (Commands sheet) shows the counts, the writes and the time first, then converts one diagram at a time at about 600 writes a minute, waiting for Roam's sync between diagrams. Stop finishes the diagram in hand; a diagram that fails stays as it was. Roam's own diagram data is not touched.
- **Every diagram is a Plexus board** is on by default for new installs. A choice you saved earlier is kept.
- **Speed.** Nothing of the map is built at load: it is prepared in an idle slot after the first board on the page has loaded (kill switch `atlasPrewarm`), its code and styles load with it, and while closed it holds no timer, frame, watch or observer. Opening it reads the graph and writes nothing; it keeps nothing on the device. Camera motion follows `prefers-reduced-motion` and the `atlasMotion` kill switch.

## 3.50.0 — 2026-12-06

Adds precision child-block connections from any outline level with zero idle DOM or listener overhead: zoomed-in card ports inherit the focused block, a single reused right-edge hover connector dot connects straight from any child row, right-clicking a child row offers immediate one-click connecting, and selected arrows gain an inline `From ▾ → To ▾` block endpoint picker.

- **Zoomed-in card ports inherit the focused block.** When a card is zoomed into a child block (`.pxd-item--focused`), dragging any of its four standard side ports (`○`) now starts the arrow from that focused block (`fromBlock`), and dropping an incoming arrow or re-anchoring an edge end onto the zoomed card's body targets that focused block (`toBlock`) — while hovering a visible grandchild row still targets that grandchild and the breadcrumb header remains card-level.
- **Zero-cost right-edge hover connector dot on child rows (`.pxd-row-port`).** Hovering any child bullet row reveals a subtle right-edge connector dot that glows on hover so you can drag an arrow straight out of any nested block without switching tools or zooming in. One single lazily created `<button>` per board moves from row to row via the root's existing `pointermove`/`pointerleave` handlers (0 per-row DOM nodes at rest, 0 new document/window listeners, automatically hidden while editing, gesturing, or at map/overview zoom).
- **Precision `From ▾ → To ▾` endpoint picker on the selected arrow toolbar.** Selecting any arrow now adds a compact endpoint row inside `.pxd-ctx` showing the start and target block labels (accent-tinted when anchored to a child block). Clicking either pill opens a scrollable nested outline popover (`Whole card` + full indented block hierarchy, loaded synchronously or via `host.pullTree`) to re-anchor `fromBlock` or `toBlock` accurately without pixel-hunting, immediately syncing the arrow path, block-row highlight, and Roam block string.
- **Top-of-menu right-click `"Connect from this block"`.** Right-clicking any child row places **Connect from this block** (followed by the row tear-off actions) right below **Edit** at the top of the card context menu; picking it starts a sticky click-to-place wire from that block with an on-canvas hint and clean `Escape` cancellation that preserves card zoom.

## 3.49.0 — 2026-12-06

Adds an indented left rail for card children, Roam-style child zoom-in inside cards, zero-remount `Shift+Enter` child creation, and edit-entry type-ahead buffering.

- **Indented left rail for card children.** Level-1 children inside note and block-ref cards now sit `14 px` in (`7 px` rail indent + `7 px` inner gap) along a continuous `1.5 px` vertical left rail with `5 px` breathing room below the parent text, matching pixel-for-pixel between rest and edit across every zoom level (`0.0 px` shift at 100% and 88% zoom, centered child bullets, seamless sibling rails, page cards untouched, zero `:has()` selectors or extra wrapper DOM nodes).
- **Roam-style child zoom-in inside cards.** Clicking any child bullet zooms the card onto that block without duplicating the parent's full prose above the breadcrumb: a sleek single-line top breadcrumb bar (`←`, clickable ancestor buttons, `›` separators, right-aligned `Esc` pill) sits flush across the card's top edge above a promoted bullet-free `15 px` semibold focal block whose grandchildren hang on the same left rail — preserved identically in edit mode at every zoom (`13.2 px` focal / `12.32 px` children at 88% zoom), with safe fallback to the whole card if the focused child is deleted.
- **Zero-remount `Shift+Enter` (~63 ms) and held type-ahead.** Pressing `Shift+Enter` on a card's root block now focuses the newly created child inside the already-mounted Roam block editor (`focusChildInPlace`) instead of unmounting and remounting the editor (dropping child-ready latency from ~250–400 ms to ~63 ms), while holding keystrokes off the parent textarea during the brief write/mount window and replaying them directly into the child (with automatic fallback to remount if needed).
- **Zero dropped keys when double-clicking existing cards & instant off-zoom child rescaling.** Double-clicking or pressing `Enter` on an existing note or block-ref card now arms type-ahead buffering during Roam's ~100 ms editor mount gap so fast keystrokes never trigger board shortcuts (`f`, `h`, `r`, `t`, `n`) or get lost, and focusing a child `<textarea>` mid-edit off 100% zoom rescales immediately via a scoped editor `focusin` handler.

## 3.48.0 — 2026-12-06

Fixes card text loss on indent/exit and off-board root-`Tab` reparenting, delivers zero-shift click-to-edit and immediate typing on new cards, and eliminates overview/map panning stutters on 1,500+ card boards.

- **Never lose typed text on `Shift+Enter`, fast `Escape`, or edit exit.** `Shift+Enter` (`addCardChild`) now atomically writes unsaved editor text into the card's block (or referenced target block on block-ref cards) in the same undo transaction before creating the child block, guards rapid double-presses and fresh-card exits, and `exitEdit` / `dispose` blur and flush any still-unsaved Roam block textarea via a fresh Datascript read (`blockStrings({ fresh: true })`).
- **Keep cards on the board when pressing `Tab` on the root block.** `Tab` and `Shift+Tab` on a card's or sticky note's root block are now blocked from reparenting the card under a sibling block off the whiteboard, while `Tab` inside nested child bullets, zoomed-in child views, page cards, and CodeMirror code blocks stays with Roam.
- **Zero-shift click-to-edit & immediate new-card typing.** Off-100% zoom editing now matches the card's actual rest font size and line-height ratio (`--pxd-ol-lh` / computed `line-height`) so multi-line cards stay locked to the exact pixel when entering edit (0.0 px shift at 88% zoom), empty cards drop `"Empty card"` immediately on edit entry, context bars hide on frame 0, and type-ahead flushes on the first frame the textarea focuses rather than waiting for Roam's hydrate-quiet window.
- **Smooth 60 FPS overview & map panning on huge boards.** Overview canvas (`18%`) no longer leaks `text`/`image`/`pdf`/`highlight` DOM shells (`65 → 0`) or leaves derived `.pxd-link` SVG groups live in the DOM (`190 → 0`, parked immediately on tier flip and painted as faint hairlines under explicit edges on the overview bitmap), and raising the gesture underlay cap to `4096 px` with `0.75×` padding and wider `1.8×` map-tier detach hysteresis cuts pan redraws and frame spikes (`18%` overview pan at 16.6 ms p50 / 19.0 ms max, `28%` map pan max frame down from 57.5 ms to 35.4 ms with zero bitmap reallocations).

## 3.47.0 — 2026-12-06

Adds drag-to-board extraction for highlighted text from Roam's right sidebar and outline, and stops card editing on inline big boards from fighting Roam Caret.

- **Drag highlighted text from Roam's sidebar or outline onto the board.** Highlight any passage inside a Roam block (rendered view or editing `<textarea>`, single block or across multiple blocks) and drag it onto a Plexus canvas to create a card holding only what you highlighted with a native Roam block alias back to the source (`<text> [*](((uid)))`, or `[1] [2] …` across multiple blocks). Hold `Option`/`Alt` on drop to wrap clean single-block selections as a full Roam block alias (`[<text>](((uid)))`), with automatic fallback if brackets or markup would break Roam's parser. Preserves links inside highlighted sentences, leaves bullet drags unchanged, and shows an undoable toast.
- **Steady Roam Caret while editing on inline big boards.** The big-board hit shield (`div.pxd-hit-shield`) now stays down whenever a card, edge label, section title, or any text input inside the board is focused, and drops immediately when entering edit mode — preventing `elementFromPoint` occlusion that caused Roam Caret (`Roam-cursor-smith`) to flash back to the browser's native caret on pointer movement.
- **Block alias navigation and clean plain-text titles.** Clicking a Roam block alias (`.rm-alias--block[data-link-uid]`) on a resting card now opens the referenced block (`openBlock`, or `Shift`-click for a sidebar block window) instead of treating it as a page, and `plainText` / `cleanText` strip `[label](((uid)))` aliases cleanly without trailing `))`.

## 3.46.0 — 2026-12-05

Adds Noteey-style bullet tear-off dragging and Heptabase-style passage highlighting & card-to-card extraction with full `roam-extension-color-highlighter` syntax compatibility.

- **Tear-off bullet drag.** Grab any bullet handle inside a note, block-ref, or page card and drag it onto the canvas (past 6 px) to spawn a linked card in one undo step — defaulting to **Move** on note cards and **`((ref))`** on page/block cards, with a live `Option`/`Alt` toggle mid-drag, card-shaped preview ghost, dashed tether line, and an automatic faint dashed `"derived from"` arrow back to the source card (anchored to the source row for `((ref))`). Single-clicking a bullet still focuses the row as before.
- **Floating Color Highlighter & Extract pill while editing long blocks.** Selecting text inside an editing card's textarea opens a floating toolbar with 7 `roam-extension-color-highlighter` swatches (`yellow`, `blue`, `green`, `orange`, `red`, `fuchsia`, `teal`), **Highlight** (writes native `^^...^^` for yellow and `#c:<color> ^^...^^` for colors), and **Extract card** (highlights the source passage, spawns a color-tinted atomic card, and draws a faint dashed `"derived from"` arrow in one undo step).
- **Direct `.rm-highlight` drag-out and batch extraction.** Drag any existing highlighted passage directly off a resting card onto the canvas to extract it with its Color Highlighter color, or right-click a card/row to **Extract highlights (N)** into a neat column of color-coded linked cards or **Tear off block**. Also recognizes Color Highlighter v7 `#.bg-` / `#.box-` block tags in `highlighterTags` and `rewriteBgTag`.
- **CI stability.** Sets `NODE_OPTIONS=--max-old-space-size=4096` in GitHub Actions workflows so Node 20 runners no longer hit memory limits on the 1,560-card undo suite.

## 3.45.0 — 2026-12-05

Makes the right-hand toolbar respond instantly on large boards and brings full Roam-outline writing polish to page cards.

- **Instant right-rail hover and clicks on big boards.** Sweeping toward the right-hand toolbar (`.pxd-rail`) or any board chrome now drops the big-board hit shield immediately using cached chrome zones, rail buttons show crisp hover/active feedback with a 250 ms warm tooltip window when gliding between controls, and any chrome button pressed while the shield is up reliably fires its click exactly once.
- **Roam-outline writing inside page cards.** Page cards now inherit the Roam outline geometry (`.pxd-item--ol`) in both rest and edit modes: every bullet stays visible with a 4 px text gap, fold carets hang cleanly to the left without clipping or horizontal scroll, nested blocks indent 20 px with a single aligned thread line, connect ports hide while editing, and 48 px of breathing room sits below the last block.
- **Steady scroll, caret, empty pages, and edit-exit link guard.** Double-clicking an empty page card activates Roam's start-writing prompt on the first try, entering or leaving edit preserves scroll position and avoids resetting Roam's caret placement, tall paragraphs scroll by caret line rather than the full paragraph box, and clicking a `[[link]]` or block pin on another card while editing exits edit cleanly without navigating off the board.

## 3.44.0 — 2026-12-05

Fixes the blank fullscreen regression from 3.43.0 and delivers a third wave of stress-board performance gains across zooming, table cards, cold opens, and editing.

- **Fullscreen backdrop fix.** The fullscreen backdrop now mounts inside Roam's `#app` stacking context instead of `document.body`, so it sits beneath `.pxd-mount--fullscreen` rather than painting over the board in both light and dark modes.
- **Static plain-text table cards on big boards (`fastTableCards`).** Read-only plain-text `{{[[table]]}}` cards render directly with Roam's native `.rm-table` structure without mounting live Roam block editors, and upgrade seamlessly to live editing on click.
- **Faster zooming and edge passes.** Per-pass memoized folded-section anchor lookup (`edgeAnchorLookup`), memoized link placement, frame-paced in-view card mounting, and SVG-layer skipping in `sidebarPdfDirty` cut button-zoom worst stalls by 51% (and 75% vs 3.43.0 on dense table clusters), trackpad stalls by 61%, and eliminate wheel-zoom frame starvation.
- **Faster host queries, theme sync, and thumbnails.** Comment thread reads and derived link lookups now use reverse-reference pulls (80× and 7× faster than Datalog scans on large graphs), PDF dark-mode sync uses a background-only theme probe ignoring Plexus's own classes, and table thumbnails render one per background step.
- **Zero-clone echo settlement and incremental undo/redo.** Exact-echo session flushes share the existing tree without cloning or rebuilding, undo/redo patches incrementally instead of rebuilding the whole board, context-bar ref-count misses load in the background, PDF-only title/cover updates repaint only PDF cards in budgeted slices, and non-virtual shell chunks attach and size only their own shells.

## 3.43.0 — 2026-12-05

Large boards feel smooth to open, pan, zoom, and edit — approaching small-board responsiveness even past 1,500 cards and 2,100 arrows.

- **Smoother panning, trackpad navigation, and zooming.** Nested board previews now draw on a single canvas and detach off-screen, plain page rows render without live Roam roots on big boards, button zoom keeps a GPU compositor layer across click bursts, and root `:has()` and gesture style invalidations are replaced with scoped classes. On the 1,570-item stress board (3-round A/B vs 3.42.0): trackpad stall time fell from 17,115 ms to 259 ms (-98.5%), wheel pan / small drag-pan / empty clicks dropped to 0 ms stalls at 60 FPS (18.5 ms max frame), overview drag-pan stalls fell from 2,533 ms to 199 ms (-92.1%), and zoom-button stalls fell from 5,237 ms to 969 ms (-81.5%).
- **Faster cold open and background reads.** Cold opens batch-prime block strings and PDF page metadata via `pull_many` (cutting `queriesBeforeLive` from 1,029 to 222), hot block-string refreshes and linked-reference reads switched from Datalog scans to direct index pulls (100–217 ms to <1 ms), connection chips and colour-highlighter detection run in sliced background steps, and post-live reload stall time dropped from 2,452 ms to 301 ms (-87.7%) with zero Plexus long tasks.
- **Snappier editing and fullscreen toggles.** Copy-on-write board-tree updates and section-aware structural patching avoid cloning or rebuilding the full 28,000-block tree on card and section edits, local edge rendering stays active alongside link updates, PDF highlight counts warm in slices and skip non-PDF edits, and fullscreen toggles use a non-inherited backdrop instead of restyling the entire page.
- **Kill switches.** New hidden speed flags `boardPreviewCanvas`, `fastPageRows`, `fastPdfCounts`, `fastStructuralPatch`, and `contentSoon` (all on by default) restore 3.42.0 behaviour per feature if needed.

## 3.42.0 — 2026-12-04

Pictures are easier to find and use: a grid in the Add panel, every filter, More like this, a board Gallery and a full-size viewer. Other extensions can now write to a board.

- **Other extensions can write a board.** `listBoards`, `addCards`, `addSection` and `connect` are on `window.PlexusDiagram`. Adding cards or a section is one undo step. Connecting several items is one undo step when the board groups writes, and one step per arrow when it does not.
- **Expand with Compass.** A page or block card can pull its Compass neighbors onto the board, with labelled arrows. The whole action is one undo step when the board groups writes.
- **Image search on encrypted graphs.** Roam uploads on end-to-end encrypted graphs now decrypt through Roam for both indexing and panel thumbnails. Unencrypted graphs are unchanged.
- **Unreadable image count.** The Add panel footer shows how many images could not be indexed, with the reason breakdown on hover. Earlier failed entries retry once on load so decrypted uploads recover on their own.
- **Faster image index load.** The image index now loads in one database read instead of one read per image.
- **More graph images, newest first.** Image search now finds markdown image links and bare image URLs alongside `![](…)` embeds, lists every image in a multi-image block, and merges duplicate URLs under the most recently edited block with a quiet `×N` count. Browsing sorts newest first across up to 20,000 images before cutting to the top matches.
- **Tag and day filters keep images.** Filtering by tag or edited days now narrows graph image rows instead of hiding them, while PDF figures stay out and Not on any board still excludes images.
- **Distinguish blocked pictures from dead links.** When a direct fetch fails, image indexing checks whether the picture still loads in the browser, separating host-blocked pictures (`blocked by the host site`, retried after 7 days) from broken links (`link no longer works`, retried after 30 days).
- **Read pictures other sites block.** New setting **Read pictures other sites block** (off by default) reads host-blocked `http`/`https` pictures through Roam's own proxy so their colours and text can be indexed, and retries previously blocked pictures right away. Roam uploads, local files, and `data:`/`blob:` addresses are never sent.
- **In-memory thumbnails and text for encrypted uploads.** On encrypted graphs, only `.enc` uploads decrypt through Roam while plain uploads load directly. Panel rows decrypt at most three `.enc` thumbnails at a time in row order, cache 160 px WebP/JPEG thumbnails in memory across panel close and reopen, and drop the decrypted files; text read from `.enc` pictures also stays in memory only and is never written to disk.
- **Cleaner image list and names.** Displayed filenames drop a trailing `.enc`, pictures with no alt text or filename take their page title instead of `Image`, and the image list skips `data:`, `blob:`, relative, and unparseable addresses.
- **Search pictures by what they show (Pages install).** New opt-in setting **Search pictures by what they show** (off by default) embeds graph images and parsed PDF figures on this device with MobileCLIP S0 (WebGPU for pictures when available, WebAssembly otherwise), stores their vectors in this browser, appends meaning matches marked `≈` beneath literal image matches without blocking typing, and ranks **More like this** by visual similarity when vectors exist.
- **Panel image adds keep the picture's shape.** Clicking or dragging an indexed image or PDF figure row from the Add panel now carries its stored dimensions so the new card lands at the picture's aspect ratio.
- **Picture grid in the Add panel.** With only Image or Figure ticked, results show as a grid that keeps each picture's shape. The button beside **More** switches between grid and list, and **Show more** adds 40 at a time. A parsed PDF figure shows its stored crop, or its name when no crop is stored. The panel opens straight to the list when a type filter is remembered.
- **Every filter works with pictures.** Tag, days, Under page, Created by, Edited by, Has linked references, Has children, On this board and Not on any board now narrow picture results. `-word` and `-"two words"` leave results out. `text:word` searches only the text read inside pictures and figures (Settings, Read text in images). A file name such as `IMG_2034.jpg` finds that file and no look-alikes.
- **More like this.** A picture in the Add panel, a picture card's menu and the picture viewer each offer **More like this**. With 2 to 8 picture cards selected the menu offers **More like these**. Results follow the panel's filters, and typing `-word` narrows them. With Search pictures by what they show on, a text note card can find matching pictures too.
- **Board Gallery.** **More**, Views, Gallery shows every picture on the board in a grid, including block references, PDF area highlights and encrypted uploads. Click a tile to open it in the viewer. Double-click to go to its card.
- **Picture viewer.** Q on a picture card opens the picture at full size. Scroll or pinch to zoom, drag to pan, double-click for fit or 100%, and use Left and Right to step through the board's pictures. The footer shows the picture's colours and any text read inside it, with **Copy image** and **More like this**.
- **Picture cards keep their shape.** A picture fills its card edge to edge. A small picture is no longer stretched to the card width, a tall one narrows to keep its shape, and a narrow picture card keeps its width when you change its height.
- **Readable names for uploads.** A picture with only a machine-made file name shows its page title in the Add panel, the Gallery and the viewer. Searching the file name still finds it.
- **Find on board reads pictures.** Find matches text read inside picture cards and PDF figure cards.

## 3.41.0 — 2026-11-10

A large board stays more responsive while you zoom, hover, and move a card.

- **Zoom clicks paint sooner.** On the stress board, a rail zoom click paints in 80 ms, down from 144 ms. The worst stall on that burst went from 219 ms to 167 ms, and the time stalled on the burst from 7,212 ms to 4,501 ms. A click on empty space stalls at worst 55 ms, down from 84 ms. A click that changes nothing no longer settles the board, and a query card keeps its rows until the notes change. The 50 ms targets were not met.
- **Hovering does less work.** Hover stall time went from 351 ms to 82 ms, and hover long tasks from 259 to 0. On a zoom, stall time went from 12,014 ms to 8,709 ms, long tasks from 11,365 ms to 7,867 ms, and the worst stall from 637 ms to 269 ms. The 50 ms targets were not met.
- **Moving a card skips a full rebuild.** On a card move, long tasks went from 256 ms to 187 ms and stall time from 383.9 ms to 254.3 ms. Making a section paints in 329.9 ms, down from 351.8 ms. Adding a card does not use this path. The 50 ms targets were not met.
- **A small board stays quick.** A move on a 12-card board was 15 ms after the zoom change (17 ms before) and 9 ms after the move change (11 ms before). After the hover change it was 26 ms (21 ms before).
- **Kill switches.** The hidden speed flags `stepSettle`, `gestureJobs` and `layoutPatch` turn these three changes off and restore 3.40.0 behaviour.

## 3.40.0 — 2026-11-09

No more freeze after an edit on very large boards.

- **No freeze after an edit on very large boards.** After each edit, a very large board stopped responding for about 3 s while it refreshed its stored copy. That work now runs in short steps. On the stress test board the longest step went from 3.3–3.6 s to about 40 ms, and memory growth in the 15 s after an edit fell from about 240 MB to about 70 MB. The same holds when the edit comes from another window or device that has the board open.
- **Kill switch.** The hidden speed flag `slicedKeep` turns the stepped refresh off and stores the board as 3.39.1 did.
- **Stress bench tools.** `tools/live/stress/` holds the scenarios, an A/B runner and a report for measuring a large board in a live Roam window. They are for development and change nothing in the extension.

## 3.39.1 — 2026-11-08

The build for the Roam Depot submission.

- **Undoing Inbox Place all keeps the cards off the board.** A late Roam update no longer put the placed cards back after Undo.
- **Fuller README.** The README, which Roam Depot shows as the extension's page, now covers each feature and its settings.

## 3.39.0 — 2026-11-07

Parse a PDF on any block, quicker big boards, and a Roam Depot build ready to submit.

- **Parse a PDF on any block.** Right-click a block with a PDF (or type /Plexus: Parse PDF) to parse the whole PDF or a page range into child blocks under a "Parsed PDF" block. Running it again replaces the earlier parse, and the toast has an Undo.
- **Smaller start-up.** The code is minified. The GitHub Pages build drops from 4.8 MB to 2.2 MB (`extension.css` from 412 KB to 245 KB): the parser, reader, Ask AI, the Add panel, Table, Kanban, Present and the changelog load the first time you use them. The Roam Depot build is one plain 2.6 MB file (`extension.css` 320 KB) that runs no eval, so Roam can review all of it and admins can install it for a whole graph. Nothing was removed.
- **Roam Depot build is lighter.** The build at the repo root leaves out In-browser reading (beta) and the document converter (Office and ebook files, Convert to cards, Alternative read), so it loads nothing from outside the extension. The GitHub Pages install keeps both.
- **Block menu items show in a Roam Depot install.** Parse PDF, Add to board…, Show on board, Plexus: Enhance and Mark image region now use Roam's own block menu. An installed extension's API has no block menu of its own, so they were missing outside developer test builds.
- **README images show in Roam Depot.** Roam Depot publishes only the README text, so the screenshots and links now use full GitHub addresses.
- **Big boards open sooner after a reload.** A board now waits for its saved picture instead of building itself in one long step when the picture loads late, and two background checks (the colour highlighter's stylesheet scan and the connection chips) wait until the board is live. On the 1,500-card test board, reload to a board you can pan went from about 4.6–4.8 s to 3.9–4.1 s.
- **Every diagram is a Plexus board is off by default.** A diagram stays Roam's own until you run Plexus: Enhance this diagram or New whiteboard here. A choice you already saved is kept.

- **Undo keeps Roam's history.** Undoing a fold, Fold tables, Fold queries or another one-step change that fits Roam's own undo now uses Roam's undo: Roam's Cmd+Z afterwards reaches your earlier edits instead of redoing part of the change, and Plexus undo keeps going past it.
- **Toast Undo undoes that change.** The Undo on a toast reverts the change it reports. If that change was undone already or something came after it, it says so instead of undoing something else.
- **PDFs in the right sidebar.** Roam's PDF toolbar wraps onto two rows in the sidebar, so the page number, search, fullscreen and the menu are all there, and in dark mode the reader takes the theme's own colour.

## 3.38.0 — 2026-10-29

Boards that follow a source, sections that write back to the graph, and a faster stress board.

- **Follow a source.** A board can follow a block's children (or its whole tree), a `{{query}}`, the linked references of a page or block, a page by its H1–H3 headings (one section per heading), a rolling window of journals (the last 1–31 days or this week, optionally one column per day), this board's Inbox, or another board or one of its sections. Board menu Follow…, or the card menu on a block, query or page card. New items wait in the Following tray: Place, drag, or Place all. The board never adds cards by itself, never moves a placed card, and marks a card that left the source instead of deleting it. Stop following keeps the cards.
- **A source per section.** Up to 8 sections can each follow their own source. The tray keeps one group per section, then the board's own.
- **Inbox arrivals.** Following this board's Inbox shows new citing blocks in an Arrivals strip, 20 per visit.
- **Typing stays smooth.** A followed source reads again about 1.5 s after a save in this window, waits while you type when its read is slow, and reads a slow query at most once a minute while saves go on.
- **`{{diagram ((ref))}}` boards.** A diagram written with a block ref and no colon opens as a Plexus board that follows that block. Nothing is written until the first edit.
- **Linked references as cards.** On a page or block card, Add linked references as cards, flat or grouped by page, placed clear of what is already there, in one undo step.
- **Sections write back.** Bind to tag or attribute… makes a section write `#tag` or `Name:: value` on a card dropped in and remove it when the card leaves, in the move's own undo step. Write section to graph tags every member.
- **Attribute lanes.** Sub-lanes by attribute splits a section into one band per value of a `Name::` attribute. Dropping a card in another band rewrites the value. Pull blocks with `Name::` places the graph's blocks that have it; Add sub-lanes for new values grows the lane without moving the bands under cards.
- **Apply order to source.** Reorders a section's or selection's real blocks under their Roam parent to the board's reading order, in one undo step. Keep outline order re-tidies a section when its order changes in Roam.
- **Query card as a filter.** Use as filter on a query card keeps cards in its results bright and dims the rest. A pill names the filter; Stop filtering ends it. Nothing is written.
- **Ref arrows.** Refs in note cards and child rows to other cards on the board draw as faint arrows (Ref arrows in the board menu; off over 400 items). Pin ref arrows on a card's context bar turns up to 20 of them into connections.
- **Drop a card on a child row.** Dragging a card onto another card's child row adds the card's ref under that row, in one undo step. Shift moves the card instead.
- **Plexus tools for Roam AI agents.** On Roam builds that support extension tools, AI agents on Roam MCP can list and read boards, add cards and sections, connect cards and arrange a board. Their writes are credited to the AI, one undo step per call.
- **Card properties.** Board menu, Card properties: pick up to six `Name::` attributes to show as read-only chips on cards at detail zoom. Only the board's own pick is written.
- **Keep a static picture.** Board menu, Keep a static picture, saves the board as one image block, the first child of the board block, so readers without Plexus (public graphs, Roam Publish) see it. Off until you turn it on; it refreshes only by hand (Refresh static picture, the camera button, or Plexus: Refresh static picture).
- **JSON Canvas.** Right-click the board, Import JSON Canvas…, to turn an Obsidian `.canvas` file into a nested board (text, file and link nodes become cards, groups sections, edges arrows). Export as JSON Canvas (More, or the palette) saves the open board as a `.canvas` file.
- **Add to Desk.** The card menu adds a card to Roam's Desk, written the way Roam writes it. Plexus stays out of Roam's Sidecar window, and its fullscreen and PDF styles no longer leak into it.
- **Contents panel.** The panel's Outline tab is now Contents: sections, landmarks, trails and saved views in outline order. Click a row to fly there.
- **Parse helper token in this browser.** The token is kept in this browser, not in graph settings, so members of a shared graph cannot read it. An old value moves over once. Forget token in Engines turns the helper off.
- **Growing sections push neighbours.** An auto-fit section that grows moves the sections in its way, in the same undo step. Pinned items never move.
- **Arrows to rows keep clear.** An arrow to a child row no longer runs behind the row's card.
- **Board backgrounds show again.** Lines, dots, grid and tones show again, and Flat grey no longer hides a board's own background.
- **Faster big boards.** Typing in a card no longer restyles the board on every key (keydown to paint about 60–79 ms down to 32 ms on the stress board). Zooming, the first zoom-in of a session (page cards show rows, not empty boxes), the overview canvas, cold start and panning at map zoom are faster on big boards.
- **Fixes.** Turning Plexus off on a fullscreen board no longer leaves the page covered. Cut then paste keeps the blocks' uids, so refs to them still work. Kanban Group by no longer writes onto a diagram that was not enhanced. Dark custom themes get the dark board. Paste keeps text typed during an image upload. Region rename, fold, the query filter and lane reads recover from failed reads, and unloading the extension leaves no observer behind.

## 3.37.0 — 2026-10-17

Arrows that reach a child block, and steadier fullscreen and zoom.

- **Arrows to a child block.** An arrow to a child block ends on that row when the card is open, and shows a child mark and a badge dot when the card is folded. Click the mark or Alt-click the arrow to open that child.
- **Fullscreen repaint.** Fullscreen boards keep Roam's page covered while they repaint.
- **Zoom-out arrowheads.** Zooming out resizes arrowheads in place.
- **Undo after the badge.** Cmd+Z works after clicking the Children badge.

## 3.36.0 — 2026-10-17

Child focus that works where you click, and steadier editing and zooming.

- **Child focus from the bullet gutter.** Clicking anywhere in a child's bullet gutter focuses it, at every depth, and you can pick a child from the Children peek.
- **Edit the focused block.** Editing a focused card edits the focused block under the crumb.
- **Arrows onto folded cards.** An arrow held over a folded card unfolds it and can drop on a child row, stored as a block ref.
- **Fold clears focus.** Fold and unfold clear a child focus and restore the folded size.
- **Long editors scroll.** Long page and note editors stay inside the card and scroll, with the caret row kept in view.
- **Reference Path line.** The Reference Path extension's line no longer reaches outside the card while editing.
- **Page cards on zoom-in.** Page cards keep their last rows on zoom-in instead of empty boxes.

## 3.35.0 — 2026-10-16

Cards that read and edit like Roam, and a faster board.

- **Children look like Roam.** Cards with children show Roam's bullets and thread in display and in edit with the same row geometry, so entering edit no longer jumps.
- **Full-length rows.** Page cards and child rows render links and bold at full length instead of plain cut text.
- **Click a child to edit it.** Clicking a child row edits that block at the clicked letter.
- **Focus a child while editing.** Clicking a child's bullet while editing focuses it on the card with the crumb.
- **New children show at once.** A new child appears while you type.
- **Faster search.** Board search is many times faster per key (about 350 ms down to about 20 ms) and dims arrows by layer.
- **Smoother big boards.** Zoom-in, zoom-out and pan at fit are smoother on big boards (round 4: no :has() invalidation, bucketed layers, no zoom layer, main-thread fade, 12-at-a-time hand-back).
- **One undo after a big drag.** One Cmd+Z after a big drag restores the layout.
- **Child focus at any depth.** Cmd+. focuses a child at any depth.
- **Table captions.** Double-click a table caption to edit it.
- **Safe disable.** Disabling the extension no longer blanks Roam.
- **Typing profile probe.** A probe for profiling typing latency.

## 3.34.0 — 2026-10-16

PDF sources, dark PDFs, searching inside PDFs, and Roam popups that stay on top.

- **Copy with source, cleaner.** A copied figure pastes as one card: the image, the full caption, and the Source chip under it. A copied table pastes as a folded table card, not raw text. One undo removes it. Clicking Source opens the PDF at the page with Show parsed on and the part outlined: in the sidebar if the PDF is open there, else the card's reader, else Roam opens it. A PDF card with no parse loaded loads its kept parse first.
- **PDF dark mode.** Settings → PDF reader → PDF dark mode: Off, Follow Roam (default) or On. Roam's PDF windows invert the page; photos on the page are painted back in their real colours. Highlights and parsed outlines keep their colours. The board's own reader keeps its own setting.
- **Focus a child block.** Click a child's or grandchild's bullet (or Cmd+.) and the card focuses it, with a crumb (card › parent › child); Escape steps back. Zoom into that block in Roam and an "Open on board" button opens the board with the card unfolded and focused on it. Nothing is written.
- **Roam popups stay above the board.** The calendar, Find or Create results, `[[` autocomplete, the slash menu, hover previews and dialog dropdowns now paint over the board, in fullscreen too. Menus inside a Roam dialog open above the dialog.
- **Search inside PDFs and images.** Results are grouped into Cards, PDF text and Images, with the match marked and a p. N chip. PDFs you have not parsed are indexed in the background, a little at a time, so their words are found too. Enter or click opens the PDF at that page, even if it is not on the board; Shift+Enter or drag adds it as a card. Text in pictures stored on your Mac is read through the parse helper. The filters sit on two rows.
- **Wider PDF reader.** The board's PDF reader can be dragged almost to the full window width (it stopped at 720 px).

## 3.33.0 — 2026-10-15

Boards inside boards, card children and sources feel like Roam.

- **Board path.** A board inside other boards always shows the full path above it (Root › … › This board), however you opened it: search, a block ref, the sidebar or a page link. Each name opens that board. It no longer disappears after using the crumb menu.
- **Board trail is a setting.** The row of unrelated boards you opened is now Settings → Show board trail, off by default. Cmd+1–9 still switch boards.
- **Drop a card into a board.** The card shrinks into the board card, the board card pulses, and a toast says "Moved to …" with Undo. Arrows between cards you move together go with them. An arrow to a card you leave behind stays attached: on the outer board it runs into the board card, labelled with the card's name (click the label to open the board on that card), and inside the board the card shows ↗ 1 to jump back.
- **Card children like Roam.** Shift+Enter in a card's text makes a child. Unfolding shows the children as a Roam outline and refolding shrinks the card back. Click a child's bullet (or Cmd+.) to focus it inside the card, with a small crumb to step back out. Hover a card that links to a block or page with children for about a second to peek at them.
- **Copy with source** pastes one card with the source under it. Clicking the source opens the PDF at that exact spot.
- **Steadier navigation.** Arrows wait for their cards, so a board no longer shows a web of lines before its cards appear.
- **Fixes.** Selecting text in a PDF on a board no longer creates an empty card. A source jump closes the hover popup Roam left open.

## 3.32.0 — 2026-10-14

Scanned forms read much better, especially with the Docling add-on.

- **Docling keeps the whole form.** The Docling reader used to drop header fields (document number, version, dates), signature and review lines, checkbox labels and tables nested inside form areas: only about 60% of what Docling read reached the card. Now about 98% does. On scanned quality forms the overall form score went from 0.39 to 0.60, header fields from 0.09 to 0.94.
- **Checkboxes and circled choices.** On scanned pages read with Docling, ticked and empty boxes show as `[x]` and `[ ]`, and a circled Pass/Fail or Y/N choice is marked. Nothing is added on papers or born-digital documents.
- **Charts stay charts.** The Docling add-on now classifies pictures, so chart and diagram labels stay on the figure while form boxes Docling mistook for pictures come through as text. The classifier downloads with the add-on; without it Docling works as before.
- **High accuracy no longer blanks or invents text.** It kept writing empty lines where it could not place a line, and on blank pages the page model could invent text. Empty lines are gone, blank and show-through pages skip the page model (about 1.5 s instead of a long run) and emit nothing.
- **Mostly empty ruled tables keep their words.** The built-in scan reader dropped every word of a ruled grid it decided was not a table; those words now come back as text or a table.
- Update the helper to get the Docling and High accuracy changes: `uv tool install --force --python 3.12 git+https://github.com/Svyk/plexus-diagram#subdirectory=tools/parse-helper`.

## 3.31.0 — 2026-10-14

Big boards open fast at any zoom.

- **Zoomed-out boards are ready in about 0.6 s.** A big board opened at overview zoom used to wait until every card was built (about 2 s on the 1,560-card stress board, with a half-second stutter). Now it is usable as soon as the nearest cards are in; the rest show as simple boxes and fill in while you work. Clicking, searching for or editing a card that is not built yet builds it at once.
- **Smoother first seconds.** The first frame keeps the saved picture until the board has drawn, connections are drawn in parts, and background work (PDF covers, card badges, linked references) runs in smaller slices. The longest pause after opening the stress board zoomed out went from about 0.45 s to about 0.15 s.
- **Fixes.** Leaving a board while it is still building stops the building. A failed card-badge read is retried instead of showing zeros.
- **Kill switch.** The hidden speed flag `overviewFast` turns the new overview opening off.

## 3.30.0 — 2026-10-14

Big boards are ready in about half a second when nothing changed.

- **Instant reopen.** Plexus keeps a copy of each big board's layout with Roam's page stamp. When you open the board again and the page has not changed, the board is ready from that copy without reading every block first: on the 1,560-card stress board it responds in about 0.6 s instead of about 1.7 s.
- **Checks itself.** Right after opening, Plexus re-reads the board in small background steps (pausing while you pan or zoom) and updates anything that changed while you were away, including folds and edits from other devices. Nothing is deleted or cleaned up until that check is done.
- **Fewer pauses** after opening and when entering a nested board.
- **Kill switch.** The hidden speed flag `trustSnapshot` turns the instant reopen off and opens boards exactly as 3.29.0 did.

## 3.29.0 — 2026-10-13

Big boards open fast. On the 1,560-card stress board the board now shows in about a third of a second, and the
seconds of stutter after it opened are gone.

- **Fold queries on this page** (Commands). Roam draws every open `{{query}}` on a page before anything else shows; on
  the stress page 12 queries held the board back for 8–10 s. The command puts each query under a folded caption, like
  Fold tables, so Roam only runs it when you open the caption. A preview lists the queries, and one undo puts them back.
  When a page's queries slow a board down, Plexus offers this once for that page.
- **The board shows at once.** A big board's saved picture appears in about 0.3 s (was about 1.2 s) and you can pan
  while the board loads behind it. The load runs in short steps instead of one long freeze.
- **No stutter after opening.** Background work after a board opens (links between cards, PDF titles and covers, card
  badges, the saved picture) runs in small slices, stops while you pan or zoom, and pauses on boards you have left. The
  longest pause after opening the stress board went from about 1.3 s to about 0.2 s.
- **Links between cards** are worked out about 20× faster on big boards.
- **Fixes.** Undo of Fold queries and Fold tables never deletes the query or table when Roam is slow to report where a
  block is. A card folded or unfolded while a big board is loading shows the right way.
- **Kill switch.** The step-by-step load can be turned off with the hidden speed flag `slicedMount`.

## 3.28.0 — 2026-10-13

Big boards. Plexus was stress-tested on a board with 1,560 cards, 2,114 connections, 24 nested boards and about 23,000 blocks, and every slow or unstable spot that turned up was fixed. Normal boards are as fast as 3.27.0 or faster.

- **Smooth on big boards.** Panning the 1,560-card board at fit zoom takes one frame (about 20 ms, was about 240 ms), and zooming is 5–7× smoother. Only the cards near the view are kept on the page, and nothing is added in the middle of a gesture.
- **Fast back and forth.** Going back to a big board from a nested board is live in about a third of a second; 3.27.0 could freeze for half a minute. Nested boards open from a snapshot.
- **Edits on big boards** reach the board in about a quarter of a second instead of a second. Each section and the Connections block are watched on their own, and a board you leave keeps its watches for a minute, so moving between boards no longer runs into Roam's API limit.
- **Memory stays flat.** A 20-minute session no longer grows memory. Leaving a page no longer keeps its board, card chips or PDF documents alive.
- **Safer bulk writes.** Plexus asks before a change that writes 600 or more blocks and refuses one that writes 3,000 or more. Large writes wait while Roam is still saving (the sync dot says "Waiting for Roam"). Holding an arrow key writes one move, not one per repeat.
- **Fold sections in the outline** (Commands): the board's outline then opens in about a second instead of rendering thousands of blocks. One undo unfolds.
- **Search "Show more"** pages through every PDF and every filter result when the search box is empty.
- **Fixes.** Boards with more than 1,000 connections show all of them (Roam's read stopped at 1,000). Export as PNG works on big boards. SVG export stays valid when card text holds control characters copied from PDFs. After an undo of Fold sections, Move PDFs to their own pages or Fold tables, the next undo no longer reaches into Roam's own undo history.
- **Kill switches.** Every new big-board path can be turned off in the hidden speed flags: `splitWatch`, `virtualShells`, `virtualEdges`, `deferReveal`, `hitShield`, `parkInPlace`. The experimental `edgeFingerprint` watch ships off.

## 3.27.0 — 2026-10-12

The rest of the bug hunt: every item on its Later list is fixed.

- **A paid read wins its pages.** When you have a LlamaParse or Mistral read of some pages and a fuller free parse, the paid read is used for its pages and the free parse fills the rest. Saving never writes free pages over the paid record.
- **Smoother reader scrolling.** Plexus's share of a reader scroll went from about 90 ms to about 15 ms over 40 steps: the outline follows the page once per frame instead of inside the scroll, and a page turn no longer makes the board refresh itself.
- **Resizing the reader keeps your place.** Going full screen and back never changes the reading mode, and the page you were on is put back if the new width moved it.
- **PDF names stay current.** A card or chat chip picks up a PDF's real name as soon as it is known, without redrawing the whole board; boards open in the main view and the sidebar no longer overwrite each other's names.
- **Search.** A failing semantic search keeps the results you had and retries in 30 seconds; "Not on any board" refreshes as soon as a card is added; a closed panel no longer searches in the background.
- **Chat.** Unloading Plexus closes the chat and stops a running answer; focus returns to the question after picking a style or thinking level; the More menu keeps keyboard focus; an input-method Enter no longer picks a suggestion; Stop stops the answer you meant; "Open in Live AI" only closes this chat once Live AI has opened.
- **Parse motion** always follows the card that started the parse.
- **Rust helper:** one-click Pair from Roam, with the same Allow dialog as the Python helper.

## 3.26.0 — 2026-10-12

Filters that browse your graph on their own, PDF filters on meaning results, chat tips, and eight bug fixes from a scored bug hunt.

- **Filters work with an empty search box.** Days (created or edited), created or edited by, under a page, has linked references, has children, parsed PDFs, PDFs with highlights, on or not on this board now list matching pages and blocks straight from the graph, sorted as you choose. A filter with no natural limit shows the last 30 days and says so.
- **PDF filters on Meaning results.** "Parsed PDFs" and "PDFs with highlights" apply to semantic results too; a hit on a PDF's Roam page counts as that PDF.
- **Chat tips.** An empty chat shows "@ a part · [[ or # a page · (( a block · / a command"; click one to start typing it.
- **Fixes.** PDF names no longer give up for a week when Roam's PDF viewer has not loaded yet, and stop reading when you leave the board. Ask AI from the reader names the paper, not the file. Switching PDFs in Read + Outline no longer shows the previous PDF's outline or saves a running parse under the wrong PDF, and cancelling a Docling run no longer resets the parse that replaced it. A failed send gives your question back; a chat closed while collapsed reopens whole; the first question is selected so typing replaces it.

## 3.25.0 — 2026-10-11

Point at a part with @ in the chat, sort and filter search with what Roam knows, and PDF cards that resize and read sharp.

- **@ parts in the chat.** Type `@` to pick a part, a figure, a whole PDF or a mentioned page (`@3`, `@fig`, `@spore` filter the list); clicking a chip inserts it too. The model is told exactly which part each `@Part N` means, and a removed part is flagged instead of sent as a dangling reference. Chips name the PDF by its real title.
- **Sort search.** Best match, recently edited, recently created, oldest, most linked, most children, longest or A–Z, with the sort key on each row ("edited 2 h ago", "12 refs").
- **Filter with Roam's data.** Created or edited by, created or edited within N days, under a page, has linked references, has children, parsed PDFs, PDFs with highlights, on this board.
- **PDF cards resize** again, and the cover is redrawn sharp at the new size once you let go. **Image cards** scale their picture with the card.
- **Real PDF names everywhere.** Letter-spaced banners such as "M A J O R  A R T I C L E" are no longer taken as a title; cards, the reader and chat chips use the paper's title.
- **Roam's highlight toolbar** shows whenever a PDF is open in the reader, not only after opening the engine settings.
- **Faster.** The first sorted search of a query is about twice as fast (one batched read instead of eight queries), browsing with an empty box is about ten times faster, and the "Under page" box waits for a pause before searching.

## 3.24.0 — 2026-10-11

Find a PDF by what it is, search your graph by meaning with Roam's semantic search, and talk to Live AI with its full composer.

- **PDFs have names.** A PDF that only lives as a link on a daily page now shows its real title, authors' journal and page count in search ("A Cumulative Spore Killing Approach… · Open Forum Infectious Diseases · 7 pages · on October 6th, 2026"). Plexus reads the first page once, in the background, only for PDFs the panel lists, and remembers it. Searching its title words, authors or journal finds it.
- **Search by meaning.** With Roam's semantic search on (Settings → Graph), the panel's "Meaning" toggle adds results that match what you mean, not only the words, under "By meaning" a moment after the word matches. "Find related" on a card lists notes related to it, ready to drag onto the board.
- **Live AI's composer in the chat.** Mention pages with `[[` or `#` and blocks with `((`; `/` opens Live AI's commands and your own `#liveai/prompt` prompts and `#liveai/style` styles; pick the context (this part, the page, linked references, sidebar, daily notes), a style and the thinking level. Tools and agents open Live AI's own chat with your conversation.
- **Dark mode for the chat.** Proper light and dark colours (AA contrast), quiet icon buttons, and your question no longer scrolls under the context bar.
- **Copy ▾ is back** on parsed parts: every copy format, plus Ask AI and Add to question. The copy menu closes on Esc and outside clicks.

## 3.23.0 — 2026-10-11

Parsing shows what it finds as it reads, local engines just run (and say they are free), and Ask AI is a floating chat that looks like Live AI's own.

- **Watch the parse.** While a PDF parses, a soft beam sweeps each page and every table, paragraph and figure outlines itself as it is found, on the reader and on the card. A live count ("15 tables · 371 paragraphs · 88 figures") turns into a summary with the time when it is done. With Reduce motion on, only the ring and the count show.
- **Ask AI on any part.** Hover a parsed part: a small Ask button (a new speech-bubble icon, now used everywhere for Ask AI) sends it to Live AI with the rest of the PDF as context; Copy copies it, tables as a Roam table. Shift-click Ask adds the part to a multi-part question.
- **A floating Live AI chat.** Ask AI opens a chat window styled after Live AI's: the parts you ask about as chips, message bubbles, follow-up questions with page citations, a model picker. Drag it, resize it, and it stays above a full-screen board without the board reacting to it. "Open in Live AI" hands the conversation to Live AI's own chat.
- **Local is free, and it just runs.** Parse uses Docling first when the helper is paired, reads scanned pages in the same run, never asks to confirm, and has no page limits: long scans and long documents are read in batches. Engines are labelled "Free · on this Mac", "Free · in Roam" or "Cloud · uses your credits", and the chip after a run reads like "Docling · free · 110 pages".
- **Faster scan reads.** The in-browser second reading only checks pages with doubtful words, so a 110-page scanned record reads in about 8 minutes instead of 22. "Read the scan" can be run again on a PDF already read.
- **PDF fixes.** A PDF dropped on a board is no longer stored as a doubled `{{[[pdf]]: {{[[pdf]]: …}}}}` block (Roam could not show it and Docling got an empty file); blocks already doubled are repaired. An empty file or a rejected job now says so instead of "Nothing matches". A PDF on its own page is titled by its page, and reopening it brings back its fullest read.
- Parse menus close on Esc and on a click outside; a full-screen board widens again after Live AI's docked chat closes.

## 3.22.1 — 2026-10-11

- **Open on board is instant again.** "Open on board" in a connection preview, "Show on board" in a block's menu and region links now open the page through Roam. Roam put back the page link these used when it came from a click, so the board waited about six seconds and then opened zoomed in, without the connection selected. It now opens in about 0.2 s with the connection selected.
- **Pairing survives a reinstall.** The helper token is also kept on this device, so removing and re-adding Plexus in Roam Depot no longer leaves the helper "Running, not paired".
- **Pair from Roam.** With helper 0.1.1, Pair shows an Allow dialog on the Mac, so there is no Terminal step. The Engines sheet now says what happened.

## 3.22.0 — 2026-10-11

Boards respond at once to zoom, hover, click, drag, edit and undo, and unfolding a board in the outline no longer draws every table.

- **Smooth zoom and hover.** Zooming with the wheel or trackpad no longer stutters: a zoom burst is one gesture, and the board settles once at the end. Moving the mouse over cards no longer makes the page catch.
- **Faster clicks.** Selecting, deselecting, dropping a dragged card, leaving a card's editor and opening or closing the Add panel each paint in about 25–100 ms, down from about 200–300 ms. Board state no longer changes classes on the whole board, which some other extensions' styles (zotero-roam) turned into a full restyle, and the board ignores Reference Path's highlight colours on its own block.
- **Tables fold under captions.** A table card is now a one-line caption ("Table · 7 rows") with the table folded under it, so unfolding a board in the outline shows one line per table instead of drawing every row (Parse Lab: 3.6 s → 0.24 s). New tables are made this way. "Fold tables under captions" in the board ⋯ menu converts the tables already on a board, with a preview first and one undo for the whole change.
- **Lighter after zooming out.** Large tables swap back to their picture as soon as you zoom out to the map, instead of staying live for ten seconds.
- **Faster undo.** Undo and redo repaint at once; badge counts refresh just after.
- Comment counts on cards load with one small query whatever the size of the board.

## 3.21.0 — 2026-10-11

Boards open instantly, PDFs live on their own pages the way Roam keeps them, Ask AI reads charts and compares parts across PDFs, and images are searchable by colour and by the text inside them.

- **Instant open.** A board paints from a saved snapshot in its first frame, then the live board takes over the same cards without flicker. Cold open in the right sidebar shows real content in about 66 ms (was about 760 ms) and in the main view about 100 ms (was about 850 ms), with no grey placeholder cards. Badges and graph links load right after. Large tables show a picture of their cells instead of a grey "Table · N rows" box.
- **PDFs on their own pages.** A PDF card can now be a link to the PDF's page: the PDF and its highlights live together on that page, as in Roam's own PDF annotator, and unfolding a board in the outline no longer opens a PDF viewer for every PDF. New PDFs dropped on a board are placed this way. "Move PDFs to their own pages" (board ⋯ menu) moves the PDFs already on a board, with a preview first and one undo for the whole move.
- **Ask AI across several parts.** "Add to question" on a table, paragraph, figure, highlight, image or whole PDF, then ask once about all of them from the "N parts · Ask" pill. Answers cite [Part N, p. M], tables come back as real tables, and an answer added to the board links to the cards it used.
- **Ask AI sees figures.** Asking about a figure sends its picture to a model that can read images (the crop is uploaded to your graph once). **Chart → table** turns a chart into a table card, with the values marked as read from the chart.
- **Whole-PDF answers find the right pages.** Asking about a whole PDF now picks the parts that match the question from every page, not just the opening pages.
- **Default model.** Ask AI uses Claude Sonnet (or Gemini) by default and remembers the model you pick. A model that returns an empty answer says so and offers the next one.
- **Search inside images.** Images and PDF figures can be found by colour ("red", "blue", a #hex value, or the colour swatches) and, with "Read text in images" turned on, by the words in them. "More like this" finds images with similar colours.
- **Comments on cards.** "Comment…" on a card adds a Roam comment; cards with comments show a count that opens the thread in the sidebar.
- **Changed since last visit.** Board ⋯ menu: outlines the cards edited since you last opened the board on this device and lists who changed them.
- **Query cards.** A card holding a Roam query shows its results as a live list; drag a result onto the board as a card.
- **Daily-note inbox.** Blocks on daily pages that mention a board appear in its "Inbox (N)" pill, ready to place.
- **Board rule for your own queries.** `window.__plexusDiagram.rules.boardMember` finds the cards of a board in a Datalog query.
- Newly parsed PDFs show up in search right away.

## 3.20.0 — 2026-10-11

Filter the search panel by type, search inside your parsed PDFs, and ask AI about one table or paragraph with the rest of the PDF as context.

- **Type filter.** The Search tab's type list is now a Type button with toggles in two groups: Documents (Page, Block, Board, Daily, PDF, Image, Web link) and Inside PDFs (Paragraph, Table, Figure, Caption, Heading, Formula, Region, Pin), with Show all / Hide all. Your choice is kept per graph. PDF, image and web-link rows show a title, file name or thumbnail instead of the raw macro.
- **Search inside parsed PDFs.** Tables, paragraphs, figures, captions, headings and formulas of every parsed PDF in the graph are searchable, with a page range ("p. 3-8"). Every word must match, in any order; "quotes" keep a phrase. Results show the part type, page and PDF title. Click opens the reader at that page when the PDF is on the board, otherwise adds the part as a card.
- **Ask AI.** Ask about one part of a PDF from the reader's selection bar, a part's menu in the parsed view, a part in search results, or a whole PDF from its card menu. Plexus sends the part, its caption and section heading, the text around it and an outline of the PDF, and asks the model to answer about that part only. Answers stream, cite pages as [p. N] links that open the reader, and can be copied or added to the board as a card with a Source link back to the part. Uses the Live AI Assistant extension: turn on its "Enable Public API" setting. Plexus calls no AI service of its own.
- The search panel sits above the tool palette, and long result lists keep each row readable.

## 3.19.0 — 2026-10-10

High accuracy reads every scanned page with the page model, a finished read follows you to your other computers, and old tables, photographed pages and figures read much closer to the page.

- **Every scanned page through the page model.** High accuracy now reads each scanned page with Qwen3-VL by default (setting "High accuracy page reader": All, or Doubtful for the old behaviour). It is slower, about ten times per scanned page, and much better on photographed, handwritten and old printed pages: a photographed 1881 title page now matches the page 100% (was 3%), and a handwritten 1925 note 100% (was 36%).
- **Reads are kept in the graph.** After a High accuracy, helper or LlamaParse read, Plexus uploads the read as one file to the graph and notes it on the PDF block, so your other computers load it instead of reading the PDF again. Setting "Keep reads in the graph" (on by default).
- **Old tables.** Lists with leader dots and page numbers are read as whole tables, pages set in small capitals are no longer tilted before reading, side-by-side and stacked tables are kept apart, and printed leading zeros stay. An 1850 roster now scores 0.84 on cell content (was 0.08), a 1921 hydraulic table 0.94 (was 0.19).
- **Figures.** The layout model's picture boxes are combined with the ink detector's: two photographs on one plate are two figures, a shadow over a photographed page is not a picture, and a drawing with one caption stays one figure.
- **Tested on pages Plexus was not tuned on.** On 35 pages from libraries never used in development, High accuracy now scores 0.80 against LlamaParse's 0.82 (3.18.0 scored 0.73), and leads on handwritten pages (0.88 against 0.77).
- **Rust helper 0.2.0.** The light helper's deskew check changed; re-run the helper install to get it.
- Cached parses from earlier versions are refreshed automatically.

## 3.18.0 — 2026-10-10

Handwritten letters read closer to the page, a wide old table reads whole, and High accuracy installs on a clean Mac.

- **Handwritten letters.** The page reading now fills every text block on the page, including a stamp, a word in the margin and the signature, and the page is read at its full scan size. Three handwritten 1859–1914 letters now match the page 79–97% (were 64–90%). A handwritten letter takes about 30 seconds in High accuracy.
- **Photographed lists.** When two readers see a photographed page at slightly different tilts, their words are lined up before they are compared, so a confident name is no longer swapped for a dictionary word. A photographed 1924 roster now matches the page 90% (was 83%).
- **Wide tables.** A caption row that spans many columns no longer stops the High accuracy table reader early. A 1916 thirteen-column table now scores 0.95 on cell content (was 0.77).
- **Install.** The High accuracy table reader now verifies against the files Hugging Face serves, so a clean install works (it failed its own checksum before). An existing install downloads the reader once more (about 1.9 GB).
- Cached parses from earlier versions are refreshed automatically.

## 3.17.0 — 2026-10-10

Handwritten letters, ledgers and photographed pages read much closer to the page in High accuracy.

- **Handwriting and photos.** When Apple Vision is unsure of a page, High accuracy now reads that page's text with Qwen3-VL-8B (Apache-2.0) instead of PaddleOCR-VL, which still reads the tables. Pages of a handwritten dye-recipe book now match the page 92–96% (were 53–71%), and a photographed 1867 letter 89% (was 58%). A handwritten page takes about 15–30 seconds.
- **Text in the right place.** The page reading is lined up word by word with what Vision saw in each region, so a date, a greeting, a paragraph and a signature each keep their own text, and table cells and figure labels are kept out of the paragraphs.
- The first such read downloads the model once (about 5.8 GB, checked against pinned SHA-256 hashes). To get it, re-run the High accuracy helper install.
- Cached parses from earlier versions are refreshed automatically.

## 3.16.0 — 2026-10-10

Long rosters and old tables printed in pieces read as one table.

- **Rosters and registers.** A roster printed as several pieces down the page, with a section line between them ("Harbor Commissioners for the Port of San Jose, 1913-1924."), is read as one table with that line as a row. Leader dots, a date split across two cells and a lone "Deceased." beside a name no longer become columns of their own. Three 1924 California Blue Book roster pages now score 0.96–0.99 on cell content (were 0.26–0.78).
- **Old numeric tables.** Totals are matched to their rows after the table's shape is repaired, a lone "o" in a column of numbers is read as 0, and a numbered column with one unreadable number is filled from the run. A 1929 NACA viscosity table now scores 0.98 on cell content (was 0.78), and a 1916 Bureau of Mines gas table 1.00 (was 0.91).
- Cached parses from earlier versions are refreshed automatically.

## 3.15.0 — 2026-10-10

More figures found in photographed pages and menus, and more old tables read exactly.

- **Figures and captions.** Small labelled diagrams (a sketch with "G(s)" or "(k)" labels), pictures on a letter, hatched menu illustrations and plates split across two columns are found, and a caption is joined only from text inside the picture, so the next column's text no longer leaks in.
- **Tables.** A section banner split across the width stays one table row, a scientific factor such as "9.806 65 E+00" stays one value, a footnote printed under the bottom rule stays a paragraph, and number formatting is tidied after High accuracy picks its reading. A 1932 NACA table now scores 0.95 on cell content (was 0.67), and NIST unit tables 0.94–1.00.
- Cached parses from earlier versions are refreshed automatically.

## 3.14.0 — 2026-10-10

Old printed text and old tables read closer to the page.

- **Printed text on old scans.** Words that Vision reads glued together stay whole, plurals are not shortened to the dictionary singular, and the "Digitized by Google" / HathiTrust stamps are treated as page furniture, not text. On our 1916 Bureau of Mines pages the text now matches the page 97–100% (was 82–92%). A caption line under a wide plate is read and kept.
- **Tables.** Unit lines under a header, blank leader cells, labels fused to the next word and fragments printed beside a row are put back in the right cells. A 1922 viscometer table now scores 0.96 on cell content (was 0.78), and a born-digital regression table 0.96 (was 0.63).
- Cached parses from earlier versions are refreshed automatically.

## 3.13.0 — 2026-10-10

Handwriting and photographed pages read much better in High accuracy, more old tables come out exactly, and every figure on our old-scan test pages is found.

- **Handwriting and photos.** When Apple Vision is unsure of a page (handwriting, a photographed letter or menu), High accuracy keeps Vision's reading and also asks the page reader (PaddleOCR-VL) for that page's text. Letters, recipe books and field notes now read as prose; name lists and menus stay text instead of becoming tables. A handwritten letter takes about 10–20 seconds.
- **Tables on old scans.** Rotated column heads sit in their own columns, brackets inside a formula cell are not grid lines, and subscripts, thousands marks, degree signs, group heads and totals are tidied. A 1960 typewritten NASA table now scores 0.98 on cell content (was 0.51).
- **Figures and captions.** Apparatus drawings with labels, rotated plates with their title along the edge, and pages with two figures are found, and captions printed side by side are split by column. On our 27-page set of 1890–1920 scans every figure is now found with no extras, and 82% of captions are linked (was 55%).
- Cached parses from earlier versions are refreshed automatically.

## 3.12.0 — 2026-10-10

Photographed and scanned pages: figures found inside the page, no invented tables, and more tables read right on old scans.

- **Figures inside photos and scans.** A photographed or scanned page is one picture, so Plexus now finds the charts, plates, sketches and maps inside it from the ink, and links their captions, including chart titles without "Fig." and German "Abb." plates. On our set of 57 newer pages (photos, handwriting, modern documents, mixed layouts) figures are found at F1 0.85 (was 0.39) and half of the captions are linked (was 7%).
- **No invented tables.** Letters, handwritten notes, photographed title pages, contents lists and the labels inside a chart are no longer turned into tables; a table needs real tabular content (a value column or a header over body rows).
- **Tables on old scans.** Columns split by partial rules or a short right edge are kept, unit lines and lab-id rows are header rows, and when two readings disagree the one the page text supports wins. On our 27-page set of 1890–1920 scans, High accuracy now reads 74% of table cells exactly (was 39% in 3.11.0).
- Cached parses from earlier versions are refreshed automatically.

## 3.11.0 — 2026-10-10

Scanned and born-digital PDFs read more accurately: fewer false figures, captions found, more tables right, and a High accuracy read that gives the same answer every time.

- **Figures and captions on scans.** Library stamps, page-edge stripes, rules and text blocks are no longer taken for figures; a real drawing is never dropped, even when its caption runs across it. Captions that start with Fig., Figure, Plate, Abb. or Tafel are linked to their figure, including a caption set sideways beside a plate. On our set of 62 scanned technical pages (1900–1950), High accuracy now finds figures at F1 0.98 (was 0.92) and links 89% of captions (was 77%).
- **Tables on old scans.** Narrow numeric columns that a spanning header had glued together are split again; contents lists under a plate stay lists; a numbered index or an equation is not turned into a table.
- **Tables in born-digital PDFs.** Booktabs-style rows, leader-dot columns and regression tables stay tables. High accuracy also asks the layout model about tables on pages with a text layer, and keeps a table only when its words are on the page.
- **High accuracy.** The same PDF gives the same reading every time (fixed decoding; the model weights are pinned and checked by SHA-256 on first use). The layout model and the reader run only on pages where they can change the result.
- **Fixes:** a blank High accuracy cell no longer erases text the page shows; a running head is not taken for a plate title.
- Cached parses from earlier versions are refreshed automatically.

## 3.10.0 — 2026-10-09

Draw a region freehand, delete an arrow cleanly, read PDFs with LlamaParse, and read old scans far better on your own Mac.

- **Image regions.** Regions sit exactly on the picture, even on a tall card with empty space below the image, and stay there after a redraw, resize or zoom. Draw around a part of an image with the pen (press P while marking, or pick Pen): the outline follows your hand and is saved in the freehand format Roam Plexus also reads. An arrow to a region enters the picture and stops on the region's edge, and hovering or selecting that arrow outlines its region in blue.
- **Deleting an arrow cleans up.** Deleting an arrow (Delete, Backspace in its empty label, the toolbar trash, the right-click menu or Cut) also deletes the region it made, when nothing else uses that region. One ⌘Z brings both back.
- **Arrow toolbar.** The toolbar for a selected arrow is about 290 px wide instead of 800: direction, colour, label and delete stay on the bar; style, width and the rest open from small menus. It sits clear of both cards the arrow connects.
- **LlamaParse (cloud).** Read with LlamaParse sends a PDF to LlamaParse with your own key, after a confirm that shows the tier, the page count and the cost (Agentic is 10 credits, about $0.0125, a page; re-reading within 48 hours is free). Without a local helper it goes through a relay that stores nothing. Plexus keeps LlamaParse's tables and text and uses its own figure boxes where it has read the page, which scored better than LlamaParse alone in our tests. Mistral OCR is there as a second, no-install choice.
- **Local helper.** The default helper is now a 15 MB program (was 1.1 GB) that reads scans with Apple Vision as well as the old one did. Docling stays available as an add-on (`install.sh --docling`). A beta High accuracy read (`install.sh --docling --vlm`, about 2 GB of models) adds a layout model and PaddleOCR-VL for tables.
- **Old scans.** Typewritten and hand-ruled tables, hand-drawn plates and their captions, two-column pages, small-caps titles, patent drawing sheets and faded typewriting all read much better: on our set of 1900–1950 technical scans, figures found went from 0.49 to 0.98 and text errors from 6% to about 2%.
- **Fixes:** the High accuracy read never replaces a table with a worse one; sideways margin titles are not headings; titles never fall back to "PDF" after a cloud read.

## 3.9.0 — 2026-10-08

Link back to the PDF, copy the way you mean it, and point arrows at anything: a cell, a row, a region of an image, a PDF pin, or another arrow.

- **Source pins.** Turn on "With source" in a chip's ▾ menu (or hold ⌥ for one drag or click) and the card gets a pin to the exact spot in the PDF: a `{{[[plexus-pin]]}}` block under the PDF that shows the page crop wherever Roam renders it, plus `Source:: ((pin))` on the card. Click a pin for a larger crop, the surrounding paragraph, Open in reader (jumps and flashes the spot), Sidebar and the boards that cite it. One ⌘Z removes the whole gesture.
- **Copy menu.** The copy button beside a parsed box now opens a menu (▾, right-click or long-press): Copy, Copy as plain text (⇧⌘C), Copy as card (⌥⌘C, pastes onto a board as a real card), Copy with source (⌥⇧⌘C, writes the pin), Copy crop as image, Copy link (opens the reader at the pin). Figures copy as an image with their caption.
- **Arrows to anything.** Start an arrow on a Roam Grid or table cell (Connect) or a page-card row (⌥-drag). Point at part of an image: hold ⌥ when you release over it and drag a box, or ⌥-drag on the picture to start from a new region — a plain drop on an image still points at the card. Arrows can end on a PDF pin or on another arrow's label. Each end is a real block, so the connection reads `((cell)) → label → ((region))` in Roam, and the block shows a "⇢ N on <board>" chip elsewhere in Roam that opens the board centred on that arrow.
- **Figures from complex PDFs.** Multi-panel figures become one figure with their caption; patent drawing sheets are found; a text page is never one giant figure; boxes stay on the page and inside their column; contents lines are not captions. Dragging a figure makes an image card sized to the crop, with the caption as alt text.
- **Fixes:** cards move when dragged at high zoom (including table and grid cards); arrows start from grid-table cards; the arrow label editor is one field and no longer makes table cards flicker; paragraph copy works and says so when it cannot; the reader keeps your zoom when it jumps and fits the width again on current Roam.
- **Docs:** a "Which engine" table compares the built-in parser, in-browser reading, the local helper and the coming cloud engine.

## 3.8.0 — 2026-10-08

PDFs on the board feel finished: clean cards with real titles, a proper Quick Look, a reader that opens where you expect, and scanned pages read in the browser without freezing Roam.

- **PDF cards.** A small highlighter button with the highlight count replaces Roam's big white "Add highlights…" button; the title gets the room. Hover shows solid Open / Parse pills that stay readable over any cover and move above the dock and toolbar. "1 ref", not "1 refs"; one-page PDFs show no page arrows.
- **Real titles.** Cards, the reader, the PDF switcher and Quick Look show the paper's title from the largest type on page 1 — not the journal banner ("Science of the Total Environment"), not a running date ("22.12.2005"), not a table note. Titles appear at rest, read in the background one PDF at a time, and saved titles show at once. Run-together words in a title are split when the word list is on this device ("Summaryofreportedcasesper" → "Summary of reported cases per").
- **Quick Look (Q)** shows the card's title, opens at the card's page (page 1 by default), turns pages with a pill and the arrow keys, and falls back to Roam's reader when a PDF will not load.
- **Open and Parse.** The reader keeps the board at least 360 px wide, centres the card in what is left, and themes its PDF switcher. Parse opens at the card's page with the parsed boxes; on a narrow reader the outline is a tab, starts at the top, and rows are one line. Copy buttons on parsed boxes show on hover beside the box (never under its chip) and confirm with "Copied"; a figure copies as an image with its caption; tiny marks get no box; and the dock and card toolbar fit a narrow board (extra tools behind "…") without covering the minimap.
- **Reading order.** A sidebar column next to an abstract no longer interleaves with it line by line (the column gap is measured beside the column, and full-width rules separate bands).
- **Superscripts.** Footnote marks land between the right words ("Kleshchev¹, Boyd¹˒²", "whole zone³" linked to its note); unit superscripts like cm² stay inline.
- **Scans in the browser.** In-browser reading now runs in a background worker: a scan read no longer freezes Roam (longest pause 23 s → 0.3 s on a dense table page). Doubtful text lines are re-read up close and checked against a word list (the CDC 1980 title now reads exactly), centred cells in wrapped rows stay in their row, and the page is rendered the same way the reader shows it.
- **Fixes:** covers never go blank after heavy zooming; a reopened scan keeps its read; PDFs parsed by an older version are re-parsed quietly on open (scans you read are kept); left/right docks keep their tools; the header highlight count updates; no repaint loop or per-frame layout work while panning with a selection.

## 3.7.0 — 2026-10-08

Parsed text you can see and copy, scans read without installing anything, arrows to table cells, PDF footnotes that work in Roam, and typing that never drops a key.

- **Parsed text shows on the page.** Every block the parser found gets a soft gray box with a copy button (tables copy as Markdown). Boxes now fit sideways tables exactly (the old outline was drawn in the wrong frame on rotated pages). "Show parsed" in the reader's mode bar turns them off.
- **Read scans with nothing installed (beta).** Without the local helper, Read text reads a scanned page in the browser: 39 MB of models downloaded once from this site and cached, then about 20 s for a dense table page. Shaded table rows and slightly tilted scans are handled; doubtful cells are re-read up close. On a 1980 CDC table scan: cell F1 0.922 (the helper: 0.957). The helper stays first when it runs. A read scan reopens with its boxes, table chips and title.
- **Click to place.** Insert from a chip (Roam Grid, Native, Flat, Card, Figure, Section) now attaches a preview to the pointer; click the board to place it, Esc to cancel. "Insert beside PDF" keeps the old behaviour. The preview stays readable when the board is zoomed far out, with a dashed outline showing the real size.
- **Arrows to a table cell.** Point an arrow at one cell of a Roam table or a Roam Grid table, the way arrows already point at a block: the cell lights up while you connect, the end follows the cell through scroll and zoom, and clamps with a marker when the cell leaves view.
- **PDF footnotes in the Footnotes extension's format.** Marks like ¹, ** or (3) become `#sup^^[(N)](((note)))^^` aliases with the notes under the page's `#footnotes` block, numbered after the ones already there — in paragraphs and in table cells (Roam Grid and native). Setting "PDF footnotes": Footnotes extension / plain / off.
- **Roam Grid import.** With Roam Grid 0.18.5, "Roam Grid: Import from a PDF on this page…" turns a PDF table (born-digital or scanned) into a grid, through `PlexusDiagram.tablesFromPdf`.
- **Fixes:** keys typed right after making a card are kept and land in order (they were lost for up to a second); the right-click menu opens at the pointer; the board never scrolls under the reader; the board bar and the card toolbar stay one row in a narrow board (extra tools move to "…"); folded cards are header-high and a folded table says "Table · N rows"; PDF titles skip junk metadata ("I", "Untitled") and fill the PDF switcher as they are found; copy buttons never stack.

## 3.6.0 — 2026-10-07

The PDF page is the workspace: select, copy, highlight and drag text straight off the page — scans included — plus structure chips, a smoother drag, setup without dead ends, and office files on the board.

- **Text on every page, scans too.** A scanned page gets an invisible text layer from the local helper's OCR. Select across the page image, copy it, or press a colour in Roam's own highlight tip: the highlight is a real Roam block, also on scans. A read scan reopens with its text in about a second, no new read.
- **Selection bar**: Copy · Card · Quote · drag handle, placed beside Roam's tip, never over it.
- **Card-shaped drag.** Dragging a selection, a highlight or an outline row shows a ghost of the card that will land, and drops exactly where the ghost is.
- **Structure chips on the page.** Hover a table: "Table 7×7 · Roam Grid ▾" (Native, Flat, Copy as Markdown, Card). Figures, sections, lists and formulas get their own chip. Hold Shift to see the reading order.
- **Read / Read + Outline.** The Parsed tab became an Outline: an index of headings, tables and figures with page numbers, filters and bulk actions. Every PDF is parsed quietly when it opens (no writes, no network), so chips and the title are there in Read mode.
- **No dead ends.** A one-line strip under the reader says what is happening and always has a button. The Engines panel (pane ⚙) shows each reading engine with one action. The local helper installs with one copied command and pairs with one click — no token to paste.
- **Word, Excel, PowerPoint, OpenDocument, EPUB and CSV on the board** (anydoc, WebAssembly, loaded from this site only when you convert, then cached): a document becomes section cards, a deck one card per slide, a sheet a Roam Grid table.
- Roam Grid table cards grow with the card; the reader pill hides in the outline; titles come from the parse when the PDF has none.

## 3.5.0 — 2026-10-07

Parse a PDF into clean blocks and real tables, on the board, with merged cells, and better than Heptabase on tables.

- **Parse / Parsed / Both** in the reading pane. The built-in parser needs no install and reads a 30-page paper in under a second: headings with their levels, paragraphs in two-column reading order, lists, footnotes linked to their marks, figures and formulas as page crops, and tables, ruled or borderless, with merged cells and header rows. Running headers, footers and page numbers are removed and listed, never silently dropped. Results are cached on this device; nothing is written to your graph until you insert.
- Hover a parsed block and its region lights up on the page; click to jump there. Each table shows the grid it found over the PDF with a confidence chip, and you can drag a column boundary to fix it.
- **Insert, send, or drag.** Insert below the PDF, send sections to the board as cards, or drag any block or table onto the board. A table becomes a table card: with Roam Grid 0.18.3+ it keeps merged cells, header rows, alignment and column widths (one Roam write, one undo); without it, a native Roam table. Make highlight turns a parsed passage into a Roam PDF highlight.
- **Optional local helper** (`tools/parse-helper`, Docling on your Mac): formulas as LaTeX, OCR, and **Read the scan** for scanned pages — Apple Vision word boxes and the scan's own ruling lines go through the same table engine, numbers misread by OCR are repaired and re-read cell by cell.
- Measured on the ICDAR 2013 table benchmark (67 government PDFs): built-in table structure F1 0.979 and exact-cell F1 0.932, against Docling's 0.865 and 0.795, in 2.5 s for all 67 against 5 minutes. On a 1980 CDC table scanned as an image only: structure 1.000 and cell F1 0.957, against Docling's 0.082. Small scanned type can still misread words (e.g. disease names in 6 pt print); numbers are checked against their column.
- Roam Grid tables in cards scale with the board and get the whole card (no Roam row spacer, no break-out padding); columns are sized from the text.
- The reading pane title falls back to the parsed title; the tool dock stays left of the pane.

## 3.4.0 — 2026-10-06

Boards that wear your Roam theme, edits that hold still, wider PDFs, and Roam tables on the board.

- Plexus follows the theme your graph is using: the canvas, cards, text, borders and links take Roam's own colours, light or dark, and change when the theme does. Setting **Theme**: Follow Roam (default) or Plexus. Pastel sections are stronger in light mode.
- Editing in place holds still. In page cards the bullet and fold arrow stay in the gutter and nested rows keep their indent; note, block and task editors keep the resting line height; a sticky no longer shows a blue box while you type. Links keep the same colour at rest and in edit.
- Roam tables on the board. A card holding a `{{[[table]]}}` shows Roam's table, scrolls sideways when it is wider than the card and is never clipped. Enter or a double-click edits a cell with Roam's editor; Tab, arrows, typing, the wheel and right-click stay with the table while you work in it. New **Table** tool (B) and a **Table** item in the canvas menu add a 3×3 table in one undo. With Roam Grid installed, an enhanced table works inside the card, and **Open grid** shows it at full size.
- PDF cards can be as wide as you like (up to 4000 px), and a large card redraws page 1 sharp instead of stretching a small cover. The pane title uses the PDF's own title, never a storage path; a zero highlight count is hidden; the format bar no longer covers the pane; a slow PDF shows its cover until the first page paints.

## 3.3.0 — 2026-10-06

Edit in place without the card changing, PDFs you flip through on the board, PDF dark mode, and three Heptabase looks.

- Editing a note, block, task or page card no longer changes how it looks: the text stays in the same place, at the same size, with the same line breaks, at every zoom. Roam's bullet, its spacer and the reference-count slot no longer squeeze the text into a narrow column, the editor grows with its text, and the card keeps its size. Double-click a word and the cursor lands on it. With Roam Caret installed, its caret follows the board's zoom inside the card.
- Clicking a PDF card selects it, as in Heptabase: the card becomes a small reader you flip through with the wheel, ← and →, or the `‹ 3 / 9 ›` bar. The side pane opens only from **Open**, a double-click, Enter, the card menu, or a highlight.
- PDF pages in dark mode (setting **PDF pages in dark mode**): Dim (default) softens white pages on a dark board, Invert turns them dark, Off keeps white paper. Highlights stay readable.
- Three Heptabase looks, all off by default: **Canvas** flat grey instead of dots, **Section fill** pastel, **Highlight cards** tinted instead of a colour bar. In dark mode they show as coloured borders.

## 3.2.0 — 2026-10-06

PDF round 2: covers at every zoom, page 1 without opening the PDF, pages at reading width, one open per click.

- Zoomed out, a PDF card is still its page. Map and overview paint the saved cover on the card itself, as in Heptabase at 11-17 %, with no image element, title or strip at those tiers.
- A PDF you have never opened gets a cover in the background: a quiet board (1.5 s after first paint, idle, one at a time, at most three per visit, never while you move or read) draws page 1 with Roam's own PDF engine, so nothing is opened or written. A capture that comes out blank is thrown away. Setting **Prepare PDF covers in the background** (on).
- The reading pane fills its width: Roam's reader no longer stops short of the pane's right edge (its block row kept a separator and a reference-count slot beside the PDF). After the first page paints, the page is set to page width (through the viewer when it is reachable, otherwise by stepping Roam's own zoom buttons until the page fills the pane). Your own zoom is kept; resizing the pane refits.
- One click on a highlight card does one thing. A plain click opens it in the reader (setting **Highlight click opens**: Reader or Sidebar). Shift-click opens Roam's sidebar. The chip's **▾** lists Open in reader, Open in sidebar and Open page in main. Nothing opens twice.
- Selecting a PDF card never mounts Roam's reader inside the card. **Read inside the card** in the card menu is the one way to the inline reader; **Show the cover** takes it back, and opening the pane does too.
- The fullscreen tab strip shows only from two tabs up, is 28 px tall, and reserves nothing while hidden. Tabs, their persistence and Cmd+1..9 are unchanged.
- The reader's pages float on a soft grey bed in light mode; dark keeps the chrome colour.

## 3.1.0 — 2026-10-06

PDFs that read like Heptabase, page cards that hold still while you edit, and tools that do what your hand expects.

- PDF cards show the page itself: white paper, no text on the face. Hover for the title, highlight count and page chips, and an **Open** pill; double-click or Enter opens it too. A thin strip on the edge marks where the highlights are; click a mark to open that page. The cover is saved on this device the first time you read the PDF (nothing is written to your graph); until page 1 has been on screen, the card shows the last page you read. Setting **PDF card cover**: first page or last page read.
- The PDF opens in a pane beside the board with one slim header (title, other PDFs on the board, highlights, Roam's tools, close) and the pages at reading width. A floating pill drives Roam's own zoom out, zoom in, fit width and search, and shows `3 / 9`. Roam's toolbar is still there behind the tools button. The card you are reading gets an outline until you close the pane.
- Highlights moved into a drawer at the bottom of the pane: colour and page chips, search, and Note, Place and Locate on hover. A new highlight pulses in the list and offers **Place on board** for a few seconds. Hovering a highlight card flashes its mark in the reader, and hovering a row pulses its card.
- Highlight cards are quote cards with a colour bar and a source chip (`title · p. 3`).
- Editing a page card keeps the card exactly as it looked: same rows, same spacing, nothing rewraps or moves, and the cursor lands where you clicked. One click on an already selected page card starts editing there.
- Hand tool: drag a card to move it, drag empty board to pan. In Select and Connect, dragging empty board pans too; Shift-drag draws the selection box and Alt-drag the lasso. Setting **Drag on empty canvas** brings the old box-select back.
- With Roam Caret 0.6.6 installed, its caret now shows inside cards at every zoom (Plexus tells it when the board moves).
- The board bar, tab strip, legend and Properties are solid, and an empty tab strip no longer shows.
- New PDF cards are 240 × 320.

## 3.0.0 — 2026-10-06

Plexus 3.0: the 3.x roadmap is complete. This release makes large boards open fast, makes every new surface usable from the keyboard, caps every bulk gesture at what one Roam undo can take back, and documents the data model and module contracts as built.

- Large boards open fast. A board with 300 cards, 20 sections and 150 connections shows its cards in about 360 ms and is idle by about 450 ms (it was about 1.3 s, with long pauses after the first paint). Card reference and board counts now come from one indexed read instead of four searches across the whole graph, and fullscreen no longer forces a page layout in the middle of opening.
- Keyboard: trail stops in the panel take focus; Alt+↑ and Alt+↓ move a stop and Enter walks the trail from it. The region overlay nudges with the arrow keys (Shift for 10 px), Enter confirms and Esc cancels. The status, halo, why and task popovers take focus when they open, move with the arrow keys and give focus back on Esc. Trail strips, crops, PDF chips, timeline rows and the resurface panel open with Enter. Every button has a name, and focus rings show in light and dark even when another extension hides outlines. The `?` sheet lists the new keys.
- Undo: every bulk gesture stops at 45 changes so one Roam undo takes it back, with a toast that says how many were added: adding cards to a trail, a new trail from a selection, landmarks on a selection, and Lay out by date. README, Limits has a table of writes and undo steps per gesture.
- Fixed: moving a trail stop down (by keyboard or by dragging) did nothing.
- Docs: `docs/spec-plexus-3.0.md` (every block kind and prop key, what is stored where, decorated macros, the public API, interop) and `docs/api-plexus-3.0.md` (module contracts). The README follows the 3.0 order and has an integrations table. `tools/spec-keys.mjs` and `tools/doc-check.mjs` fail when code and docs drift.

## 2.21.0 — 2026-10-06

Trails, landmarks, a timeline, strength and dust lenses, source chips, and an Integrations section in settings.

- Trails: a named path through cards with a note at each stop. Add a card to a trail from its menu; Walk trail plays it stop by stop in present mode. A trail is a block under the board's collapsed `Trails` child, so `((trail))` pasted anywhere in Roam shows as a strip of stops you can click. The panel has a Trails tab.
- Landmarks: make a card, sticky or section a landmark and it keeps a large glyph at every zoom, including the overview, and shows on the minimap. Walk the board tours landmarks left to right, then down, or along a trail.
- Timeline in the Info tab: the daily pages that mention any card on the board, with a count per day; click a day to open it. Lay out by date can now place cards by the day they were first or last mentioned, not only by a date attribute.
- Strength and Dust lenses (More menu). Strength draws a connection thicker when its two ends are referenced a lot, share other boards, and were edited recently; hover a line to see why. Dust dims cards untouched for 6 months, 1 year or 2 years. Both are views: nothing is written, and turning them off puts every line and card back.
- Source chip: a highlight dragged from an `Articles/` or `Media Captures/` page shows the page title, and the author when the page has an `Author::` line. Click the chip to open the page in the sidebar. Renaming the author updates the chip.
- Settings has an Integrations section: Better Tasks, Task Status Tags, Roam Plexus, Compass and the colour highlighter, each shown as detected (with its version) or not installed. It updates when one of them loads or unloads. Switches turn each integration off; with "Roam Plexus and Compass" off, Open in Compass is hidden and drawing cards stop asking Roam Plexus for thumbnails.
- Kanban card titles no longer show the status tag, and lane counts have a space before them.
- Fullscreen tabs drop boards that were deleted.

## 2.20.0 — 2026-10-06

Statuses, journal, fullscreen tabs, touch, and a round of reliability work.

- Task statuses (with Roam Task Status Tags 0.9.0 or later loaded). A task card shows its status as the same glyph Task Status Tags draws on the checkbox (Active, Waiting, In Review, Holding, Incubating, Alert, Cancelled) and as a chip. A small ring left of the checkbox opens a status chooser; Shift-click removes the status. The card menu and a multi-selection have Status ▸ (up to 45 cards at a time). Every status change is written by Task Status Tags, not by Plexus. Without it, the glyphs still show from a built-in table and the ring is not there.
- Kanban "Lanes: Status": one column per status, plus No status and Done. Dropping a card on a column sets that status; dropping on Done completes it the same way the checkbox does. `[` and `]` move a focused card one column.
- Journal tab in the panel: the day's top-level blocks with a day stepper. Drag a row onto the board for a card. Looking and stepping write nothing.
- Fullscreen board tabs: boards you open while fullscreen collect as tabs above the board bar (up to 9). Cmd+1 to Cmd+9 switch. The tabs come back the next time you go fullscreen in this graph.
- Touch and tablet: pinch to zoom, two fingers to pan, long-press for the menu, larger resize grips under a coarse pointer.
- PDF highlights: a Note button on a highlight card opens its note the way Roam's own note button does (in the sidebar, focused), creating the note block only when there is none; one undo removes it. The pane's PDF switcher names a PDF without highlights by its page, and the arrow keys and Enter move through the list.
- New drawing (Roam Plexus) is one undo step with its card.
- Fixed: Plexus no longer replaces Roam's global `pull` function. Since 2.14.0 it answered other extensions' reads from its own cache. After updating, reload Roam once to clear the old copy's replacement.
- Fixed: a board shown in its own linked references, or in the right sidebar, no longer goes fullscreen a second time on top of the main board (clicks and drops went to the hidden copy).
- Developers: `node tools/live/smoke.mjs "Readwisenotes - "` runs a ten-step live check and cleans up only its own blocks; callback errors are counted and a callback that keeps failing is paused for a minute (Settings shows "N errors" when there are any); `npm run size` prints the bundle report.

## 2.19.0 — 2026-10-06

- Clicking into a page card no longer changes how it looks. The editor keeps the card's own text size, row spacing, indent and line wrapping. Roam's bullets, guide lines and extra scrollbar stay hidden, and the row you clicked stays where it was.
- Drag a highlight straight out of the PDF onto the board, as in Heptabase. Hover a highlight in the reading pane (the cursor becomes a hand), then drag it onto the board: a card lands where you drop it. A highlight that is already on the board pulses instead of being added twice. A plain click on a highlight still opens Roam's highlight menu, and selecting text to make a new highlight works as before.
- Clicking a highlight in the pane's list, or the page footer on a highlight card, scrolls the PDF to that highlight and flashes it, not just to the top of its page.
- The PDF reader fills its part of the pane. There is no longer a second scrollbar around it, and Roam's toolbar (highlight tools, zoom, page number) stays in view.
- The link legend (the chips that turn link types on and off) sits under the board bar, beside Properties, instead of on top of the bar's buttons.
- While you edit a page card, hovering a row shows a faint bullet in the margin; drag it to move the block, click it for Roam's block menu.
- A board that is open in the right sidebar while the main window is zoomed into the same board stays in the sidebar. Before, both copies went fullscreen and the sidebar copy covered the main board, so clicks and drops on the board did nothing.

## 2.18.0 — 2026-10-06

PDF highlights closer to Heptabase (roadmap P27), page cards you can edit in place, and two speed and freshness fixes:

- Open reader on a PDF card opens a reading pane beside the board instead of inside the card. The card stays a cover. Drag the pane's edge to resize it; on a narrow board it sits below.
- The pane lists every highlight in that PDF with its colour, page, and note. Filter by colour, page, or text. Place puts one card on the board; a highlight already on the board pulses instead of being added twice. Drag a row onto the board for a card at that spot.
- A highlight card's footer opens the pane at that highlight's page and flashes the card. The page holds after Roam restores the last page it showed.
- A note under a highlight (a child block) shows on its card and follows edits.
- Clicking into a page card edits it in place. The card keeps its size and look; the row you clicked gets the cursor; Escape returns to the same view.
- A `((ref))` card follows edits to its source, including edits made while the card was off screen or the board was closed.
- Graph links are drawn after the board's first paint, so opening a board feels faster.
- The colour tooltip on a highlight now says what changes: the card and the list follow the tag, the mark inside the PDF keeps the colour Roam painted.

## 2.17.0 — 2026-10-06

Feel instant (roadmap P26), after the claude.ai speed work:

- Going back to a board you just left is instant: the last two boards stay ready (paused, nothing running) and come back as they were, fullscreen included, with no rebuild.
- A board opens with a quick sketch of its last layout while the real board loads.
- Hovering a board chip, a board card, a breadcrumb, or a link to a board quietly reads that board ahead of the click.
- Cards load in small batches nearest the middle of the screen first, so a big board never freezes the page.
- Selecting a card no longer touches every other card (the same cost on a 300-card board as on a 40-card one).
- Faster text checks on every card (tags, regions, attributes, diagram detection).
- Cards and page rows keep their size while their content loads, so nothing jumps.
- Optional speed log in settings (off by default): open time, click time, pan smoothness, Plexus long tasks.
- Developers: `npm run perf:ratchet` keeps measured counts from getting worse; a hidden `speed-flags` setting turns each speed feature off without a release.

## 2.14.1 — 2026-10-06

- Typing stays light while a board sits in an open right sidebar. Plexus read Roam's whole sidebar window list every 400 ms (about 6 ms each time with 140 windows); it now reads the window's own open/closed arrow instead.

## 2.14.0 — 2026-10-06

- PDFs, videos, tweets and other heavy embeds on a card, a page row or an outline row show a poster until you open them. Only one stays live per board.
- A board you scroll away from, a collapsed sidebar window, or a board under a closed block stops working in the background and comes back where you left it.
- Opening a board reads Roam about six times less (about 24 calls instead of 155 on a 39-card board), so other extensions keep their share of Roam's limit.
- Typing in a card updates that card only. Typing on a page that is a page card updates the changed row only.
- Typing outside a board keeps the board open instead of closing and reopening it.
- Panning no longer measures every arrow handle on each mouse move.
- Board chips at the top of a page are placed once per frame instead of scanning the whole page for every change.
- A live speed check for developers: `node tools/live/perf-gate.mjs`.

## 2.13.2 — 2026-10-05

- A board in the right sidebar opens as the board. Outline is still in the mode bar, and the last choice is remembered on this device.
- Outline rows render when they scroll near the window. A row that scrolls far away unmounts and keeps its height, so a PDF lower down does not stay open.
- Clicking and panning a board stays fast in a window that has been open for days. Old copies of a board no longer keep listening after they close, and loading Plexus again cleans up an earlier copy that never unloaded. One click had been waking thousands of leftover copies.
- A board that fails to open waits before trying again, instead of retrying every 400 ms.

## 2.13.1 — 2026-10-05

- An image card keeps its picture at map zoom. A collapsed or empty card still shows its title.
- A card that cites part of an image shows that crop. A region inside the card still uses its own block.

## 2.13.0 — 2026-10-05

- Every diagram opens as a Plexus board by default. Nothing is saved until you change the board. Your first edit writes the board marker in the same undo step, and folds the outline when Collapse the outline is on.
- A diagram that already has native shapes stays Roam's own. An Open as Plexus board button over it imports the shapes and arrows.
- Settings has Every diagram is a Plexus board. Turn it off to open only diagrams you enhance or create with New whiteboard here. Turning it off gives the native diagram back to boards you have not changed.
- Plexus: Restore native diagram now sticks, even with the setting on. Plexus: Enhance clears it.
- Fixes from a review of 2.8 to 2.12:
  - A page that is a card on a board no longer throws or loops when it opens. Its board chip sits under the page title.
  - The references drawer lists top-level blocks again.
  - Cutting or duplicating an image card keeps its regions. Deleting one asks first and shows how many regions it has.
  - Clearing a connection's why no longer deletes a note that has children.
  - An open PDF reader stays mounted while it is in view, and arrows meet its edge. Page chips refresh when highlight cards change.
  - Encrypted-graph PDFs (`.enc`) show their highlights.
  - Each image highlight reuses one regions block.
  - Fewer reads on large boards: highlight watches are capped, block props are read only for highlights, and the Info panel counts references without pulling them all.
  - Memory lane arrows follow the cards. Suggested lines follow a dragged card, and their menu sits at the line.
  - Escape works on a full-screen board. Annotate is one undo step.
  - Popovers close when the pointer leaves. Unload no longer removes Roam's own nodes.
- The command palette stays two entries.

## 2.12.1 — 2026-10-05

- Double-click a connection label to edit the label and a why note. Enter saves both. The outline chip adds "because …". An empty why writes no child.
- Shift+T opens a memory lane. Play fades cards that did not exist yet. A snapshot tick restores that layout and writes nothing.
- The references button on a block card lists blocks that mention it, grouped by year.
- The links menu can draw dotted lines for shared page references. Connect makes the connection. Link text wraps the mention.
- Plexus Commands has Resurface here. It inserts a button that lists cards from a week, a month, or a year ago. The command palette stays two entries.

## 2.12.0 — 2026-10-05

- Hover the info button on a card or a connection to see when it was made, the board, the section, cards from the same day, and how often it is referenced. A block on a board shows one chip per board. Hover the chip for a map. Click the chip to open that card. Nothing here writes. The command palette stays two entries.

## 2.11.4 — 2026-10-05

- A PDF card shows one chip per page that has a highlight on the board. The badge is the count. A click pulses those cards. A double-click opens that page in the card reader. An arrow into a highlight shows the page at the tip. A highlight in the outline says On board when that highlight is a card. None of these write. The command palette stays two entries.

## 2.11.3 — 2026-10-05

- Open in reader on a highlight card opens that page in the PDF card on the same board. The mark stays in view. If that PDF card is not on the board, Roam opens the highlight and a note says to click it. The click does not write. The command palette stays two entries.

## 2.11.2 — 2026-10-05

- Add highlights on a PDF card places the ones you pick, as a grid or a column. One undo removes them. Dragging a highlight bullet onto the board makes one card. Dropping a date asks before adding only the highlights under that date.
- An area highlight keeps the picture's shape. Mark region on that card stores a region under the highlight. The page mark keeps the colour Roam painted.
- The tag lens can show one highlight colour. The command palette stays two entries.

## 2.11.1 — 2026-10-05

- A block ref of a PDF highlight is a card. It shows a colour bar, the passage or the area picture, and the page. Changing the colour tag updates the bar. A block that is not a highlight stays a normal ref. The command palette stays two entries.

## 2.11.0 — 2026-10-05

- A pdf block on the board is a card. The cover shows the file name and the highlight count. Open reader mounts Roam's own reader. Interact lets you use that reader. Escape or a board click puts the shield back. A second reader closes the first. Moving the card does not change the PDF settings. The command palette stays two entries.

## 2.10.3 — 2026-10-05

- With Compass loaded, a card menu can open Compass on that page. Compass can open the board that holds the card, and asks which board when there are two.
- An image card can start an empty drawing beside it. The connection reads annotates. A note says to drop the image into the drawing, and it stays up after the drawing opens. The outline chip names the drawing. Without Roam Plexus that row stays hidden. The command palette stays two entries.

## 2.10.2 — 2026-10-05

- A block ref of a Roam drawing shows the drawing. Regions lists that drawing's regions, and picking one adds a reference on the board. New drawing here creates the drawing and a reference card. The drawing block is not rewritten. Without Roam Plexus the new drawing is still an ordinary drawing. The command palette stays two entries.

## 2.10.1 — 2026-10-04

- window.PlexusDiagram lists boards on a page, boards that show a block, and the cards and views on a board. It can open a card or a saved view, add one card, and return a small PNG of a board. Opening and the picture do not write. Adding a card writes that one block.
- A block ref of a Roam Plexus region shows the caption, a crop, Open drawing, and Open in sidebar. Open drawing uses Roam Plexus. If Roam Plexus is missing, the card is an ordinary block ref. The command palette stays two entries.

## 2.9.6 — 2026-10-04

- An image card shows a small region count when it has regions. The card menu lists them: Go, Copy ref, Rename, and Delete. Rename changes only the caption. Delete asks when another block still references the region, and can open those mentions. Badges off hides the count. The command palette stays two entries.

## 2.9.5 — 2026-10-04

- Hover an image crop for a larger preview, the picture dimmed and the region lit. Click opens that image on its board, zoomed to the region, or scrolls the outline to the image and pulses the region. Shift-click opens the board in the sidebar. An inline view draws a small map. Hover enlarges it. Click opens the board at that view and pulses the highlighted cards. Shift-click opens the board in the sidebar. Neither click writes to the graph.

## 2.9.4 — 2026-10-04

- On an image block, the block menu item Plexus: Mark image region lets you drag a rectangle. Confirm stores the region under the image, copies a block ref, and toasts. Escape writes nothing. A plexus-region image button in the outline, a block ref, an embed, the sidebar, and linked references draws the crop at most 160px tall, with a 1px border and no shadow, and hides that button. A Roam Plexus region such as a rectangle is left alone. The command palette does not gain an entry.

## 2.9.3 — 2026-10-04

- On an image card, Mark region lets you drag a rectangle on the picture and add a short caption. Confirm stores that region under the image, copies a block ref, and toasts that it copied. The first undo removes the region. The next undo removes the empty container. The card stays put, and the image viewer does not open. The command palette stays two entries.

## 2.9.2 — 2026-10-04

- Save view, in More or with Shift+V, writes the current camera as one view block at the end of the board. A selection can save its own view from the context bar. The Boards tab lists those views, each with a 96px outline map. Go puts the camera back and writes nothing. Delete removes the view block, and undo puts that row back. The command palette stays two entries.

## 2.9.1 — 2026-10-04

- A new card is placed before the Connections list, snapshots, and a region container, so those stay at the end of the block. The library card count skips a region container the same way it skips Connections. Leaving a new empty card that only holds a region container no longer deletes that card.

## 2.9.0 — 2026-10-04

- A region container `{{[[plexus-regions]]}}` and its `{{[[plexus-region]]}}` children stay off the board. They are not cards. A card's child badge does not count them. Image regions and saved views can be stored in that shape. A Roam Plexus region is recognized and left as theirs. Nothing is drawn yet.

## 2.8.0 — 2026-10-04

- Better Tasks and the Task tool start off. Settings, Integrations, has four controls: Better Tasks integration, Task tool, Task chips, and Default project for new tasks. With both switches off, the dock has no Task button, K does nothing, and the ? sheet does not list K. A Task tool you already saved stays on. Turning Better Tasks on draws the light checkbox and the chips, and asks Better Tasks for attributes once. Turning it off puts Roam's own checkbox back. Opening, panning, and clicking a board does not call Better Tasks while the integration is off.
- A card whose text has #bg-blue or #[[bg-blue]] takes that colour on the board when the colour highlighter's variables are on the page, in light and in dark. #c:red still colours bold text inside the card, and Plexus does not paint over it. A fill you set in the picker wins; clearing that fill brings the tag colour back. With no highlighter variables, named colours use a fixed palette and the tag stays visible in the card.
- The colour picker's gear, Write as highlighter tag, is saved on that board. In that mode a named colour writes one #[[bg-name]] into the block and clears the card's fill. One undo restores the text and the fill together. Hex, darker, and lighter still change only the fill.
- A key pressed outside the board no longer switches the tool or adds a card, while nothing on the board is selected. A selected card still receives the board's keys.
- A card more than one screen outside the view keeps its size and skips layout. The card you are editing stays fully drawn. A card that stays outside the view for 10 seconds drops its live Roam body and draws it again when it comes back.


## 2.7.1 — 2026-10-04

- Dropping a repeating task on Done in the Kanban view now makes the next occurrence, the same as ticking its checkbox. Before, only a real checkbox click did, because Better Tasks starts the next occurrence from its own checkbox. The task is now finished through that same checkbox, out of sight, so you get the completed date and the next task together.
- Popovers stay clear of the board's own controls. The task chip popovers, the children peek, the Background and tag popovers, the card colour picker and the right-click menu move aside or flip instead of opening under the dock, the top bar, the rail, the minimap or the Properties panel. When there is no room, they shrink and scroll.
- Task cards are readable when you zoom out. At the map zoom the check box is at least 20 pixels on screen, with the due date under the title (teal today, red overdue). Zoomed far out, a task is one clear box: empty, checked or crossed, in the same colours.
- The pill that shows a scrolled-out block arrow ("↓ the block's first words") stays inside its card. It is cut to the card's width less 16 pixels with an ellipsis and keeps the same size on screen at any zoom.
- A board with many tasks no longer uses up Better Tasks' limit of 100 decorated checkboxes. A task card now draws a light checkbox of its own instead of a real Roam block, so a 40-task board added 40 real checkboxes before and adds none now, and Better Tasks keeps decorating the rest of the page. Clicking the box still completes the task through Better Tasks.
- Checked for a freeze when the bench is run back to back with a task board open: five runs and five load-and-unload cycles did not reproduce it.

## 2.7.0 — 2026-10-03

- Task cards. A card whose block is a Roam TODO now looks like a task: Roam's own checkbox, the title, and a row of chips under it for the due date, project, priority, repeat, status, waiting-for and GTD. Today's due date has a teal border, an overdue task a red one, a done task is dimmed and struck through, and a cancelled one is struck through. Better Tasks' own pills are hidden inside the card so the chips are not doubled. At map zoom a task shows a check box, its title and its due date; zoomed far out it is a single check box.
- New Task tool. Press K, or pick it in the dock or the canvas menu, then click the board: a TODO card appears and opens for typing. A task left with no text disappears when you click away, like an empty card. Cmd+Z right after makes one undo step. The card menu has Make task for a plain note.
- Change a task from its chips. Click the due date, project, priority or repeat chip and pick from a small popover (today, tomorrow, next week or any date; a project from Better Tasks' list; low, medium or high; a repeat rule). The change is made by Better Tasks itself, so the attribute blocks keep their uid and Plexus still never writes a `BT_attr` block. Cmd+Z after a chip change is Roam's undo, not the board's. Without Better Tasks the tool makes a plain TODO card and the chips are read-only.
- Finishing a task works the way it does in Roam. Tick the checkbox on the card and Better Tasks writes the completed date and, for a repeating task, the next occurrence on its daily or project page. A toast tells you the date and offers Add to board. Dropping a card on Done in the Kanban view does the same through Better Tasks.
- Drag a task card onto a daily-page card (or a section named for a day) and its due date becomes that day, in the same attribute block. Hold Shift to move the card without changing the date.
- Better Tasks' attribute blocks and its Activity log no longer count as children: they are never rows, never in the outline or the peek, and never a "▸ N" badge. Renamed attributes are read from Better Tasks.
- Three new settings: Task tool (show it in the dock), Task chips (full, due only or none) and Default project for new tasks.

## 2.6.0 — 2026-10-03

- Editing a card no longer shrinks it. Opening a card or a sticky for editing used to let it collapse toward the height of one line, and its arrows came loose. The card now keeps its size for the whole edit, the editor fills it, and the text is no longer cut to one line when you start typing. Edges stay attached.
- Sticky notes are rebuilt to work like the RoamJS sticky notes, and they stay saved. Each one has a coloured header bar you drag, with a short title, a colour dot and a minimize button. The body is the live Roam block: click once and type, with tags, images, links and the slash menu. Drag a corner or edge to resize. Minimize folds a note to its header and remembers it. There is no close button; Delete or the menu removes a sticky and Cmd+Z brings it back.
- Page cards open faster. A card now shows all its rows as plain text at once, then turns the rows you can see into live Roam blocks a few at a time. Rows scrolled out of view, and heavy rows such as charts, embeds and images, wait until they are on screen. A page you pulled once is reused while the card is open. A 146-row page card used to block for about 150 ms while it drew; now it paints in about 20 ms.
- Arrows to blocks now stay on their block. When a chart or an image above the target row loads late, or a row turns live, the card re-measures its rows and the arrow follows. Each linked row shows a small dot in its own arrow's colour, so two arrows into one card stay apart, and hovering one arrow lights only its row.
- New tooltips for the sticky header: drag, minimize or expand, and the colour dot.

## 2.5.0 — 2026-10-03

- The connection preview is cleaner. The target block is now a highlighted bar inside its page card, at the block's real place in the page, with its text cut to the card's width, and the arrow runs into the bar with a head like the one on the board. Nothing spills over a neighbouring card any more.
- The preview opens where it never covers the chip or the block line it belongs to: under it, else above, else beside it, shrinking and scrolling inside when the window is small. It follows the chip while you scroll or resize and closes when the chip leaves the screen.
- Roam's breadcrumb above a connection block (in linked references and when you zoom into the block) now opens the same preview on a plain click, because Roam's own link there only led to "Board › Connections". A small ▦ marks it. Shift-click, Cmd-click and Ctrl-click still do what Roam does. Unloading removes the marks and the listeners.
- Resize grips, connection dots and arrow-end handles keep the same size on screen at every zoom, so they are easy to grab on a zoomed-out board and no longer huge when zoomed in.
- Light mode was checked on every new surface. Fixed: the connection chip could run past the edge of its block, and its teal was too pale on white.

## 2.4.0 — 2026-10-03

- The Add and Info panel now opens to the left of the control rail instead of covering it. The minimap steps left of an open panel. The rail keeps one fixed width, so the version badge no longer pushes it wider.
- An arrow that ends on a block now visibly points at it. The line continues into the page card and its head stops beside the row's text. The row keeps a mark in the arrow's color (a left rule and a light tint; in the dark theme a border only, no fill). Hover the arrow and the row lights up; hover the row and the arrow thickens and a tooltip names the other card and the label. When the row has scrolled out of view, the arrow ends in a pill at the card edge with an arrow and the block's first words; click it to scroll the row back.
- Connections now show up where Roam draws them. Under every connection block in the outline, the sidebar or a block's linked references, a small chip reads "A —label→ B · on Board" and names the block when the arrow ends on one. Click the chip to see a preview: a map of the two cards with the arrow and the target row, plus Open on board and Open in sidebar. Open on board opens the page, enters a nested board if needed, and selects the connection. Nothing is written, and unloading removes every chip.
- The card's hover toolbar no longer disappears on the way to it. It waits 400 ms after the pointer leaves the card, so you can reach it and open its color picker. Moving to a different card switches the toolbar at once with no flicker. Escape, panning and zooming hide it immediately.
- With the Hand tool you can now resize: a press on a resize grip resizes, anything else pans, and Space-drag still pans over grips. Page cards have a wider grip band on the right and bottom edges and a larger corner that sits above the scrollbar. The grips show when you hover a card in hand mode.

## 2.3.0 — 2026-10-03

- Board rows in page cards. A page card for a page that holds a board shows that board as a small map with its title and item count, not a grey box. After four maps on one card, the rest are one-line chips. The row for the board you are looking at says "this board". Click opens the board; Shift-click opens it in the right sidebar.
- A row that Roam cannot render inside a card, such as an empty `{{[[roam/render]]}}`, now shows its raw text, muted, instead of "Failed to render". This also ends the Roam console errors the old page-card row caused.
- Hover tooltips. Every control on the board bar, the dock, the rail, the card toolbar and the Properties panel shows its name, its shortcut and a one-line description after a short hover. Keyboard focus shows it at once. The tip sits below the board bar, above the dock, left of the rail, and stays inside the board. Settings, Hover tooltips, turns them off and hands the text back to the browser. Tooltip delay is instant, 350 ms or 800 ms.
- A tooltip no longer stays on screen after the control it described is removed.
- Ref cards and image cards show readable titles everywhere: Table, Kanban, Graph, Timeline, Gallery and Find use the first line of the referenced block or the image's alt text, never `((uid))` or a blank. Find matches the text a ref card shows.
- Graph view draws a line for every connection, fits all cards inside its window and no longer scrolls them out of sight.
- The end handles of a short arrow with a label can be grabbed. The label steps aside while the arrow is selected.
- Gallery captions show the image's alt text, or nothing. They never show raw markdown.
- The Escape that closes Search, a menu, or Gallery, Timeline and Graph no longer also leaves fullscreen.
- Present mode hides the board bar, dock, Properties, rail, minimap and side panel, and brings them back on exit.
- Shift-click only extends the selection. It no longer opens the Info panel.
- Gallery, Timeline and Graph, the board bar and the Properties pill are opaque now, so nothing shows through. A collapsed Properties pill is only as wide as its label.
- Section titles in the zoomed-out overview may run wider than a small frame before they are cut off.
- Gallery, Timeline and Graph are also under More, Views, and under Views in the canvas menu. The template entry is now "Timeline template". An empty Timeline says that a date attribute or a daily-page reference makes a card dated.
- The thin dotted curves that run across a board between cards are graph links, drawn for every shared page reference or attribute. They are not a stray line. Links, in the board bar or the L key, switches them off or to attributes only.

## 2.2.0 — 2026-10-03

- Board bar and tool dock. The top bar is now the board bar: breadcrumbs, Add, Info, links, views, background, present and More. The nine tools moved into a floating dock along the bottom. Settings, Toolbar layout, brings back the 2.1 look (Classic) or hides the top bar until the pointer nears the top edge (Dock only).
- Dock settings: position (bottom, left or top), shape (pill or strip), tool names under the icons, and button size. A board can set its own dock position from the More menu, Dock position for this board; opening a board still writes nothing.
- The active tool slides a highlight behind it. A locked tool (double-click) shows a padlock. In dark mode the active tool is a border and a dot, so it stays visible without a fill.
- Dock options. With Card, Sticky, Section or Shape active, the dock shows that tool's colors, the block or card look, or the shape kinds. With nothing selected, a pick styles the next item you create with that tool and is forgotten when the board closes; with cards selected, it restyles them as before. One undo reverses it.
- The last breadcrumb carries the board's own color, and the bar's bottom edge takes the same tone.
- Overview zoom keeps Select, Hand and Board in the dock. A board narrower than 560 px gets smaller buttons and no options. A left dock no longer sits on the Properties panel.
- The active and locked tool styles in the top bar lost to Roam's own button rules in dark mode. They hold now.

## 2.1.0 — 2026-10-03

- Enter in a card adds a line to the card's block, like a node in a native Roam diagram. Settings, Cards, "Enter in a card" set to Child brings back the old behavior of making a child block.
- An empty white panel with a Close button no longer covers boards.
- Pasting one image into a card inserted it twice. It now inserts once.
- Dragging an image onto a card that is being edited works. Dropping an image on a card adds it after the card's text instead of replacing the text.
- Whole-page cards: a page card shows the page title as a header and the whole outline, scrolls inside the card, and edits where you click. Add page… in the canvas menu adds a page by search. Dropping a page from the left sidebar makes a page card.
- Arrows to a single block. Drag an arrow end over a page card and the row under the pointer lights up; dropping there connects to that block with a real `((ref))`, so it shows in Roam's backlinks. Dropping on the title connects to the page. Ends follow their row as the card scrolls and clamp to the edge with a marker when the row is out of view. A selected arrow has end handles to re-aim it, and the arrow menu has Connect to the page instead.
- Card children. A note, block or ref card shows only its own block. A ▸ N badge opens the children as an editable outline inside the card, remembered per card, and hovering the badge peeks at them. Spread children as cards makes one card per child with an arrow back.
- Note: note and ref cards now show only their own block until the badge is opened.
- A selected arrow's end handle could only be grabbed on the half outside the card it ends on. The whole handle now grabs.

## 2.0.0 — 2026-10-03

- Card editing, outline navigation, templates, the table, snapshots, and the graph tools that landed after 1.3.0.
- Gallery, timeline, and a read-only graph of the board. A section can lay cards out by date. Connections can bend or route around cards. Present shows a section's first child as notes, plus a laser and a pen that are dropped on exit.
- A diagram in the right sidebar stays a gap until that window is on screen. Opening the sidebar parks the boards on the page.
- A 300-card board shows its first shells in about 1 second and finishes the rest over the following frames. Detail and overview pan hold 60 fps. Zooming across the detail threshold is about 57 to 59 fps, and that switch no longer produces a long task.
- The same board in two Roam windows kept the same 6 cards and 4 connections across 30 moves.

## 1.3.0 — 2026-10-01

- Native parity on an enhanced board: plain block cards, a node hover toolbar, a right-hand control rail, a properties panel, PNG export, outline in the sidebar, boards in the sidebar, edge styles, native embeds, style import on Enhance, per-card expand, minimap drag, keyboard parity, and Edit Block.

## 1.2.0 — 2026-09-29

Fixes from the second round of testing on 1.1.0:

- **Zoomed-out cards stay inside their box.** Map view is a clean title-only tile: three-line clamp, font capped by the tile height, nothing spills below the card. Ref titles are cut at 120 characters and header text at 160. The level of detail now switches while you zoom (with hysteresis, one class toggle), not only when the gesture ends. A third tier below 20% shows section titles only.
- **Nested board thumbnails are real thumbnails.** A padded frame with mini cards (border, fill, title), sections as tinted frames, connections, and an "Empty board" state, instead of one white box.
- **Sections auto-fit.** A card moved, resized, created, or pasted past a section edge grows the section to contain it (24 px padding), live during the drag and saved as one undo step. It cascades through nested sections, never shrinks by itself, and can be turned off per section or with the `auto-fit-sections` setting.
- **Board backgrounds.** Dots, lines, grid, and plain patterns and paper or ten palette tones, chosen per board from the Background button (stored in the board block's props) with a default in Settings.

Added:

- **Right-click menus** for the board, cards, sections, text, connections, multi-selection, and the More menu.
- **Duplicate and clipboard.** Alt+drag and Cmd+D duplicate (Alt+Shift makes `((ref))` cards); copy and paste as refs or as copies, across boards; pasted text and images become cards. Send to board, Boards tab (every board in the graph), Outline tab.
- **Keyboard.** Tab and Shift+Tab step through the outline, F focus mode, Q quick look, P presentation, M mind map from a card's child blocks, Cmd/Ctrl+Alt+Enter fold, double-click a bottom or corner grip to fit or reset height. Arrow keys nudge the selection 1 px (Shift for 10 px); Alt+Arrow selects the nearest card in that direction (Alt+Shift adds), as in Heptabase.
- **Layout tools.** Tidy (row, column, grid, outline order), same size, fit height, reset size, fit section, fold all, optional space-out after a move, "Back to content" button.
- **Pin.** Pinned items do not move, resize, or delete.
- **Card badges.** References, boards, and open and done TODO counts, read from Roam (never written); a `((ref))` to a board renders its thumbnail; journal cards for today and this week.
- **Export.** Export board as SVG and Copy board as text (commands and board menu).
- **Review fixes.** Cut and paste now moves a note, text or section (the clipboard carries a snapshot; before, the paste was a dead `((ref))`). The Open button, double-click and Enter open a whiteboard-shortcut card. Settings changes reach open boards' sessions live. A pinned section is never grown by auto-fit. Fit height can shrink a card. Fit / Reset size / Same size never leave a card outside its section. A pinned card no longer pushes other cards in space-out. Escape closes the Background popover first. Right-clicking a ref, tag, link or image inside a card keeps Roam's or the browser's menu. Tab is only taken while the board itself has focus. A tall menu scrolls inside a small board. Thumbnails title `((ref))` and image cards. The section grows live while you type in a card at its edge. Card badge queries run in idle slots and are cached for two minutes.
- New settings: default board tone, map view threshold, auto-fit sections, space out cards, show card badges; grid accepts `grid`. API and build: see `docs/api-plexus-1.0.md` ("1.2 additions") and `docs/spec-plexus-1.2.md`; `src/css/*.css` is appended to the bundle.

Fixed after live testing in Roam Desktop:

- **One Cmd+Z per operation.** Duplicate, Alt+drag, mind map, Tidy, and a drag that grows a section each took one Cmd+Z per block written; the Undo toast button undid one block. Writes of a transaction are now grouped, and Undo and Redo step over the whole group.
- Map-view cards clamp to exactly three lines (no fourth-line sliver, no ellipsis in the middle of a tall card); section titles show an ellipsis; far zoom-out no longer paints a dot moire; colored cards read at overview zoom; whiteboard-shortcut cards keep their thumbnail at map zoom.
- Ctrl-wheel zoom and paste use the board's current position after the Roam page scrolls (they were off by the scroll distance).
- Pasted images are `![](url)`, not `![](![](url))`.
- The section preview no longer snaps back while you type in a card at its edge.
- Fit keeps content below the toolbar and left of an open panel (Outline click fits the visible area); the context bar no longer covers the toolbar or the panel; double-click on the middle of a card's bottom edge fits its height.
- Mind map from a card that already has child cards on the board lays the rest out around them, and says when the 24-branch cap left nodes out. Add this week no longer stacks a card on an existing one. Duplicating a section says "section".
- The OS dark-mode hint no longer darkens a board on a light Roam theme.
- **Typing in a card: Enter no longer drops you out of the card.** Root cause: the card editor stopped the mouseup that Roam uses to end its block drag-select, so a new block created under the resting pointer turned the edit into a block selection. Mouseup now passes through.
- **Undo limits.** Roam keeps only the last 50 changes, so one Cmd+Z sequence can undo an operation only if it fits. Mind maps cap at 24 branches ("Mind map: 24 of 45 branches (cap)") and bulk adds (large pastes, multi-drops, Add all) at 45 cards ("Added 45 of N (Roam undo holds 50 changes)").

## 1.1.0 — 2026-09-29

From the first round of testing on 1.0.0:

- **Cards show their content.** Note and block-reference cards render the whole block (and its children) instead of a truncated first line over an empty body. A long single-line `((ref))` card is readable again.
- **Drag blocks in from Roam.** Dragging a bullet from the outline or the right sidebar onto a board adds it as a `((ref))` card (a page becomes a `[[page]]` card). Multi-block drags stack. The source block is never moved.
- **Typing in a card.** Enter adds lines inside the card and keeps the caret there; if Roam drops focus while it moves between blocks, the editor takes it back. The card header no longer repeats and lags behind what you type, and text items keep their heading size while editing.
- **Nested boards (Heptabase sub-whiteboards).** New Board tool (W): click or drag to add a board card, or select cards and choose **Move into new board**. Board cards show a mini map, item count, and a name field. Double-click or Open goes into the board in place with a `Parent › Child` breadcrumb; click a crumb or press Esc to go back up. Drag a card onto a board card to move it inside (with Undo). Boards opened from their own page get crumbs for their parent boards.
- **Collapsed board blocks.** The board block is collapsed once so Roam does not list its cards as bullets under an inline board; expand the bullet to see them. Turn it off with **Collapse board blocks in the outline**. A nested board no longer opens a second overlay from an expanded outline.
- Import and Restore keep a nested board's marker; a board deleted while open closes cleanly (a nested one pops to its parent).

## 1.0.0 — 2026-09-28

Rewrite. The 0.6 canvas (one 2,200-line closure) is replaced by a model / host / session / view split with 204 unit tests and a live CDP gate on Roam Desktop.

- **Everything is a Roam object.** Card layout lives in each block's `:block/props` (`plexus` key), not on `[[plexus-diagram/metadata]]`. Sections are parent blocks of their cards. Connections are blocks under a collapsed **Connections** child that read `[[A]] → label → [[B]]`, so both ends get a backlink and notes live as children.
- **Graph links.** References and attributes that already exist between cards are drawn as dashed arrows colored by relation (`causes`, `Detected by`, `mentions`). **Write to graph** turns a labelled connection into `label:: [[B]]` on the source.
- **Heptabase features.** 10 colors for cards, sections, text, and connections; sections drawn by drag or Cmd+G around a selection, with titles above the frame; ports on every edge; curve / straight / elbow routes, direction, dash, weight; selection box, alignment guides, align / distribute; text headings; minimap; board search; Add panel with Search and Related; card editing with Roam's own editor (page cards open the whole page); zoomed-out map view with readable titles.
- **Fast by construction.** Pan and zoom move one transform (p95 frame 4.5 ms on a 120-card board, no renders, no writes). Only on-screen cards render content; zoomed out, cards show titles only. Opening a board writes nothing; the viewport is per device.
- **Fixed from 0.6.4:** Section tool made two frames per drag and one per click; sections did not hold cards and had no color; the connection inspector covered the connection; text typed into a new card was lost; the sync indicator went pending on pan and zoom; diagrams on normal (non-daily) pages were never discovered; `[[links]]` inside cards did not open; keyboard shortcuts were swallowed by the diagram block.
- **Migration.** Boards enhanced with 0.6 upgrade once on first open (positions, colors, sections with their cards, connections with labels and styles). Native diagrams import on **Enhance** (positions, groups as sections, edges as connections). Diagrams you never enhance are never written.
- Commands: Enhance this diagram, New whiteboard here, Restore native diagram, Fullscreen this diagram.

## 0.6.4 — 2026-09-05

- **Inspector Comment** — converts the edge label to native Roam comments (one-way → target, two-way → both) then clears the pill.

## 0.6.3 — 2026-09-05

- **Idle card children** — after click-away, idle cards `renderBlock` the card uid so child bullets stay visible; deep pull includes nested `:block/children`; empty placeholder only when string is blank and there are no children.
- **Board background** — toolbar cycles Dots / Lines / Solid (`grid-style` persisted).

## 0.6.2 — 2026-09-05

- **Connect hit-test** — targets resolve from the painted card rects (`getBoundingClientRect`, 12px handle inflate) before `elementsFromPoint` and world-rect math, and the card hovered on the last pointermove is the fallback for a captured pointerup.
- **Rubber-band** — the edge and temp-wire SVGs cover content ∪ viewport (2000px pad) so the dashed wire paints across a panned board.
- **No junk cards** — a click-click that misses a card cancels the arm; only a real drag onto empty board creates a linked card.
- **Version badge** — the toolbar stamps the package version, not Roam's `DEV` developer-extension version.

## 0.6.1 — 2026-09-05

- **Connect hit-test** — when Electron's `elementsFromPoint` misses cards under `.pxd-world`, resolve targets from world-space node rects (12px handle inflate). Click-click arms and drag-to-card both work.
- **Delete cards** — Delete/Backspace on a selected card removes it from the diagram (adapter + metadata), not just edges.
- **Scratch children** — `blankScratch` deletes scratch-host children so a new card editor never inherits the previous card's bullet tree.

## 0.6.0 — 2026-09-05

- **Visible arrows** — connector stroke and marker fill are resolved colors, not `var()` in SVG attributes. Marker ids are unique per canvas. Heads scale with zoom (`clamp(10 / zoom, 6, 24)`).
- **Ports** — drag from a card handle stores `from::` / `to::` (`auto|top|right|bottom|left`). Click-click and connect-to-empty still work.
- **Per-edge direction** — `direction::` `oneWay|twoWay|none` on `edge A->B`. Global Arrowheads is the default for new edges only.
- **Inspector** — click a line for a floating cluster: direction, Flip (disabled if the reverse exists), Route, Label, color, Delete. Mutations `await flushLayout()`.
- **Schema** — optional `from::` `to::` `direction::` `color::` children under the existing edge row. `[[plexus-diagram/metadata]]` only. No `:diagram/*` / `:harc/*`.

## 0.5.0 — 2026-08-29

- **Connect two-click + temp wire** — Connect stays on after an edge. Click-click or drag; the rubber-band lives on `.pxd-edges-temp` above the cards and follows the cursor immediately. Handles are a 12px disc with a larger hit target.
- **In-place nested boards** — opening a nested diagram does not call `openBlock` / change the hash. The parent session stays loaded; crumbs sit on the toolbar and Esc pops one level.
- **Section and card color** — toolbar swatches (eight Blueprint-ish ids plus default) write `color::` on nodes and sections. Dark mode uses the border as the signal.
- **Section click-rename** — a single click on the section title starts rename; pointerdown on the label does not drag the frame.
- **Review pack** — session swap flushes the outgoing board then cancels persist timers; unused parent pull-watches stop; Esc nest-pop only when the overlay owns the pointer; connect-to-empty rolls back a failed edge persist.

## 0.4.2 — 2026-08-28

- **Svy Beam caret** — overlay inputs use native `caret-color` and `cursor: text` (higher specificity than Beam's custom hotspot cursor). `focus({ preventScroll: true })` plus a capture-phase guard stop Roam from scrolling the outline copy of an editing card into view.
- **Right sidebar inset** — fullscreen also ResizeObserves the right sidebar and re-places on the next two animation frames after the article class changes. When the article's right edge is within 8px of the viewport, the overlay `right` inset is 0.
- **Library portal** — the drawer mounts on `document.body` (fixed, 320px, 14px) so it is not scaled by `.pxd-world`. Items are opaque `#f5f8fa` / `#182026`. Empty search hides `roam/js/` and `roam/css` pages.
- **Nested crumbs** — opening a nested board pushes the parent onto a crumb stack (`Parent › Current`). Clicking a crumb opens that block (or page). Nested cards show the parsed name; unnamed boards get an inline "Name this board…" field.
- **Connect to empty** — dragging a handle onto empty board creates a card at the drop point, links it, and enters edit (Heptabase pull-from-port). Handles are 14px. An existing edge is kept if you connect the same pair again.
- **Review pack** — nested open passes parent uid explicitly; nest stack truncates on multi-level back; drop parsing no longer treats incidental 9-char tokens as block refs; connect failures do not leave dangling edges; nested name timers clear on repaint and dispose.

## 0.4.1 — 2026-08-28

- **Pending-changes patch** — layout persist no longer delete-all/recreates the metadata tree. Existing diagram blocks are patched in place: only changed `pos::` / `size::` / `color::` / edge / section rows are written, identical strings are skipped, and gone ids are the only deletes. Viewport persist is still the one-line `setViewport` path.
- **Article-pane fullscreen** — fullscreen follows `.rm-article-wrapper` (below the topbar, inset with the left sidebar) instead of `sidebar.right`. ResizeObserver on the article and sidebar plus a class MutationObserver re-place the overlay when the sidebar opens or closes. Drop `[[page]]` / block uid from the sidebar onto the board to add a card.
- **Visible sections** — sections use a 2px solid border, a light blue fill, `pointer-events: auto`, a default "Section" label, drag, corner resize, and double-click rename.
- **Opaque library** — the drawer sets its own `#ffffff` / `#1c2127` background so it stays readable when mounted outside `.pxd-root`. Blank titles and `roam/js/` pages are hidden until you search.
- **Nested overlay** — adding or opening a nested `{{[[diagram]]}}` card registers it as enhanced and opens our overlay fullscreen, not native Empty Roam Diagram. Nested cards show "Nested diagram" instead of the raw macro. Nested open no longer waits on the parent canvas.
- **Connect hit-testing** — `cardFromPoint` walks `elementsFromPoint` and ignores edge-hit strokes; temp edges are `pointer-events: none`; connect-tool handles stay visible.

## 0.4.0 — 2026-08-28

- **Fullscreen vs breadcrumbs** — fullscreen hides `#roam-breadcrumbs-panel` / `.breadcrumbs-content` only while `body.pxd-has-fullscreen`. The overlay sits below the remaining topbar and to the right of the left sidebar (article fill, not the whole window). Resize recomputes the inset. Inline boards leave breadcrumbs alone.
- **Scratch-host card editor** — double-click no longer `renderBlock`s the card uid (the hidden native diagram still owns it). Edit mounts on a `pxd:scratch` child of `[[plexus-diagram/metadata]]`, hydrates until MutationObserver-quiet, then a trusted mousedown/mouseup/click. Commit pulls the scratch string onto the card; empty pulls never overwrite known text.
- **Connection notes** — labels live on the connector (`label::` under `edge A->B`), not as extra cards. Double-click the line or click the midpoint pill. `show-edge-labels` defaults on.
- **Commands** — palette and slash keep Enhance, Restore, and Fullscreen only. Toolbar is a single nowrap row. `V` / `C` / `N` / `F` when the overlay owns the pointer.
- **Sync silence on open** — remounting an already-enhanced diagram no longer rewrites `[[plexus-diagram/metadata]]` or `:rf-diagram` viewport props when the stored snapshot already matches.
- **Viewport-only persist** — pan/zoom/fit writes only the `viewport::` metadata line; node/edge/section children are left intact.
- **Dirty flags** — initial fit, fullscreen resize, and dispose no longer schedule Roam writes; persist runs only after real user gestures (pan, zoom, drag, Fit, etc.).

## 0.3.2 — 2026-08-28

Double-clicking a card no longer blanks its text: `setBlockFocusAndSelection` was focusing the outline copy of the same uid (Roam then cleared the overlay mount), and a same-tick `focusout` committed an empty pull. Overlay editors now keep a text fallback until `renderBlock` hydrates, ignore focusout for 1s, and refuse to commit an empty pull over known text. Fullscreen sits below `.rm-topbar` so RoamJS breadcrumbs stay clickable and the Plexus toolbar is not hidden under it.

## 0.3.1 — 2026-08-28

House / daily-tab navigation left a `position:fixed` overlay covering the daily notes. Native Maximize unmounts on route change; our mount often survives because the diagram block is still in the outline. `hashchange` / `popstate` now exit fullscreen, drop `--zoomed`, and restore the inline height whenever the open page uid is no longer the diagram. The 250ms reconcile does not do this, so a Fullscreen click on an inline embed is not immediately undone.

## 0.3.0 — 2026-08-28

Canvas rewrite: the board is usable. Imported native React Flow nodes (165×83 on the live graph) are floored to real cards (min 240×140, default 280×160), and a viewport that paints any card under 140px, has zoom below 0.7, or shows no card at all is rejected and replaced by a fit once the root has a size (single card fits at zoom 1.5, centred; fitted viewport persisted once). Pan, wheel zoom, card drag and corner resize touch only CSS (`.pxd-world` transform, one card's box, the edges hanging off it) — no `innerHTML` rebuild, no Roam write per pixel; viewport/layout persist on pointer-up and wheel-end with a 150 ms debounce, serialized through one queue per session. Cards render with `renderString`; double-click swaps in the native block editor (`renderBlock`) and blur/Esc commits it back, so Roam chrome no longer paints into every card. `render()` reconciles card elements by uid, so a pull during editing never tears down the caret. Drag from a card's connect dots (or any card with the Connect tool) onto another card to link. Double-click empty board adds a card at that point; Card/Nested tool clicks still add. A hint pill explains pan/add/fullscreen on boards with ≤1 card until the first pointer down. Zoomed diagram pages open in fullscreen (`fullscreen-on-zoom`, default on; inline embeds stay inline). Grid lives outside the world and tracks pan/zoom; a live minimap replaces the empty box; toolbar buttons are grouped, high-contrast, with a zoom readout. Dark mode: card and toolbar backgrounds from `--bc-main` / `--bc-menu`, 1px visible borders, 2px `--cl-blue` ring for selection — no tinted fills. `applyPull` keeps in-memory positions, sizes, edges, sections, and viewport (a pull only refreshes content), so a debounced persist can no longer be undone by a concurrent add.

## 0.2.1 — 2026-08-27

Fix dead board on zoomed block pages. Navigating to `#/app/<graph>/page/<uid>` destroys the overlay DOM and the MutationObserver never remounted it. A reconcile pass (hashchange/popstate + 250ms interval) now prunes detached views, finds the native canvas — via the dated `block-input-…-body-outline-MM-DD-YYYY-<uid>` suffix or the location hash when ancestors carry no `data-uid` — and remounts the overlay. The pre-paint guard uses `display: none` (React Flow nodes punch through `visibility: hidden` by re-setting `visibility: visible` on themselves) and also hides the native `.rm-diagram-title-panel` and `.react-flow` chrome. Zoomed mounts fill the article (`pxd-mount--zoomed`). Every mount is stamped `data-diagram-uid` and remounts are idempotent per uid.

## 0.2.0 — 2026-08-27

Heptabase-usable overlay: full-bleed board sizing from native diagram (min 560px), horizontal labeled toolbar with zoom/fit/**Fullscreen** (Esc exits; covers the window like native Maximize), empty-canvas pan and cursor-anchored wheel zoom, Roam bullet/ref-count chrome hidden on cards, searchable library drawer that toggles without covering the board, and card titles off by default.

## 0.1.4 — 2026-08-27

Slash/command Enhance was a no-op: typing `/enh` puts the diagram block in edit mode, which unmounts `.rm-diagram`. The command now remembers the uid and waits for the native canvas to remount before overlaying.

## 0.1.3 — 2026-08-27

Slash commands use the same labels as the command palette (Roam Grid pattern), so `/enh` lists **Plexus Diagram: Enhance this diagram**.

## 0.1.2 — 2026-08-27

Metadata writes now generate UIDs before `block.create` / `page.create`. Live roamAlphaAPI returns `undefined` from those calls, so the first enhance was dropping `schema-version::`, `enhanced::`, and node/edge lines. Nested-diagram open uses `roamAlphaAPI.ui.mainWindow.openBlock`.

## 0.1.1 — 2026-08-27

Live-wire fixes against roamAlphaAPI (CDP, Svy graph):

- Fix native hide inversion: `.pxd-native-hidden` now sets `display: none`; pending state uses visibility
- Use EDN string pull pattern for `data.pull`; strip keyword colons from pull results
- Generate child block UIDs via `util.generateUID()`; default create order `"last"`
- Viewport writes try `roamAlphaAPI.updateBlock` before `data.block.update`
- Register slash/context commands via `addCommand`/`removeCommand` with live callback shapes
- Auto-enhance and focus checks pull `[:block/string]` via `roamAlphaAPI.data.pull`
- Find native diagram hosts via `diagramElForUid` (id suffix, data-uid, block-ref)
- Library mounts as overlay drawer; queries `roamAlphaAPI.data.q`; filters daily pages by UID
- Card/Section toolbar tools place items at click position; library uses viewport center
- Default `restore-native-on-unload` to false; unload disposes sessions without deleting metadata

## 0.1.0 — 2026-08-27

Initial release of Plexus Diagram.

- Hide native `.rm-diagram` React Flow renderer for enhanced diagrams and mount a vanilla DOM/SVG canvas overlay
- Keep Roam diagram children as the canonical card store; persist layout on `[[plexus-diagram/metadata]]`
- Writable viewport via native `:rf-diagram` props; import native node positions when metadata is absent
- Heptabase-like toolbar, cards, connectors, sections, library sidebar, and fat settings panel
- Command palette, slash command, and block context menu integration
- GitHub Pages developer extension at https://svyk.github.io/plexus-diagram
