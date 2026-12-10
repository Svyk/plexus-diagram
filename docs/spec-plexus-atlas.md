# Plexus Diagrams: the Atlas (3.51)

Status: draft 4. Facts measured 2026-12-06 in Roam Desktop on Readwisenotes (261k blocks, 134 diagrams,
75 of them v2, nesting to depth 6, one page with 100) and Svy (121k blocks, 27 diagrams, 21 native with
shapes). Sources: `~/wo/pxd-atlas/research.out.md`, `~/wo/pxd-atlas/spec-review.out.md`, `~/wo/pxd-atlas/spec-recheck.out.md`, host
measurements in `~/wo/pxd-atlas/live/host-read-*.js`. File and line references are to 3.50.0
(`3fe75c03`).

## 1. What it is

One place that shows every diagram in the graph at a glance and opens any of them in one click.

- A **Plexus Diagrams** entry in Roam's left sidebar, after All Pages.
- Clicking it shows the **Atlas**: a zoomable map where every diagram is a thumbnail of its real layout.
- Diagrams made on daily pages sit under **year, then month**. Diagrams on other pages sit under their
  **page**; pages that share a namespace sit together. A diagram nested inside another board sits inside it.
- **Dragging** a thumbnail onto another moves the real Roam block under that board. Dragging onto a page
  moves the block to that page. One Undo.
- Clicking a thumbnail opens the board full screen. Back returns to the Atlas at the same spot. Every
  board's toolbar has an All diagrams button that opens the Atlas centred on that board.
- Two changes ride along: **every diagram is a Plexus board** becomes the default, and a command
  **converts every native Roam diagram** to a Plexus board.

Everything stays Roam native. The Atlas stores no layout of its own: groups come from where the diagram
block lives, so moving a block in the outline moves its thumbnail, and moving a thumbnail moves the block.

Reference: the Heptabase recording (`~/wo/pxd-atlas/shots/`): a sidebar "Whiteboard" entry, a tree list of
whiteboards, sub-whiteboards as cards with counts (`0 Cards, 4 Whiteboards`), a breadcrumb. The Atlas
replaces the tree list with a map of real thumbnails and keeps the counts.

## 2. The speed contract

Same philosophy as the 3.43 to 3.50 speed rounds and the `feel-instant` skill: measure the moment, pay
nothing while idle, paint from memory first, slice everything else, lock the numbers.

| Moment | Budget | How it is met |
|---|---|---|
| Closed and idle (after the one-time prewarm) | 0 timers, 0 rAF, 0 pull watches, 0 Roam reads, 0 observers. Listeners: click, keydown and pointerenter on the sidebar entry; the route handlers start code already has (`popstate`, `hashchange`, `src/feature.js:4884`) gain one branch each | The overlay is hidden with `display: none`; the entry check rides the existing `reconcile()` |
| Click to first paint, prewarmed | One frame. Script under 8 ms. No Roam read before the paint | Index in memory; overlay prebuilt; one canvas |
| Click to first paint, cold | The shell (toolbar, empty map) paints in the click's frame, script under 8 ms. Read 1 runs in the next task (15 ms on Readwisenotes), then tiles with captions paint, then thumbnails fill | Nothing is read inside the click |
| Any task while opening or open | Under 50 ms; every read slice under 12 ms | Reads are one board or six containers at a time inside a time-budget loop |
| Pan and zoom | Script under 4 ms a frame at 500 diagrams; 0 layout reads, 0 Roam reads | Redraw on demand in one rAF; level of detail by on-screen tile size; only visible tiles drawn |
| Search keystroke | Under 4 ms at 1,000 diagrams | Prepared lowercase keys, substring match |
| Open a board from a tile | The thumbnail grows to full screen at once and stays as the cover until the real board has painted | Section 5, Opening and coming back |
| Opening the Atlas | Writes nothing to the graph and nothing readable to disk | Reads only; index in memory only |
| Unload | 0 nodes, 0 listeners left | `lifecycle`; a test asserts it |

Measured facts behind the choices:

- **One canvas, not tiles.** Showing a prebuilt hidden overlay with one `<canvas>` and about 10 controls
  costs 1.3 ms style and layout, 2.0 ms with the first draw. The Chief of Staff pattern (build once,
  toggle `display`) with 300 tile elements costs 12.75 ms (worst 16.4) before any thumbnail is painted,
  because Roam's document carries 27,076 CSS rules. Chief of Staff's other habits are kept: no framework,
  built once and kept, fixed positioning, rAF-coalesced pointer work, never re-parent on open.
- **A frame of 40 visible tiles with 120 rects each** draws in 1.05 ms with `fillRect`/`strokeRect` and
  2.6 ms with `roundRect` (2x display).
- **No device cache.** The index read costs 15 ms on Readwisenotes and 2 ms on Svy (the string scan
  `listBoards` uses costs 285 ms and 122 ms). The index is rebuilt in memory each session and nothing is
  persisted, so the encrypted graph needs no special case.
- **Thumbnail reads are small when split in two.** Top-level items of one board: 0.2 ms median, 2.8 ms
  for the largest board (144 items); all 75 boards 20.5 ms in total. Section members and arrows, six
  containers a read: 0.7 to 3.9 ms. The one-read shape first drafted (two levels at once) costs 18 to
  58 ms on that largest board and cannot be sliced.
- `data.async.q` runs synchronously on the main thread; neither it nor `data.q` is used on the click path.

Budgets go into `tools/live/perf-budgets.json` under an `atlas` key and only go down. Kill switches in
the hidden `speed-flags` (`SPEED_FLAG_NAMES`, `defaultSpeedFlags()` in `src/settings.js`): `atlasPrewarm`,
`atlasMotion`.

## 3. Data: the index

`src/model/atlas-index.js` (pure) plus host reads in `src/host/roam.js`. Memory only.

### Entry

One entry per diagram block, enhanced or not:

| Field | Meaning |
|---|---|
| `uid` | The diagram block |
| `string`, `title` | Block string; `parseBoardTitle(string)`, empty when untitled |
| `kind` | `plexus` (`plexus.v === 2`) or `roam` (not v2). Once its thumbnail is read a `roam` entry becomes `native` (has Roam shapes or stored layout) or `empty` |
| `restored` | `plexus.native === true`: the user restored Roam's diagram on purpose |
| `follow` | The board follows a source (`plexus.follow`, or the string is `{{diagram ((uid))}}`) |
| `pageUid`, `pageTitle` | The page the block lives on (the end of its chain) |
| `day` | `YYYY-MM-DD` when the page is a daily page (`:log/id` present, or uid matches `^\d{2}-\d{2}-\d{4}$`; the two agree on every page of both graphs), else `null` |
| `parentUid`, `order` | The immediate Roam parent (block or page) and the block's `:block/order` |
| `ancestors` | Block uids from the page's top-level block down to the immediate parent, exact order |
| `orderPath` | `:block/order` of each ancestor and of the block itself, root first; compares outline position on a page |
| `parent` | uid of the nearest ancestor block that is a diagram (`isDiagramString`), else `null` |
| `root` | uid of the outermost ancestor block that is a diagram, else `null` |
| `created`, `edited` | `:create/time`, `:edit/time` (present on every diagram block in both graphs) |
| `mini` | The `boardPreview` model (`src/model/board.js:877`): `{ count, aspect, bounds, empty, rects: [{ x, y, w, h, type, kind, color, title }], edges: [{ x1, y1, x2, y2 }] }`, fractions of a padded frame at the tile's 5:3 aspect, at most 120 rects and 120 edges; `null` until read |
| `miniState` | `none`, `top` (top-level items only), `full` |
| `stamp` | Hash of the mini, to skip redraws |
| `cards`, `boards` | Number of top-level items in the board, set by the Top read and never overwritten by Members (`null` before Top); number of entries whose `parent` is this one |

Display name when `title` is empty: the first section title in the mini, else the first card title, else
`Untitled`; drawn dimmed. A daily diagram's caption always starts with its day.

### Read 1: membership (`host.listDiagramBlocks()`)

One `pull` on `[":node/title", "diagram"]`:

```clojure
[{(limit :block/_refs nil)
  [:block/uid :block/string :block/props :edit/time :create/time :block/order
   {:block/_children [:block/uid :block/string :block/order :node/title :log/id :page/edit-time :page/edit-nonce
                      {:block/_children ...}]}]}]
```

The page link's `:page/edit-time` and `:page/edit-nonce` move on every write to the page, a child made, moved or
deleted under a board included; the board block's own `:edit/time` does not move for those. A board whose page
stamp moved since the last Read 1 is marked stale, and Read 2 reads it again when it is visible (R7 A4).

15.2 ms median (21 worst) on Readwisenotes, 2.2 ms on Svy. Each row carries its exact chain of parents
up to the page (`:block/_children` comes back as a one-element array at every level; the last element
has `:node/title`). Rows are kept when `isDiagramString(string)`. The chain is walked with a visited set, and a
row whose chain does not end on a page is left out (Svy has 2,107 orphan blocks; none is a diagram). `:block/parents` is not used: Roam
returns it in entity-id order, not depth order (out of order on 65.9% of sampled blocks).

Diagrams with no `[[diagram]]` ref (a hand-typed `{{diagram}}`, a `{{diagram ((uid))}}` ref board; 5 of
134 on Readwisenotes, 0 of 27 on Svy) join the index two ways, both through one `pull_many` with the
row pattern above:

- `known()`: uids start code already knows are diagrams (mounted boards, `guardUids`, `virtualUids`,
  the `plexus-diagram:enhanced-uids:<graph>` cache, any diagram block start code has seen mount this
  session).
- On an unencrypted graph, one reconciliation scan after the prewarm through
  `roamAlphaAPI.data.backend.q` (`host.scanDiagramUids()`; measured 0.2 ms on the main thread, 836 ms
  in the background, 135 rows), kept in memory for the session. Not `src/host/query-backend.js`, which
  calls the synchronous `data.q`. On an encrypted graph there is no scan: such a diagram appears once it has been on screen. No main-thread string scan.

### Read 2: thumbnails

Two small reads per board, each inside the time-budget loop (below):

- **Top** (`host.pullBoardTop(uid)`), one board a call:

  ```clojure
  [:block/uid :block/string :block/props
   {(limit :block/children nil) [:block/uid :block/string :block/order :block/heading :block/props]}]
  ```

  Gives every top-level item, so the thumbnail's frames, cards and nested boards are complete and
  `cards` is exact. Sets `miniState: "top"`.
- **Members** (`host.pullBoardMembers(uids, { limit })`), at most six container uids a call:

  ```clojure
  [:block/uid {(limit :block/children 60) [:block/uid :block/string :block/order :block/props]}]
  ```

  for the board's sections (limit 60), in outline order, until the 120-rect budget is full, then its
  Connections container (limit 120). When Top alone fills the 120 rects, Members is skipped and the
  board is `full`: arrows between section members could not draw anyway. Roam applies `limit` in entity-id order, so a section with more than 60 members
  shows 60 of them. Sets `miniState: "full"`. A board with no section and no Connections container is
  `full` after Top.
- **Sections** (`host.pullBoardSections(uids)`), at most six top-level section uids a call, for the tile's card
  count only (R7 A2). Each section is read whole, two levels with what decides a card and a third with uids only;
  every level uses the limit form, since a bare `:block/children` pull stops at 1,000 values:

  ```clojure
  [:block/uid
   {(limit :block/children nil) [:block/uid :block/string :block/props :block/heading
     {(limit :block/children nil) [:block/uid :block/string :block/props :block/heading
       {(limit :block/children nil) [:block/uid]}]}]}]
  ```

The mini is `boardPreview({ uid, string, content }, { max: 120, maxEdges: 120, aspect: 5 / 3 })`, where
`content` is the Top children with the Members results attached as their `:block/children`
(`boardPreview` builds the board itself; do not pass it `buildBoard` output). Two fixes in
`src/model/board.js` come with this: `boardPreview` skips an edge whose end is not in its rect map
(arrows that end on arrows crash it today on two real boards), and takes `maxEdges` (unset keeps today's
behaviour for nested board cards).

A `roam` entry with no stored layout reads `NATIVE_PATTERN` (`src/host/roam.js:319`) through
`readNative` (`src/host/migrate.js:251`) and maps node positions and edges into the same shape.

**Time-budget loop**: reads run from `requestIdleCallback` (or the injected idle timer), one call at a
time, and yield when 8 ms have passed since the slice began. Visible tiles first (Top for all visible,
then Members for visible), then the rest.

### When it refreshes

- **Idle prewarm** once after load (kill switch `atlasPrewarm`): load the lazy piece, Read 1, build the
  hidden overlay, Top for every board, then Members. Not before the page's first board has mounted, not
  while the document is hidden.
- **Pointer enters the sidebar entry**: start the prewarm if it has not run.
- **On open**: paint from memory; then Read 1 again and lay out again only if membership, parents, pages,
  order or titles changed; then Read 2 for visible tiles whose board was touched or never read.
- **While panning and zooming**: when the visible set settles, the view asks for the thumbnails it
  lacks (`ensureMinis`). Read 2 only.
- **After Plexus writes**: a session that settles a change calls `atlas.touch(boardUid)`, which marks that
  mini stale.
- **After writes from the page outline** (3.57): Roam stamps the page, not the board block, when a child
  is made, moved or deleted under a board. Each entry keeps its page's `:page/edit-time` and
  `:page/edit-nonce` from Read 1; when they moved, the page's boards are marked stale and Read 2 reads
  their counts again. Creating, enhancing, renaming, deleting or moving a board marks membership stale.
- **While open**: when the pointer comes back onto the Atlas after 2 s or more away, and on window focus,
  the open refresh runs again. No pull watch (Roam re-pulls every watch on every transaction) and no
  polling.

Recent: uids only, `localStorage` key `plexus-diagram:atlas-recent:<graph>`, newest first, 12 kept; written
by start code whenever a board opens as the main or full-screen board.

## 4. Layout

`src/model/atlas-layout.js` (pure): `layoutAtlas(entries, { recent, aspect }) → { nodes, bounds }`.
Deterministic, no stored positions, world units are CSS px at zoom 1.

```
 Recent      [▣][▣][▣][▣][▣][▣]

 Daily notes                                Pages
 ┌ 2026 ───────────────────────────────┐    ┌ Golf ──────────────────────────────┐
 │ ┌ December ────┐ ┌ November ─┐      │    │ ┌ Swing notes ─┐ ┌ Courses ┐       │
 │ │ [▣ 6][▣ 2]   │ │ [▣ 28]    │      │    │ │ [▣][▣]       │ │ [▣]     │       │
 │ └──────────────┘ └───────────┘      │    │ └──────────────┘ └─────────┘       │
 └─────────────────────────────────────┘    └────────────────────────────────────┘
 ┌ 2025 ───────────────────────────────┐    ┌ Brownies ┐ ┌ Reading list ────────┐
 │ ┌ September ┐ ┌ May ───────┐ …      │    │ [▣]      │ │ ┌ [▣] [▣][▣] ┐ [▣]   │
 └─────────────────────────────────────┘    └──────────┘ └──────────────────────┘
```

One primitive: a **flow container**. Children flow left to right and wrap at the container's width; a
container is a header plus its flowed children; a tile is a fixed leaf.

- **Recent**: up to 8 boards, newest first, one row across the top. The same boards also appear at home.
- **Daily notes**: year containers stacked top to bottom, newest first. Inside a year, a container per
  month that has diagrams, flowing left to right, newest first. Inside a month, tiles newest day first,
  then `orderPath`. The caption carries the day (`Sun 6`).
- **Pages**: a container per page (header: the page title), alphabetical, flowing and wrapping, so a page
  with one diagram costs one tile of space. Pages whose titles share a namespace (the text before the
  first `/`, when that `/` is not the first character) sit together inside a namespace container when at
  least two such pages have diagrams; a page titled exactly as the namespace joins it; the prefix is not
  repeated in the headers inside. Inside a page, boards keep outline order (`orderPath`).
- **Nested boards**: a board that holds boards is a container whose first child is its own tile, followed
  by its nested boards. Containers nest to depth 3; a deeper board is a tile in the depth 3 container
  with a `↳ parent title` line in its caption.
- A region with no diagrams is left out. The two regions sit side by side or stacked: the layout tries a
  few width splits and the stacked form and keeps the one whose bounds are closest to the viewport's
  aspect ratio (ties: smaller area). Chosen once per open; a window resize refits the camera, not the
  layout.
- Tile: 220 wide; a 220 by 132 thumbnail and a 30 high caption (44 with the parent line). Gap 16. Header
  26. Padding 12. A header or caption that does not fit is cut with an ellipsis; hovering it shows the
  full text.
- Order never depends on recency except in Recent, so a diagram stays where the eye left it.

Node: `{ id, type: "tile" | "container", role, rect, uid?, key?, depth, title?, drop? }`. `role` is one of
`recent`, `year`, `month`, `namespace`, `page`, `board`, `region`. `drop` is `{ type: "board", uid }`,
`{ type: "page", uid }` or absent (section 6). Sizes above are constants exported from the layout module.

## 5. The view

`src/view/atlas-view.js`, `src/css/atlas.css` (classes `.pxd-atlas*`). Built once (at prewarm or first
use), kept attached, shown and hidden with `display`. Not moved while open, but `show()` appends the root again
when it is detached or its parent is not the element the mount rule picks now: the mount is Roam's
`.roam-body-main`, which Roam may rebuild.

- A fixed overlay over the main area inside the insets full-screen boards use (`fullscreenInsets`,
  `src/view/fullscreen.js:47`): Roam's top bar and both sidebars stay usable. Mounted as the last child of
  `.roam-body-main` (fallbacks `#app`, then `document.body`; `atlasMountOf` in `src/atlas-shell.js`). Roam's
  only handler on that chain is `.roam-body-main`'s `onMouseEnter`, which slides the hover-out left sidebar
  back; a root outside it (the first build appended to `#app`) never fired it, so the sidebar stayed over the
  Atlas. At `z-index: 19`, the full-screen board's layer: under Blueprint's inline popover z-index of 20, so
  Roam's calendar and Find or Create results open above it (25 put them under it). It still covers a
  full-screen board, which sits earlier in the tree inside `.rm-article-wrapper`, and stays below Roam's top
  bar (80) and the hover-out left sidebar (999). `contain: layout style paint`.
- The insets are measured on show. While open, one `ResizeObserver` on the main column follows the right
  sidebar opening and window resizes; it is disconnected on hide.
- Colours come from the board theme. In `src/extension.css` the `.pxd-root` rule at `:27` holds custom
  properties (`:28-58`) and box rules (`:60-77`: position, height, border, containment). The custom
  properties move into their own rule with the selector `.pxd-root, .pxd-tokens`; the box rules stay
  `.pxd-root` only. The dark rule (`:81`, five signals and the forced-dark class) and the
  `@media (prefers-color-scheme: dark)` block (`:118-151`) gain the matching `.pxd-tokens` selectors.
  The Atlas root carries `pxd-atlas pxd-tokens`, and `previewTheme(doc, atlasRoot)`
  (`src/view/board-preview-canvas.js:51`) then resolves light and dark like a board. Board rendering
  must not change, and the token rules stay in the core stylesheet in both builds.
- Toolbar (DOM, about 10 nodes): title, search box, count, jump chips (Recent, Daily notes, Pages), Fit,
  New diagram, close.
- One canvas, device pixel ratio aware, redrawn on demand inside one rAF; no rAF while nothing changes.
  The thumbnail drawing is shared with nested board cards: the inner loop of
  `renderBoardPreviewCanvas` becomes an exported pure `drawBoardPreview(ctx, preview, box, theme, opts)`
  that both call; nested board cards must render exactly as before. The Atlas passes no `host` (today's
  loop calls `host.blockString` per ref card, `:151`), so a frame makes no Roam read, and it draws plain
  rects (`fillRect`, `strokeRect`) while a tile is under 200 px wide on screen.
- Camera: wheel pans or zooms per the existing `wheel` setting; pinch or Ctrl+wheel zooms at the pointer;
  drag on empty space pans. The first open of a session fits the whole map when tiles stay at least 120 px
  wide on screen; otherwise it opens at that size on the top-left (Recent). Later opens keep the camera.
  When a board is on screen as the Atlas opens, the camera centres on that board's tile and marks it.
- Level of detail by on-screen tile width: under 28 px a flat tint and no caption; under 110 px the 12
  largest rects; from 110 px all rects and the counts line (`12 cards · 3 boards`); above 260 px also
  edges and section titles. No caption under 72 px; when the caption band is thinner than the caption, the
  caption takes the foot of the tile and the thumbnail shrinks (the caption goes when too little is left).
  Container headers never draw smaller than 11 px; a name is drawn only where it covers no other name and
  no tile, outer containers first, and a name left out is shown by the hover tip.
- A `roam` or `native` tile carries a small outline badge; a `follow` tile a link badge. An entry with no
  mini yet draws its frame and caption and fills in when read; nothing moves when it does.
- Motion: camera moves ease over 180 ms. None when `prefers-reduced-motion` or `atlasMotion` is off.
- A toast inside the overlay (the look of the board toast, `src/view/chrome.js:1276`): a message, an
  optional action button, a duration.

### Mouse

| Action | Result |
|---|---|
| Click a tile | Open the board in the main window, full screen |
| Cmd/Ctrl-click or Shift-click a tile | Open in the right sidebar; the Atlas stays |
| Alt-click a tile | Leave the Atlas and go to the block in its page outline |
| Click a page header | Leave the Atlas and open that page |
| Click a year, month or namespace header | Zoom to that container |
| Double-click empty space | Fit the whole map |
| Right-click a tile | Menu: Open, Open in sidebar, Go to block, Move out to page (nested only), Convert to Plexus board (not v2 only), Copy block reference |
| Drag a tile past 4 px | Move (section 6) |

### Keyboard

Typing or `/` focuses search. Arrows move the focus to the nearest tile in that direction. Enter opens;
Shift+Enter opens in the sidebar. `0` or Home fits the map. `+` and `-` zoom. Esc: cancel a drag, else clear
the search, else close. Listeners are attached on show (window, capture phase) and removed on hide; a key
whose target is a text field outside the Atlas is left alone. While the Atlas is open over a full-screen
board, that board's key handlers stand down: `onKeyDown` in `src/view/board-view.js` (`:12473`, registered
on the window at `:12895`) and the tag lens popover's key listener (`:8292`) return at once when an
`isAtlasOpen()` option passed from start code is true.

### Search

Matches title, display name, page title and date words (`dec 2026`, `2025`, `december`). Non-matching tiles
dim; the camera fits the matches; the count reads `7 of 142`. Enter opens the focused match, or the first.

### New diagram

Creates `{{[[diagram]]:Untitled board}}` (`boardString(UNTITLED_BOARD)`) as the last block of today's
daily page (`host.ensurePage(dailyPageTitle(new Date()))`) and opens it full screen. It lands under Daily
notes, this month.

### Opening and coming back

History uses `history.pushState` with an unchanged URL plus `popstate`: Roam's router does not react to
it (0 DOM mutations, scroll kept). Measured event order: `host.openBlock` fires `popstate(null)` then
`hashchange`; Back from that board fires `popstate(atlas state)` then `hashchange`.

The Atlas state is `{ pxdAtlas: token }`, `token` made once per page load. `mine()` means
`history.state?.pxdAtlas === token`.

1. **Load**: if `history.state?.pxdAtlas` is set (left by a reload), `history.replaceState(null, "",
   location.href)`. The Atlas never opens by itself.
2. **Open the Atlas**: show; if not `mine()`, `history.pushState({ pxdAtlas: token }, "", location.href)`.
3. **`popstate`** decides on the event's own state, `event.state?.pxdAtlas === token`:
   - true → show, and cancel any cover in flight (Back pressed during a cover).
   - false while a cover is in flight → nothing (this is `openBlock`'s own event).
   - false and `mine()` still holds → close as in step 7. (Clicking the already-open page in Roam's
     sidebar fires a `popstate` with a null event state and leaves `history.state` as it was.)
   - otherwise → hide. A state carrying another load's token is cleared with `replaceState(null)`.
4. **`hashchange`**: hide unless `mine()` or a cover is in flight. (Navigation from a sidebar link or a
   shortcut lands here and hides the Atlas.)
5. **Click a tile**: a cover `{ uid, until: now + 1,500 ms }` starts; the camera zooms into the tile until
   its thumbnail fills the view (180 ms) while `host.openBlock(uid)` navigates to the zoom route. The
   board opens full screen through the existing path; a one-shot `{ uid, expiresAt }` forces full screen
   for this open when Fullscreen on zoom is off, checked in both `mount()` and `claimAlive()`. The Atlas
   stays on top until that board reports its first paint (snapshot or live), then fades over 100 ms and
   hides; at `until` it hides regardless. A tile that will not mount a Plexus board (`native`, `restored`,
   or not v2 while `auto-enhance` is off) has no first paint to wait for: the Atlas hides when the zoom
   ends. The camera from before the zoom is kept for the next show.
6. **Back from that board**: `popstate` carries the Atlas state, so the Atlas shows again with the same
   camera and that tile focused.
7. **Close** (Esc, close button, the sidebar entry again, the toolbar button again): `history.back()` when
   `mine()`, else hide.
8. **The clicked tile is the board already on screen** (the Atlas was opened over it): no navigation;
   close as in step 7.
9. **Leaving for a page or a block** (page header, Alt-click, Go to block): when the target is the page
   already underneath, close as in step 7 and then reveal the block; otherwise hide and navigate
   (`openPage` on the current page fires no event, and `history.back()` followed by a navigation races).
10. **Same-hash transitions are the Atlas's alone**: the existing `popstate` handler
    (`src/feature.js:3835`) skips `onNavigate()` when the hash did not change and the event is an Atlas
    open or close. Without this, closing the Atlas over a zoomed board the user had taken out of full
    screen forces it back into full screen (`:3845`).
11. **All diagrams button**: every board's toolbar gets a button as its first child, before
    `.pxd-crumbs` (`src/view/chrome.js:165`), that opens the Atlas (step 2) centred on that board. It is
    not a crumb: crumb trails, pooled views and Esc on a board are unchanged. The toolbar is visible in
    full screen, inline and in the sidebar, also when a board has no nested trail. It needs a
    `TIP_TEXT` entry (`src/view/tooltip-text.js`) and `order: -3` in the read pane
    (`src/css/read-pane.css:970-988`, where `.pxd-crumbs` is `-2`).

A board that is not v2 opens the same way: Roam zooms to the block and Plexus mounts or offers it as it
does today.

## 6. Moving diagrams

`src/model/atlas-actions.js`. Writes go through `host.moveBlock`, `host.updateProps` and `host.setOpen`.
One Undo in the Atlas toast for 10 s.

**Before any write**, `move` reads in one `pull_many`: the moved block's `:block/props`, `:block/order`
and immediate parent (`{:block/_children [:block/uid]}`); for a board target, its props, string and
direct children (uid, string, order, props); for move out, the root board's order and immediate parent.
A target that is not v2 is also read with `NATIVE_PATTERN`. The index's entry is a hint; the read decides.

| Drop on | Writes |
|---|---|
| A board tile | `move` under that board at the order `insertOrder` gives (`src/session.js:1385`: before the Connections, snapshots, regions or trails container, else last), then one props write on the moved block: strip the leaving keys, then merge `{ x, y, w, h }` with `x = bounds.x + bounds.w + 48`, `y = bounds.y` from the target's direct children (`0, 0` when it has none), `w` and `h` from `DEFAULT_BOARD_CARD` (320 by 220) unless the block already has them. An empty, not yet v2 target is first stamped with `withBoardMarker(plexus, true)` (`src/model/schema.js:264`) and, when the `collapse-outline` setting is on, collapsed, as `stampBoard` does (`src/session.js:2284`). 2 to 4 mutations |
| A page container | `move` to the end of that page. If the block had leaving keys, one props write strips them. 1 or 2 mutations |
| Empty space of the container it is in, when nested | Move out: the block becomes the next sibling of its `root` board; leaving keys stripped. 2 mutations |
| Year, month, namespace, Recent, itself | Not a target |

**Leaving keys.** A block that leaves the board it was a card on loses the keys that tied it to that
board. To another board: `x` and `y` are replaced, and the follow-origin keys `src`, `head`, `day`
(`src/model/board.js:346`) are removed; everything else stays. To a page or out: all card keys are
removed: `x`, `y`, `w`, `h`, `color`, `collapsed`, `pinned`, `kids`, `look`, `fontSize`, `textColor`,
`align`, `fill`, `border`, `landmark`, `glyph`, `size` (what `serializeItemLayout` writes for a card,
`src/model/schema.js:202`) and `src`, `head`, `day`. Every other key stays (`v`, `bg`, `bgColor`,
`bgImage`, `lodZoom`, `dock`, `defaults`, `chips`, `follow`, `highlighterTags`, `native`, anything
unknown). Match what `moveItemsInto` does to the moved block's props where the two overlap
(`src/session.js:5695`).

Rules:

- Never into itself, into a board inside it (the target's `ancestors` contain it), or into a `follow`
  board.
- Never onto a diagram that has Roam shapes (`native`) or was restored to Roam (`restored`): stamping it
  would hide its native layout. `canDrop` answers `Convert this diagram first`; if the index did not know
  yet, `move` refuses after its read and writes nothing.
- Every props write is read-merge-write on the props just read; unknown keys stay.
- A board that is not v2 can be moved; a move converts nothing except stamping an empty target.
- Arrows on the old parent board that pointed at the moved board stay as blocks and wait (the existing
  invalid-edge behaviour, `src/model/board.js:403`); Undo makes them valid again.
- Undo restores the immediate parent and order, the exact previous props of the moved block, and for a
  stamped target its exact previous props (no `plexus` key when it had none; never
  `withBoardMarker(…, false)`, which writes `native: true`) and open state.
- After a move and after its Undo: `index.applyMove`, `index.touch` on the old and new parent boards;
  the map lays out again with a 180 ms slide. Start code clears its board path cache
  (`pathCache`, `src/feature.js:849`) and refreshes the crumbs of mounted boards.
- Drag feedback: a ghost of the tile follows the pointer; the target shows an outline and a line of text
  (`Move into Reading list`, `Move to page Brownies`, `Move out to Brownies`, or the refusal); the canvas
  pans when the pointer nears an edge; Esc cancels.

### Deleting a board (3.57)

`src/model/board-delete.js`, `src/view/board-delete-flow.js`, `src/view/board-delete-dialog.js`.
**Delete board…** is the last item of a tile's menu and a chip's menu.

- The dialog reads the board's subtree once and counts what goes. Cards are counted by the one rule in
  `src/model/board-counts.js` (`countCards`: section members count; sections, nested boards and arrows do
  not), the same rule as a tile's count and a library board cell. Boards under a card's child rows count
  as boards inside.
- Right before the write the board is read again. When the numbers differ from the ones shown, nothing
  is deleted: the dialog shows the new numbers with the line "The board changed while this was open.
  These are the numbers now: confirm again." and the confirm (or the hold) starts over.
- A board of 25 blocks or more, or with a board inside, needs a 1 s hold. The hold lets go on window
  blur, a hidden tab, or the button losing focus. The dialog closes when the map hides, by any route.
- Undo stays 12 s, for boards of up to 2,000 blocks without Roam's own diagram shapes. It rebuilds every
  block with its uid, string, props, order, open state, view type, heading and alignment. Roam's delete puts the
  deleted block's text in place of every link to it from outside the board (shortcut cards, embeds, aliases and
  plain references); the plan keeps each outside referrer's string (up to 500), reads what Roam left right after
  the delete, and Undo writes the old string back where the block still equals that. Referrers edited since are
  left and counted in the toast. It does not bring back the blocks' created and edited times or their authors: Roam
  stamps new ones on the rebuilt blocks.
- An Undo that stops part way shows `Restored 75 of 301 blocks of "<title>"` with Retry, and stays until
  dismissed.
- Several deletes each keep their own Undo, with one deadline; any other toast shows as a second line
  under it. When the map closes inside the window, the Undo moves to a toast on the page.
- A board's stored values on this device (place, view, other saved state) stay through the Undo window
  and go only when it ends without an Undo. Keys of another graph with the same uid stay.
- Focus after a delete (`focusAfterDelete`, `src/model/atlas-layout.js`): the next tile in the same group,
  else the previous one, else the tile or chip that held the board, else the nearest board above it.
  After Undo the restored board's tile takes the focus once it shows.
- A tile's count follows blocks made, moved or deleted under a board from the page outline (see "When it
  refreshes"); the Undo rebuild moves the page stamp the same way.

## 7. Sidebar entry

`src/view/atlas-tab.js` (start code). `<div class="log-button pxd-nav-diagrams" role="button" tabindex="0">`
with the Plexus glyph and the text **Plexus Diagrams**, inserted as the next sibling of
`.rm-left-sidebar__all-pages` inside `.roam-sidebar-content` (fallbacks in order: after
`.rm-left-sidebar__graph-overview`, after `.rm-left-sidebar__daily-notes`, before
`.starred-pages-wrapper`). Live AI inserts after Daily Notes, so the two do not collide. Measured: the
node gets the built-in geometry (230 by 34 px) and Roam attaches no click behaviour to it.

The class must not contain `pxd-atlas`: the CSS splitter (`scripts/pieces.mjs:334`) keeps every rule of a
class prefix that start code spells in the core stylesheet, which would pull all of `atlas.css` out of
the lazy piece. The entry's few rules live in core CSS.

Roam keeps `.roam-sidebar-content` mounted through collapse, reopen and navigation (0 `childList`
mutations measured), so there is no observer: the entry is inserted at load (short retry while the sidebar
has not mounted) and the existing `reconcile()` re-inserts it when `isConnected` is false.

Click toggles the Atlas. A `div` with `role="button"` does not click on Enter, and Roam's theme removes
the focus outline: the entry handles Enter and Space on `keydown` and has a `:focus-visible` ring.
Setting **Plexus Diagrams in the left sidebar** (`atlas-tab`, on by default) removes the entry.

### Top bar button (3.52)

`src/view/topbar-button.js` (start code). With the left sidebar collapsed the entry is a hover away, so a second
entry sits in Roam's top bar: `<span class="bp3-button bp3-minimal bp3-small pxd-topbar-diagrams" role="button"
tabindex="0" title="Plexus Diagrams" aria-label="Plexus Diagrams">` holding the same 16 px glyph
(`plexusGlyph()` in `atlas-tab.js`), icon only. Blueprint's classes give it the size, hover and pressed looks of
its neighbours in both themes; `bp3-icon` on the glyph gives it their icon colour, which the glyph strokes with
`currentColor`. A 4 px left margin stands in for Roam's `rm-topbar__spacer-sm`. Its rules are core CSS
(`src/css/nav-diagrams.css`).

Place, in `.rm-topbar` (flex; measured children: `rm-topbar__spacer-sm`, the two `rm-topbar__arrow-button`s of
the desktop app, `#todayTomorrow` when the yesterday-tomorrow extension is installed, the flexible
`rm-topbar__left-spacer`, then the right-hand group; `.rm-open-left-sidebar-btn` first while the left sidebar is
collapsed): directly before `.rm-topbar__left-spacer`, so it ends the left-hand group; no left spacer: after the
last `.rm-topbar__arrow-button`; none: after `.rm-open-left-sidebar-btn`; else first child. No `.rm-topbar`: nothing
until the next `ensure()`.

Roam re-renders the left side of the bar when the left sidebar opens or closes, and other extensions insert later.
There is no observer and no timer: `reconcile()` calls the button's `ensure()` next to the entry's. When the button
is in place it writes nothing (the usual case reads one sibling); when it is missing, detached or out of place it
goes back to the place above. Click, Enter and Space toggle the Atlas; resting on it 80 ms prewarms.

Pressed state, both entries: the shell's route `show` and `hide` effects (every open and every close: Esc, the close
button, Back, a tile's first paint, the other entry) call `setOpen()` on the entry and the button. The button shows
`bp3-active` and `aria-pressed="true"` while the Atlas is open; the entry sets `aria-pressed`. Nothing reads the
Atlas on a timer.

Setting **Plexus Diagrams button in the top bar** (`atlas-topbar`, on by default, listed after `atlas-tab`) removes
the button on the next `reconcile()`, which a setting change runs at once. A stored settings object without the key
reads the default. The two settings are independent. Unload removes the button and its listeners.

Commands: **Plexus Diagram: All diagrams** is a third command palette entry (so it can take a hotkey) and a line
in the Plexus command sheet.

## 8. Every diagram is a Plexus board, by default

- `auto-enhance` default becomes `true` in both builds (`src/settings.js:88`). `initializeSettings` seeds a
  default only where nothing is stored, so a value a user already has is kept. It was turned off in PXD-16
  (`04e45dd9`) as a cautious default for the Depot listing, not for a Depot rule.
- The setting's behaviour is unchanged: an empty diagram opens as a Plexus board and nothing is saved until
  it changes; a diagram that already has Roam shapes keeps Roam's view with the Open as Plexus board
  button, and Convert all (section 9) is the one-step way to bring those over.
- Changes with it: `test/extension.test.js:68`, `test/auto-enhance-213.test.js:14-18`,
  `test/depot-build.test.js:158-165`, README lines 43, 46, 542, 631, the CHANGELOG.

## 9. Convert all

Command **Plexus Diagram: Convert all Roam diagrams to Plexus boards**: command sheet only, like the other bulk
commands (`sheetOnlyActions`, `src/feature.js:4025`).

1. **Plan** (async, in slices under 8 ms): for each diagram in the index that is not v2 and not
   `restored`, read it and plan the import (`planImport`, `src/host/migrate.js:468`). The write count of
   an item is counted from the plan and must equal what converting it performs: the plan's block moves,
   props writes and creates, plus 1 for the Connections container only when the plan has edges and the
   board has no container, plus 1 for the collapse when `collapse-outline` is on and the block is open,
   plus 1 for the migrated mark when it is written (`migrate.js:513-532`, `session.js:5587`). A test
   converts fixtures against a counting host and compares.
2. **Dialog**: how many diagrams (with shapes, empty), how many writes, the time estimate, what is skipped
   (restored ones) and what it does not touch (Roam's own diagram data; Restore native still works per
   board). Convert, Cancel. The same dialog then shows progress.
3. **Run**: one diagram at a time through `acquireSession(uid)` → `session.enhance()` → `release()`, the
   code behind Plexus Diagram: Enhance (it needs no open view). Before each diagram the runner takes that
   diagram's write count from a pacer of 600 writes a minute (Roam's limit is 1,500 across all
   extensions; a diagram larger than the bucket waits for a full bucket, then runs and leaves a debt) and
   waits on `createSyncHold()` (`src/host/sync-hold.js`) so Roam's sync catches up between diagrams.
4. **Progress**: `Converting 7 of 21` and Stop in the dialog. Stop finishes the current diagram and leaves
   the rest.
5. **End**: converted, skipped, failed (a failed diagram stays as it was). Each converted uid is marked
   enhanced (`markEnhanced`), the auto-enhance cache is cleared for it, and one `reconcile()` swaps any
   converted diagram that is on screen. The index refreshes.

`src/model/convert-all.js` holds the planner and the pacer (pure; clock, sleep and per-item planning
injected).

## 10. Units, files, interfaces

| Unit | Files | Starts |
|---|---|---|
| A. Data | `src/model/atlas-index.js`, `src/model/atlas-actions.js`, `src/model/convert-all.js`, `boardPreview` fixes in `src/model/board.js`, additions to `src/host/roam.js` (`listDiagramBlocks`, `pullDiagramRows`, `scanDiagramUids`, `pullBoardTop`, `pullBoardMembers`), the `auto-enhance` default with its tests and README lines, `test/fixtures/fake-roam.js`, tests | Now |
| B. View | `src/model/atlas-layout.js`, `src/view/atlas-view.js` (and helpers `src/view/atlas-*.js`), `drawBoardPreview` in `src/view/board-preview-canvas.js`, `src/css/atlas.css`, the `pxd-tokens` token rules in `src/extension.css` (section 5), tests | Now |
| C. Shell | `src/view/atlas-tab.js`; wiring in `src/feature.js` (controller made on first prewarm, hover or open; `known()`; touch and recent hooks; history; cover; forced full screen; path cache and crumb refresh after moves; New diagram); the All diagrams button in `src/view/chrome.js` with its `src/view/tooltip-text.js` entry and `src/css/read-pane.css` order; the `isAtlasOpen` stand-down in `src/view/board-view.js`; commands; the convert-all dialog and runner; the `atlas-tab` setting and speed flags; a lazy piece `atlas` in `scripts/pieces.mjs`; README, CHANGELOG; perf budgets (`tools/live/perf-budgets.json`, `tools/live/perf-budgets.mjs:55` knows the `atlas` key); a live stress scenario | After A and B merge |

Existing tests that change with Unit C: the six that assert two palette entries
(`test/public-wire-210.test.js:96`, `test/pdfh-7-switch.test.js:230`, `test/pdfh-pane.test.js:485`,
`test/region-wire-294.test.js:116`, `test/feature.test.js:512`, `test/extension.test.js:241`) and
`README.md:57`; `test/fast-9-flags.test.js:25-116` (the flag list); `test/extension.test.js:56-67` (the
setting ids); `test/view.test.js:1568` (crumbs are no longer the toolbar's first child) and
`test/tooltip-23.test.js:58-89` (every toolbar button has a tooltip entry).

Only the tab, the recent list and the wiring are start code; index, layout, view, actions and convert-all
live in the lazy piece (static imports only, `scripts/pieces.mjs`). In the Depot bundle a deferred
factory runs at once (`src/host/depot/piece-loader.js:12`), so start code builds the Atlas controller
itself on first use, never at load. Start code does not contain the string `pxd-atlas` anywhere (the CSS
splitter tests `code.includes`), a build test asserts that `atlas.css` rules are absent from the core
stylesheet of the Pages build and that the token rules are present in it, and nothing here may need
`eval`.

```js
// Unit A — host (src/host/roam.js)
host.listDiagramBlocks(): Row[]                 // Read 1, raw pulled rows
host.pullDiagramRows(uids): Row[]               // same row pattern for known() and scanned uids
host.scanDiagramUids(): Promise<string[]>       // backend scan; resolves [] on an encrypted graph
host.pullBoardTop(uid): PulledBoard | null
host.pullBoardMembers(uids, { limit }): PulledBlock[]   // at most 6 uids; limit 60 by default, 120 for Connections

// Unit A — index
createAtlasIndex({ host, known, timers, flags, now }) → {
  entries(): Entry[]                      // current array, never null; replaced, not mutated
  get(uid): Entry | null
  version(): number                       // bumps on any change
  subscribe(fn): () => void               // fn({ membership: boolean, minis: uid[] })
  prewarm(): void                         // idempotent; idle sliced
  refresh(): Promise<void>                // Read 1 and diff; resolves when membership is current
  ensureMinis(uids): void                 // Read 2 for these, in this order, sliced; no Read 1
  touch(uid): void                        // mini stale
  touchAll(): void                        // membership stale
  applyMove(uid, patch): void             // entry patch after a move or its Undo
  dispose(): void
}
// known(): string[] — uids start code knows are diagrams

// Unit A — actions
createAtlasActions({ host, index, settings }) → {
  canDrop(uid, target): { ok: boolean, label: string }
  move(uid, target): Promise<{ ok: true, label, undo(): Promise<void> } | { ok: false, label }>
}   // target: { type: "board", uid } | { type: "page", uid } | { type: "out" }
    // move and undo call index.applyMove and index.touch themselves

// Unit A — convert all
planConvertAll({ entries, planFor, yieldNow }) → Promise<{ items: [{ uid, writes, kind }], writes, skipped: [{ uid, reason }] }>
createPacer({ perMinute, now, sleep }) → { take(n): Promise<void> }     // n may exceed perMinute

// Unit B
layoutAtlas(entries, { recent, aspect }) → { nodes, bounds }
drawBoardPreview(ctx, preview, box, theme, opts)                        // opts.plain: fillRect path
createAtlasView({ doc, win, mount, insets, watchInsets, index, actions, getRecent, settings, flags, perf,
                  onOpen, onOpenSidebar, onGoTo, onOpenPage, onNew, onConvert, onCopyRef, onClose }) → {
  show({ focusUid }): void                // first paint inside this call
  hide({ fade }): void                    // restores the camera from before zoomIntoTile
  isOpen(): boolean
  zoomIntoTile(uid): Promise<void>        // resolves when the thumbnail fills the view
  focusTile(uid): void
  toast({ message, action, ms }): { update(message), close() }      // action: { label, run }
  destroy(): void
}
// mount: element the overlay is appended to once. insets(): { top, right, bottom, left } in px.
// watchInsets(cb): () => void — the view calls it on show and calls the returned stop on hide.
// getRecent(): string[] — read on every show.
```

`onOpen(uid)` and the other `on…` callbacks are called by the view and implemented by the shell; the view
never touches `history`, `location`, `roamAlphaAPI` or the host. `onClose()` asks the shell to close
(step 7); the shell then calls `hide`.

## 11. Tests and gates

- Pure: index (rows to entries, chains, daily detection, nesting, `root`, `orderPath`, follow boards,
  display names, minis from Top and from Top plus Members, native minis, diff, the time-budget loop with
  an injected clock), `boardPreview` (edge with a missing end, `maxEdges`), layout (grouping, order,
  wrapping, containers to depth 3 and the parent line, namespace rule, empty regions, side by side versus
  stacked, determinism, drop meaning), actions (every row and rule in section 6, exact writes, refusals,
  Undo), convert planner and pacer.
- View on the fake page with the recording fake 2D context already in `test/fixtures/dom-stub.js:268`
  (`canvas.__ctx.ops`): first paint inside `show`, no host read before it, level of detail, culling, keys,
  search, drag states, toast, teardown leaves nothing. Real `querySelectorAll` returns a NodeList
  (`test/nodelist-contract`).
- Pull patterns pass `test/children-cap` (no bare `:block/children` or `:block/_refs`).
- Budgets: a unit test fails above the `atlas` ceilings.
- Live, Readwisenotes bench window only: open (click to paint, long tasks, reads before paint), pan and
  zoom frame times, search, open a board and Back, Forward, a second open over a board, the right sidebar
  opening while open, one move and its Undo on a scratch page, convert-all on scratch diagrams, unload.
  Before and after numbers go in the release notes.
- `npm run check` passes.

## 12. Not in this release

Hand-arranged positions on the Atlas, multi-select moves, dropping onto a day that has no diagram yet,
renaming from the Atlas, a hover quick-access tree on the sidebar entry, leaving a board by zooming out,
mobile, a device cache of thumbnails, moving `host.listBoards` (the Add to board picker, the panel's
Boards tab) onto Read 1.
