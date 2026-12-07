# Plexus Diagrams: the Atlas (3.51)

Status: draft 2, with measured facts from `~/wo/pxd-atlas/research.out.md` (2026-12-06, Roam Desktop,
Readwisenotes 261k blocks and 133 diagrams, Svy 121k blocks and 27 diagrams). File and line references
are to 3.50.0 (`3fe75c03`).

## 1. What it is

One place that shows every diagram in the graph at a glance and opens any of them in one click.

- A **Plexus Diagrams** entry in Roam's left sidebar, after All Pages.
- Clicking it shows the **Atlas**: a zoomable map where every diagram is a thumbnail of its real layout.
- Diagrams made on daily pages sit under **year, then month**. Diagrams on other pages sit under their
  **page**; pages that share a namespace sit together. A diagram nested inside another board sits inside it.
- **Dragging** a thumbnail onto another moves the real Roam block under that board. Dragging onto a page
  moves the block to that page. One Undo.
- Clicking a thumbnail opens the board full screen. Back returns to the Atlas at the same spot.
- Two changes ride along: **every diagram is a Plexus board** becomes the default, and a command
  **converts every native Roam diagram** to a Plexus board.

Everything stays Roam native. The Atlas stores no layout of its own: groups come from where the diagram
block lives, so moving a block in the outline moves its thumbnail, and moving a thumbnail moves the block.

Reference: the Heptabase recording (`~/wo/pxd-atlas/shots/`): a sidebar "Whiteboard" entry, a tree list of
whiteboards, sub-whiteboards as cards with counts, a breadcrumb. The Atlas replaces the tree list with a
map of real thumbnails and keeps the breadcrumb idea (an All diagrams crumb, section 5).

## 2. The speed contract

Same philosophy as the 3.43 to 3.50 speed rounds and the `feel-instant` skill: measure the moment, pay
nothing while idle, paint from memory first, slice everything else, lock the numbers.

| Moment | Budget | How it is met |
|---|---|---|
| Closed and idle | 0 timers, 0 rAF, 0 pull watches, 0 Roam reads, 0 observers. Listeners: one click and one pointerenter on the sidebar entry, one `popstate` on the window | The overlay is hidden with `display: none`; the tab check rides the existing `reconcile()` |
| Click to first paint | One frame. Script under 8 ms when prewarmed, under 30 ms cold. No Roam read before the paint when prewarmed | Index in memory; overlay prebuilt; one canvas |
| Open, total | No task over 50 ms | Refresh after the paint, in slices, visible tiles first |
| Pan and zoom | Script under 4 ms a frame at 500 diagrams; 0 layout reads | Redraw on demand in one rAF; level of detail by on-screen tile size; only visible tiles are drawn |
| Search keystroke | Under 4 ms at 1,000 diagrams | Prepared lowercase keys, substring match |
| Open a board from a tile | The thumbnail grows to full screen at once and stays as the cover until the real board has painted | Zoom transition; the board's own open path is unchanged |
| Opening the Atlas | Writes nothing to the graph and nothing readable to disk | Reads only; index in memory only |
| Unload | 0 nodes, 0 listeners left | `lifecycle`; a test asserts it |

Measured facts behind the choices:

- **One canvas, not tiles.** Showing a prebuilt hidden overlay with one `<canvas>` and about 10 controls
  costs 1.3 ms style and layout, 2.0 ms with the first draw. The Chief of Staff pattern (build once,
  toggle `display`) with 300 tile elements costs 12.75 ms (worst 16.4) before any thumbnail is painted,
  because Roam's document carries 27,076 CSS rules. Chief of Staff's other habits are kept: no framework,
  built once and kept, fixed positioning, rAF-coalesced pointer work, never re-parent on open.
- **No device cache.** One reverse-ref pull on the `diagram` page returns every diagram block with its
  props, times, page and ancestors in 11.55 ms on Readwisenotes and 1.3 ms on Svy (the string scan
  `listBoards` uses today costs 285 ms and 122 ms). The index is rebuilt in memory each session; nothing
  is persisted, so the encrypted graph needs no special case.
- **Thumbnails are the only expensive read**: 12 to 14 ms per 10 ordinary boards, 118 ms for all 76 v2
  boards on Readwisenotes with the capped pattern, one outlier board 35.7 ms capped. They are read in
  idle slices and never on the click path.
- `data.async.q` runs synchronously on the main thread, and `data.backend.q` is only off-thread on an
  unencrypted graph, so neither is used on the click path.

Budgets go into `tools/live/perf-budgets.json` under an `atlas` key and only go down. Kill switches in
the hidden `speed-flags` (`SPEED_FLAG_NAMES`, `defaultSpeedFlags()` in `src/settings.js`): `atlasPrewarm`,
`atlasMotion`.

## 3. Data: the index

`src/model/atlas-index.js` (pure) plus two host reads in `src/host/roam.js`. Memory only.

### Entry

One entry per diagram block, enhanced or not:

| Field | Meaning |
|---|---|
| `uid` | The diagram block |
| `string`, `title` | Block string; `parseBoardTitle(string)`, empty when untitled |
| `kind` | `plexus` (`plexus.v === 2`), `roam` (not v2). Once the mini is read a `roam` entry becomes `native` (has shapes or stored layout) or `empty` |
| `restored` | `plexus.native === true`: the user restored Roam's diagram on purpose |
| `follow` | The board follows a source (`plexus.follow`, or the string is `{{diagram ((uid))}}`) |
| `pageUid`, `pageTitle` | The page the block lives on |
| `day` | `YYYY-MM-DD` when the page is a daily page (`:log/id` present, or uid matches `^\d{2}-\d{2}-\d{4}$`; the two agree on every page of both graphs), else `null` |
| `parent` | uid of the nearest ancestor block that is a diagram, else `null` |
| `ancestors` | uids of every ancestor block, root first (for cycle checks and ordering) |
| `created`, `edited` | `:create/time`, `:edit/time` (present on every diagram block in both graphs) |
| `mini` | The `boardPreview` model (`src/model/board.js:877`): `{ count, aspect, bounds, empty, rects: [{ x, y, w, h, type, kind, color, title }], edges: [{ x1, y1, x2, y2 }] }`, fractions of a padded frame at the tile's 5:3 aspect, at most 120 rects and 120 edges; `null` until read |
| `stamp` | Hash of the mini, to skip redraws |
| `boards` | Number of entries whose `parent` is this one |

Display name when `title` is empty: the first section title in the mini, else the first card title, else
`Untitled`; drawn dimmed. A daily diagram's caption always starts with its day.

### Reads

1. `host.listDiagramBlocks()`: one `pull` on `[":node/title", "diagram"]`:

   ```clojure
   [{(limit :block/_refs nil)
     [:block/uid :block/string :block/props :edit/time :create/time :block/order
      {:block/page [:block/uid :node/title :log/id]}
      {:block/parents [:block/uid :block/string :block/props]}
      {(limit :block/_refs nil) [:block/uid :block/string :block/props :edit/time :create/time :block/order
        {:block/page [:block/uid :node/title :log/id]}
        {:block/parents [:block/uid :block/string :block/props]}]}]}]
   ```

   Rows are kept when `isDiagramString(string)`. The inner `_refs` level finds follow boards
   (`{{diagram ((uid))}}` carries no `[[diagram]]` ref but does reference its source board; these were the
   only 5 of 133 blocks the plain reverse-ref read missed). A bare `{{diagram}}` typed by hand has no ref at
   all: it joins the index from the uids Plexus already knows (mounted boards, `guardUids`, `virtualUids`,
   the `plexus-diagram:enhanced-uids:<graph>` cache) through one `pull_many`. No string scan.
   `:block/page` is cardinality one: no `limit` on it (`test/children-cap`).
2. `host.pullBoardMinis(uids)`: `pull_many` with the capped pattern

   ```clojure
   [:block/uid :block/string :block/props
    {(limit :block/children 80)
     [:block/uid :block/string :block/order :block/heading :block/props
      {(limit :block/children 80) [:block/uid :block/string :block/order :block/props]}]}]
   ```

   turned into `mini` by `buildBoard` and `boardPreview` (`max: 120`, `aspect: 5 / 3`). A `roam` entry
   without stored layout reads `NATIVE_PATTERN` (`src/host/roam.js:319`) instead and maps node positions
   and edges into the same shape (`readNative`, `src/host/migrate.js:251`).

`host.listBoards` moves onto read 1 (filtered to v2, same fields and sort as today), which removes a 285 ms
stall from the Add to board picker, the panel's Boards tab, the public API and the AI tool.

### When it refreshes

- **Idle prewarm** once after load (kill switch `atlasPrewarm`): load the lazy piece, read 1, build the
  hidden overlay, then read 2 for every board in idle slices of at most 5 boards, one board at a time
  after any slice that ran over 12 ms. Not before the page's first board has mounted, not while the
  document is hidden.
- **Pointer enters the sidebar entry**: start the prewarm if it has not run.
- **On open**: paint from memory; then read 1 again and lay out again only if membership, parents, pages or
  titles changed; then read 2 for visible tiles whose board was touched or never read.
- **After Plexus writes**: a session that settles a change calls `atlas.touch(boardUid)`, which marks that
  mini stale. Creating, enhancing, renaming, deleting or moving a board marks membership stale.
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

 Daily notes                           Pages
 ┌ 2026 ────────────────────────┐      ┌ Golf ──────────────────────────────┐
 │ December                     │      │ ┌ Swing notes ─┐ ┌ Courses ┐       │
 │ [▣ 6][▣ 6][▣ 2]              │      │ │ [▣][▣]       │ │ [▣]     │       │
 │ November                     │      │ └──────────────┘ └─────────┘       │
 │ [▣ 28][▣ 14]                 │      └────────────────────────────────────┘
 └──────────────────────────────┘      ┌ Brownies ┐ ┌ Reading list ───────┐ ┌ Kitchen ┐
 ┌ 2025 ────────────────────────┐      │ [▣]      │ │ [▣][▣ ▸ ▣ ▣]        │ │ [▣]     │
 │ …                            │      └──────────┘ └─────────────────────┘ └─────────┘
 └──────────────────────────────┘
```

One primitive: a **flow container**. Children flow left to right and wrap at the container's width; a
container is a header plus its flowed children; a tile is a fixed leaf.

- **Recent**: up to 8 boards, newest first, one row across the top. The same boards also appear at home.
- **Daily notes**: a container per year, newest first; inside, a container per month that has diagrams,
  newest first; tiles newest day first, then `created`. The caption carries the day (`Sun 6`).
- **Pages**: a container per page (header: the page title), alphabetical, flowing and wrapping, so a page
  with one diagram costs one tile of space. Pages whose titles share a namespace (text before the first
  `/`) sit together inside a namespace container when at least two such pages have diagrams; the prefix is
  not repeated in their headers. Inside a page, boards keep outline order.
- **Nested boards**: a board that holds boards is a container whose first child is its own tile, followed
  by its nested boards. It nests to depth 3; deeper boards join the depth 3 container.
- Tile: 220 wide; a 220 by 132 thumbnail and a 30 high caption. Gap 16. Header 26. Padding 12.
- The widths of the two regions are chosen from a few candidates so the whole map is closest to the
  viewport's aspect ratio. Chosen once per open; a window resize refits the camera, not the layout.
- Order never depends on recency except in Recent, so a diagram stays where the eye left it.

Node: `{ id, type: "tile" | "container", role, rect, uid?, key?, depth, title?, drop? }`. `role` is one of
`recent`, `year`, `month`, `namespace`, `page`, `board`, `region`. `drop` is `{ type: "board" | "page" |
"out", uid }` or absent (section 6). Sizes above are constants exported from the layout module.

## 5. The view

`src/view/atlas-view.js`, `src/css/atlas.css` (classes `.pxd-atlas*`). Built once (at prewarm or first
use), kept attached, shown and hidden with `display`. Never re-parented.

- A fixed overlay over the main area inside the insets full-screen boards use (`fullscreenInsets`,
  `src/view/fullscreen.js:47`): Roam's top bar and both sidebars stay usable. `contain: layout style
  paint`. Under Roam's popovers and dialogs, over a full-screen board.
- Toolbar (DOM, about 10 nodes): title, search box, count, jump chips (Recent, Daily notes, Pages), Fit,
  New diagram, close.
- One canvas, device pixel ratio aware, redrawn on demand inside one rAF; no rAF while nothing changes.
  Colours come from the board theme (`previewTheme`, `src/view/board-preview-canvas.js:51`), light and
  dark. The thumbnail drawing is shared with nested board cards: the inner loop of
  `renderBoardPreviewCanvas` becomes an exported pure `drawBoardPreview(ctx, preview, box, theme, opts)`
  that both call; nested board cards must render exactly as before.
- Camera: wheel pans or zooms per the existing `wheel` setting; pinch or Ctrl+wheel zooms at the pointer;
  drag on empty space pans. The first open of a session fits the whole map when tiles stay at least 120 px
  wide on screen; otherwise it opens at that size on the top-left (Recent). Later opens keep the camera.
  When a board is on screen as the Atlas opens, the camera centres on that board's tile and marks it.
- Level of detail by on-screen tile width: under 48 px a flat tint and no caption; under 110 px the 12
  largest rects; up to 260 px all rects; above that also edges, section titles and counts
  (`12 cards · 3 boards`). Container headers never draw smaller than 11 px.
- A `roam` or `native` tile carries a small outline badge; a `follow` tile a link badge. An entry with no
  mini yet draws its frame and caption and fills in when read; nothing moves when it does.
- Motion: camera moves ease over 180 ms. None when `prefers-reduced-motion` or `atlasMotion` is off.

### Mouse

| Action | Result |
|---|---|
| Click a tile | Open the board in the main window, full screen |
| Cmd/Ctrl-click or Shift-click a tile | Open in the right sidebar; the Atlas stays |
| Alt-click a tile | Close the Atlas and go to the block in its page outline |
| Click a page header | Close the Atlas and open that page |
| Click a year, month or namespace header | Zoom to that container |
| Double-click empty space | Fit the whole map |
| Right-click a tile | Menu: Open, Open in sidebar, Go to block, Move out to page (nested only), Convert to Plexus board (not v2 only), Copy block reference |
| Drag a tile past 4 px | Move (section 6) |

### Keyboard

Typing or `/` focuses search. Arrows move the focus to the nearest tile in that direction. Enter opens;
Shift+Enter opens in the sidebar. `0` or Home fits the map. `+` and `-` zoom. Esc: cancel a drag, else clear
the search, else close. Listeners are attached on show and removed on hide; a key whose target is a text
field outside the Atlas is left alone.

### Search

Matches title, display name, page title and date words (`dec 2026`, `2025`, `december`). Non-matching tiles
dim; the camera fits the matches; the count reads `7 of 142`. Enter opens the focused match, or the first.

### Opening and coming back

History uses the mechanism measured safe with Roam's router: `history.pushState` with an unchanged URL
and `popstate` (0 DOM mutations in Roam, no `hashchange`, scroll kept).

1. **Open the Atlas**: show; if `history.state?.pxdAtlas` is not set, `history.pushState({ pxdAtlas: 1 },
   "", location.href)`.
2. **`popstate`**: state has `pxdAtlas` → show; otherwise → hide.
3. **Close** (Esc, close button, the sidebar entry again): `history.back()` when the current state has
   `pxdAtlas`, else hide.
4. **Click a tile**: the camera zooms into the tile until its thumbnail fills the view (180 ms) while
   `host.openBlock(uid)` navigates to the zoom route. The board opens full screen through the existing
   path; a one-shot flag forces full screen for this open when Fullscreen on zoom is off. The Atlas stays
   on top as the cover until that board reports its first paint (snapshot or live), then fades over 100 ms
   and hides. A 1,500 ms timeout hides it regardless.
5. **Back from that board**: Roam returns to the page underneath and `popstate` carries `pxdAtlas`, so the
   Atlas shows again with the same camera and that tile focused.
6. **The tile is the board already on screen**: no navigation; `history.back()`.
7. **Navigation from elsewhere while open** (a sidebar link, a shortcut): the Atlas hides on `hashchange`.
8. A board opened from the Atlas gets an **All diagrams** crumb at the front of `.pxd-crumbs`
   (`src/view/chrome.js:165`); clicking it is `history.back()`.
9. A state left by a reload is ignored: the Atlas does not open by itself on load.

A board that is not v2 opens the same way: Roam zooms to the block and Plexus mounts or offers it as it
does today.

## 6. Moving diagrams

`src/model/atlas-actions.js`. Writes go through `host.moveBlock` and `host.updateProps`; open sessions see
them through their own watches. One Undo in a toast for 10 s.

| Drop on | Writes |
|---|---|
| A board tile | `move` to the end of that board's cards (the order `insertOrder` gives, `src/session.js`), then merge `{ x, y, w, h }` into the moved block's existing `plexus` props: `x = bounds.x + bounds.w + 48`, `y = bounds.y` from the target's mini (`0, 0` when empty), `w` and `h` from `DEFAULT_BOARD_CARD` (320 by 220) unless the block already has them. If the target is not yet v2, stamp it first with `withBoardMarker` (`src/model/schema.js:264`). 2 or 3 mutations |
| A page container | `move` to the end of that page. If the block was nested, strip exactly its card keys (`x`, `y`, `w`, `h`, `color`, `collapsed`, `pinned`, `kids`, `look`, `fontSize`, `textColor`, `align`, `fill`, `border`, `landmark`, `glyph`, `size`: what `serializeItemLayout` writes for a card, `src/model/schema.js:202`) and keep every other key (`v`, `bg`, `bgColor`, `bgImage`, `lodZoom`, `dock`, `defaults`, `chips`, `follow`, `highlighterTags`, `native`, anything unknown). 1 or 2 mutations |
| Empty space of the container it is in, when nested | Move out: the block becomes the next sibling of its root board; card keys stripped. 2 mutations |
| Year, month, namespace, Recent, itself | Not a target |

Rules:

- Never into itself, into a board inside it (`ancestors`), or into a `follow` board.
- The props write is read-merge-write on the current props; unknown keys stay.
- A board that is not v2 can be moved; a move converts nothing.
- Arrows on the old parent board that pointed at the moved board stay as blocks and wait (the existing
  invalid-edge behaviour, `src/model/board.js:403`); Undo makes them valid again.
- Undo restores parent, order and the exact previous props, and removes a v2 stamp the move added.
- After a move the index updates at once, the map lays out again with a 180 ms slide, and the minis of the
  old and new parents are read again.
- Drag feedback: a ghost of the tile follows the pointer; the target shows an outline and a line of text
  (`Move into Reading list`, `Move to page Brownies`, `Move out to Brownies`); the canvas pans when the
  pointer nears an edge; Esc cancels.

## 7. Sidebar entry

`src/view/atlas-tab.js` (start code). `<div class="log-button pxd-atlas-nav" role="button" tabindex="0">`
with the Plexus glyph and the text **Plexus Diagrams**, inserted as the next sibling of
`.rm-left-sidebar__all-pages` inside `.roam-sidebar-content` (fallbacks in order: after
`.rm-left-sidebar__graph-overview`, after `.rm-left-sidebar__daily-notes`, before
`.starred-pages-wrapper`). Live AI inserts after Daily Notes, so the two do not collide.

Roam keeps `.roam-sidebar-content` mounted through collapse, reopen and navigation (0 `childList`
mutations measured), so there is no observer: the entry is inserted at load (short retry while the sidebar
has not mounted) and the existing `reconcile()` re-inserts it when `isConnected` is false.

Click or Enter toggles the Atlas. Setting **Plexus Diagrams in the left sidebar** (`atlas-tab`, on by
default) removes the entry. Also: command palette **Plexus: All diagrams** and the same line in the Plexus
command sheet.

## 8. Every diagram is a Plexus board, by default

- `auto-enhance` default becomes `true` in both builds (`src/settings.js:88`). `initializeSettings` seeds a
  default only where nothing is stored, so a value a user already has is kept.
- The setting's behaviour is unchanged: an empty diagram opens as a Plexus board and nothing is saved until
  it changes; a diagram that already has Roam shapes keeps Roam's view with the Open as Plexus board
  button, and Convert all (section 9) is the one-step way to bring those over.
- Changes with it: `test/extension.test.js:68`, `test/auto-enhance-213.test.js:14-18`,
  `test/depot-build.test.js:158-165`, README lines 43, 46, 542, 631, the CHANGELOG.

## 9. Convert all

Command **Plexus: Convert all Roam diagrams to Plexus boards** (palette and command sheet).

1. Reads the index and, for each diagram that is not v2 and not `restored`, plans the import
   (`planImport`, `src/host/migrate.js:468`) to get an exact write count: `1` for an empty diagram or one
   with stored layout, otherwise groups + nested group moves + 2 per grouped node + root nodes + edges +
   the Connections container + 1.
2. Dialog: how many diagrams (with shapes, empty), how many writes, the time estimate, what is skipped
   (restored ones) and what it does not touch (Roam's own diagram data; Restore native still works per
   board). Convert, Cancel.
3. Converts one diagram at a time through `session.enhance()`, the code behind Plexus: Enhance, under a
   token bucket of 600 writes a minute (Roam's limit is 1,500 across all extensions), and waits while
   Roam's sync indicator shows unsaved work.
4. Progress toast: `Converting 7 of 21` and Stop. Stop finishes the current diagram and leaves the rest.
5. Summary toast: converted, skipped, failed. A failed diagram stays as it was. The index refreshes.

`src/model/convert-all.js` holds the planner and the pacer (pure, clock injected).

## 10. Units, files, interfaces

| Unit | Files | Starts |
|---|---|---|
| A. Data | `src/model/atlas-index.js`, `src/model/atlas-actions.js`, `src/model/convert-all.js`, additions to `src/host/roam.js` (`listDiagramBlocks`, `pullBoardMinis`, `listBoards` on the fast read), the `auto-enhance` default with its tests and README lines, tests | Now |
| B. View | `src/model/atlas-layout.js`, `src/view/atlas-view.js` (and helpers `src/view/atlas-*.js`), `drawBoardPreview` in `src/view/board-preview-canvas.js`, `src/css/atlas.css`, tests | Now |
| C. Shell | `src/view/atlas-tab.js`, wiring in `src/feature.js` (index, prewarm, touch and recent hooks, history, open cover, forced full screen, All diagrams crumb), commands, convert-all dialog and runner, the `atlas-tab` setting and speed flags, a lazy piece `atlas` in `scripts/pieces.mjs`, README, CHANGELOG, perf budgets, a live stress scenario | After A and B merge |

Only the tab, the recent list and the wiring are start code; index, layout, view, actions and convert-all
live in the lazy piece (static imports only, factories `DEFERRED`, hooks `PASSIVE`, `scripts/pieces.mjs`).
The Depot bundle has no pieces and no `eval`; nothing here may need either.

```js
// Unit A
createAtlasIndex({ host, known, timers, flags, now }) → {
  entries(): Entry[]                      // current array, never null; replaced, not mutated
  get(uid): Entry | null
  version(): number                       // bumps on any change
  subscribe(fn): () => void               // fn({ membership: boolean, minis: uid[] })
  prewarm(): void                         // idempotent; idle sliced
  refresh({ visible }): Promise<void>     // read 1, then read 2 for visible stale minis
  touch(uid): void                        // mini stale
  touchAll(): void                        // membership stale
  applyMove(uid, patch): void             // optimistic entry patch after a move
  dispose(): void
}
// known(): string[] — uids start code already knows are diagrams (mounts, guard and virtual sets)

createAtlasActions({ host, index }) → {
  canDrop(uid, target): { ok: boolean, label: string }
  move(uid, target): Promise<{ label: string, undo(): Promise<void> } | null>
}   // target: { type: "board" | "page" | "out", uid }

planConvertAll({ entries, planFor }) → { items: [{ uid, writes, kind }], writes, skipped: [{ uid, reason }] }
createPacer({ perMinute, now, sleep }) → { take(n): Promise<void> }

// Unit B
layoutAtlas(entries, { recent, aspect }) → { nodes, bounds }
createAtlasView({ doc, win, index, actions, recent, settings, flags, perf,
                  onOpen, onOpenSidebar, onGoTo, onOpenPage, onNew, onConvert, onClose, say }) → {
  show({ focusUid }): void                // first paint inside this call
  hide(): void
  isOpen(): boolean
  zoomIntoTile(uid): Promise<void>        // resolves when the thumbnail fills the view
  focusTile(uid): void
  destroy(): void
}
```

`onOpen(uid)` and the others are called by the view and implemented by the shell; the view never touches
`history`, `location` or Roam.

## 11. Tests and gates

- Pure: index (rows to entries, daily detection, nesting, follow boards, display names, minis from pulled
  trees and from native nodes, diff), layout (grouping, order, wrapping, containers to depth 3, namespace
  rule, determinism, drop meaning), actions (every rule in section 6, exact writes, Undo), convert planner
  and pacer.
- View on the fake page with a recording fake 2D context (`test/fixtures/dom-stub.js` has none): first
  paint inside `show`, no host read before it, level of detail, culling, keys, search, drag states,
  teardown leaves nothing. Real `querySelectorAll` returns a NodeList (`test/nodelist-contract`).
- Pull patterns pass `test/children-cap`. `test/extension.test.js:56-67` lists every setting id.
- Budgets: a unit test fails above the `atlas` ceilings.
- Live, Readwisenotes bench window only: open (click to paint, long tasks, reads before paint), pan and
  zoom frame times, search, open a board and Back, one move and its Undo on a scratch page, convert-all
  on scratch diagrams, unload. Before and after numbers go in the release notes.
- `npm run check` passes.

## 12. Not in this release

Hand-arranged positions on the Atlas, multi-select moves, dropping onto a day that has no diagram yet,
renaming from the Atlas, a hover quick-access tree on the sidebar entry, leaving a board by zooming out,
mobile, a device cache of thumbnails.
