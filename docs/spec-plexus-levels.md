# Plexus Atlas levels: pages inside pages (3.53.0)

Draft 2, 2026-12-07. Builds on `docs/spec-plexus-atlas.md` (3.51.0) and the top bar button (3.52.0).
Base: branch `feat/atlas-levels` from `a0c3cc20`. Research: `~/wo/pxd-atlas/research-levels.out.md`.
Review of draft 1 (folded in here): `~/wo/pxd-atlas/levels-spec-review.out.md`.

## 1. What it is

The ask, in Svy's words: when he opens a page in the diagram view he wants to stay there, see that
page's diagrams, and make a page under it, "kinda like Heptabase", "intuitive and the Roam way", so
that pages and diagrams nest "without overcrowding the all diagram board". Navigating to a page and
navigating to a diagram must look different, "and when navigating to a diagram, it should always be
full screen".

Today a click on a page header in the Atlas leaves the Atlas for Roam's page view (outline, boards
inline). This release changes that into two kinds of place:

- **A level** is the Atlas showing one page: its diagrams, the pages under it, and buttons to make
  either. A click on a page enters its level. The Atlas stays; a breadcrumb grows.
- **A board** is a diagram opened full screen. A click on a diagram tile opens it, from anywhere.

The hierarchy is Roam's own: namespace page titles (`Projects/Alpha`). Nothing new is stored, in the
graph or on the device: no attribute, no block prop, no marker, no list of titles. Entering a level
reads and writes nothing.

Two parts that can ship apart: **levels** (sections 3 to 9) and **full screen** (section 10).

## 2. Words in the UI

`All diagrams` (the root), `page`, `sub-page`, `namespace` (a prefix with no page of its own),
`diagram`, `Open page` (leave for Roam's page view). Never "folder", "space" or "collection".

## 3. Names: where the hierarchy comes from

### Splitting a title

`splitTitle(title)` splits on `/`. The title is a namespace path only when it has no line break and
no `[[` or `]]`, every part is non-empty, and no part starts or ends with white space. Otherwise it
is one name (`A / B`, `https://x.y/z`, `/x`, `x/`, a multi-line title). `splitTitle` of a non-string
or empty title is `[]`. `parentTitle(title)` is `null` for fewer than two parts, else the parts but
the last joined by `/`. A parent need not exist as a page.

### What is in memory

1. **Diagram entries** (exists): each has `pageTitle`, `pageUid`, `day`, `parent`. Free.
2. **Namespace titles** (new): every page title that contains `/`, read with one query,
   `host.listNamespaceTitles()`:
   `data.fast.q("[:find [?t ...] :where [_ :node/title ?t] [(clojure.string/includes? ?t \"/\")]]")`
   (falls back to `data.q`; `[]` on failure). Titles only: a page uid is resolved with
   `host.pageUid(title)` when an action needs it (0.1 ms).
3. **Top-level names that are not a diagram's page** (few): whether such a page exists,
   `host.pagesExist(titles)` (one `pull_many` on `[:node/title t]`, 0.7 to 1.6 ms for 42).
4. **Made this session**: titles of pages the Atlas created since load. Memory only.

The index owns 2, 3 and 4 as a **name tree** (`src/model/atlas-names.js`).

`names.has(title)` is `true` (the title is in 2, or was added, or is a diagram's page, or 3 found
it), `false` (2 is loaded and the title has a `/` and is not in it; or 3 checked it and it is
missing), or `null` (not known yet). The UI treats `null` as a page until it knows better; the shell
checks an entered level's own title in the task after the paint when it is `null`.

### When names are read (`index.readNames()`)

Measured on the bench graph (3,497 titles with `/`): the query 11 to 18 ms, building the tree
8.6 ms, the existence check about 1 ms. So it is never one slice:

- Slice 1: the query alone. One Roam query that cannot be split, like Read 1's 15 ms.
- Next slices: build the tree in chunks of 8 ms at most, then `pagesExist`. The build is skipped when
  the titles are the same as last time. `{ names: true }` is emitted only when something changed.

It runs in the idle prewarm after Read 1's slices, and after an open in idle slices after Read 1's
task. Refreshes on window focus and pointer return read names at most once in 10 s. After a page is
made in the Atlas the title is added at once, with no read.

Never per keystroke, never during a drag, never inside a click, never in the same task as Read 1.

## 4. What each place shows

### The page tree

From the entries that are top level (no parent board) and not on a daily page, build a tree keyed by
title parts. Each node has `own` (diagrams on the page with exactly that title) and `kids` (child
nodes that hold a diagram somewhere below).

### Root (`All diagrams`)

`Recent` and `Daily notes` are unchanged. `Pages` holds one item per top-level node, alphabetical,
drawn by these rules in order:

1. **Skip an empty link.** While the node has no `own` diagram, exactly one kid, and no title made
   this session at or below it, show the kid in its place, labelled with its full title
   (`Projects/Alpha`). A lone namespaced page keeps looking the way it does today.
2. **Small leaf: page container.** No kid and at most `PAGE_OPEN_MAX = 6` diagrams on the page,
   counting the boards nested inside its boards: a container with its tiles, as today. A page with
   one board that holds many nested boards is a stack (rule 3), not a wall of tiles.
3. **Everything else: page stack.** One card the size of a tile (220 by 162).

A title made this session whose first part has no diagram below it adds that first part to `Pages`
as a stack until the Atlas is reloaded.

The root is laid out from the diagram entries and the made-this-session set only, so it does not
move when names arrive. The namespace containers of 3.51.0 are gone.

### A level (a page or a namespace)

No skipping inside a level: every direct child is shown as itself. Three sections, stacked
vertically at one width chosen from the viewport (no search over widths), each left out when empty:

1. **Diagrams** (`section:diagrams`): the page's own top-level diagrams as tiles, in outline order;
   a board nested in a board is a container, as today.
2. **Sub-pages** (`section:subpages`): direct children that hold a diagram at or below them, and
   direct children at or above a title made this session, as stacks, alphabetical.
3. **Empty sub-pages** (`section:empty`): the other direct children from the name tree as chips (a
   pill, 168 by 28, name ellipsised), alphabetical, 24 at most, then a `+ N more` chip that shows
   them all for this level until the Atlas closes.

Section 3 is last so that tiles and stacks do not move when names arrive after the paint.

A level with nothing in it shows a DOM block centred over the canvas: the page name, `New diagram`
and `New sub-page` buttons, and a quiet `Open page`. When `names.has(level)` is `false` the name
line reads `Namespace · no page yet` and the quiet button reads `Create & open page`. If that
happens to a level that was a page when it was entered (deleted or renamed elsewhere), the line
reads `This page was deleted or renamed`.

### Stack, tile, chip at a glance

- **Tile** (diagram): one flat card, live preview, `12 cards · 3 boards`.
- **Stack** (page): two sheet edges behind the card (4 px up and right each), a page glyph, the
  name, a 2 by 2 mosaic of up to four previews (`samples`: own top-level diagrams in outline order,
  then diagrams below in page title then outline order), and `14 diagrams · 5 sub-pages`. With no
  diagram: a blank page glyph and `No diagrams yet`. A namespace (`has` is `false`): dashed outline
  and `Namespace · no page yet`. The whole card is the target.
- **Chip** (empty sub-page): a pill with the name; dashed for a namespace. The whole pill is the
  target.

Counts: diagrams are all entries on pages at or below the title (nested boards included);
sub-pages are direct children (`names.count` once loaded, else those with diagrams).

## 5. Moving between places

| Gesture | Result |
|---|---|
| Click a stack, a chip, or a page container's header | Enter that level |
| Double-click a page container's body (root) | Enter that level |
| Shift or Cmd/Ctrl-click one of those | Open the page in the right sidebar; the Atlas stays |
| Alt-click one of those | Open page: leave for Roam's page view |
| Click a tile | Open the board full screen (unchanged) |
| Click a crumb | Go to that level |
| Esc | Cancel a drag, else close a menu or popover, else clear the search, else go up one level, else (at the root) close |
| Close button, sidebar entry, top bar button, `Plexus Diagram: All diagrams` | Close the whole Atlas |
| Browser Back / Forward | Walk the places visited, in the order visited |

A double-click on a stack or chip does nothing more than its first click (it must not fit the map).
The `+ N more` chip only expands: no modifier, menu or drop. For a namespace with no page, the
sidebar and Open page gestures and menu items read `Create page and open` and make the page first
(`mainWindow.openPage` does nothing for a missing page).

**Toolbar in a level.** The title `Plexus Diagrams` becomes the breadcrumb
`All diagrams › Projects › Alpha`. Every crumb but the last is a button. More than four crumbs: the
first, a `…` button (goes to the deepest hidden one), the last two. Each crumb, the `Go to` chip and
the popover's prefix have a max width, an ellipsis and the full title as `title`. The region chips
(`Recent`, `Daily notes`, `Pages`) show at the root only. In a level the bar adds `Open page`
(Shift-click: right sidebar; `Create & open page` for a namespace) and `New sub-page`.
`New diagram` is always there; its tooltip names the page it will use.

**Transition.** Entering: the camera eases 160 ms into the clicked card or header, then the level's
layout replaces the map with its camera. Going up: the parent's layout is shown zoomed on the card
of the level just left (or on the first card below it when that level was skipped; with neither,
plain fit) and eases out to the parent's camera. With `atlasMotion` off or reduced motion: one
frame, no ease. Wheel and pinch never change level.

Input during the 160 ms enter ease: Esc or Back returns to the place being left, at the camera it
had, with the clicked card focused. Any other input (a pointer press, the wheel, a key, typing in
search, a toolbar button) finishes the entry first and then acts in the new level. Closing the Atlas
inside the ease keeps the camera the place being left had; a level never stores a camera from the
middle of an ease.

**Cameras.** The view keeps a camera and a focused node per level for the session. A level seen for
the first time is fitted. Coming back to a level (crumb, Esc, Back, returning from a board) restores
its camera and focus.

**Where the Atlas opens.**

- Sidebar entry, top bar button, command: the root.
- A board's `All diagrams` button: the place whose layout shows that board's tile
  (`view.levelOf(uid)`): the root when its tile is visible there, else its page's level. The tile is
  focused and marked.
- Back from a board: the level stored on the history entry, with the tile focused that once.
- At the root, when Roam under the Atlas is on a page that is not a daily page (or on a block of
  one), the bar shows a chip `Go to <page name>` that enters that page's level. `currentPage()` is
  called in the task after the paint, never in `show()`. The page it names is known to exist
  (`index.noteKnown(title, true)`), so a page with no diagram shows `Open page`, not `Create`.

**Right-click** on a stack, chip or page container header: `Open`, `Open page`, `Open in sidebar`,
`New diagram here`, `New sub-page`.

## 6. History

State on an Atlas entry: `{ pxdAtlas: token, level: string | null, depth: number }`. `depth` counts
Atlas entries from the Roam entry underneath: 1 for the entry `open()` pushes. The route keeps no
copy of `level` or `depth`: both are read from `history.state`.

- `open({ focusUid, level })`: as today; pushes `{ level, depth: 1 }` when the current entry is not
  ours. When it is ours (the Atlas was hidden by `leave()` and the navigation did not happen) it
  shows, and replaces the state with the new level and the **same depth** when the level differs.
- `setLevel(level, hints)` (enter, crumb, Esc up): a no-op when it is the current level. Else
  `pushState({ level, depth: depth + 1 })` with the unchanged URL, then the `show` effect with
  `{ level, ...hints }`. Synchronous: the level paints in the click's frame. At `depth >= 32` it
  replaces the current entry instead. (Verified in Chromium: 50 entries are kept, `go(-n)` past the
  start fires no `popstate`, a valid `go(-n)` fires exactly one with the landing entry's state.)
- `close()`: hide, then `history.go(-depth)` with `pendingBack` set, where today it calls
  `history.back()`. A 400 ms timer (cancelled by the landing `popstate` and by `dispose()`) clears
  `pendingBack` and calls `replaceState(null)` when no `popstate` came.
- `popstate`, in this order:
  1. `ours && again` (an `open()` came while our close was in flight): push
     `{ level: reopenLevel, depth: 1 }` when the landing entry is not ours, else replace that entry
     with `{ level: reopenLevel, depth: its depth }`. Show.
  2. `ours && !again` and the landing entry is ours (the depth had drifted): do not show; go back
     again by that entry's depth, four tries at most, then `replaceState(null)` and hide.
  3. Our token: `show({ back: true, tileUid, level: state.level })`. `tileUid` is `lastTile` only on
     the first return after `openTile` (the Atlas was not showing); `lastTile` is cleared then, and
     by `setLevel`, `open` and `close`.
  4. The rest as today.
- While `pendingBack` is set, `open({ level })` sets `reopen` and `reopenLevel` and `setLevel(level)`
  only updates `reopenLevel`; neither touches `history`.
- `hashchange()`, `openTile()`, `leave()`, `load()`: unchanged. A Roam navigation while a level is
  open hides it; Back returns to the level entry and shows it.
- After a reload at depth `d`, the `d - 1` entries below carry the old token: each Back there is a
  press that changes nothing (today there is at most one). Accepted.

**Accepted trade-off.** Going up (Esc, a crumb) is a new visit, as in a file browser: it pushes.
So Forward after going up does nothing, and Back at the root returns to the level just left, not out
of the Atlas. The close button, the sidebar entry and the top bar button always leave in one step.

`skipNavigate` is unchanged: level changes keep the hash, so the feature's `onNavigate()` is skipped.

## 7. Making pages and diagrams

**New sub-page** (in a level; there is no page button at the root in this release) opens a small
popover under the button: the prefix `Projects/Alpha/` in muted text, then a focused input. Enter or
`Create`:

- The name is trimmed. Refused, with one line under the input: empty; a part that is empty or has
  outer white space; `[[`, `]]`, `((`, `))` or a line break.
- `A/B` is allowed: one page `Projects/Alpha/A/B` is made; `…/A` stays a namespace.
- The view calls `onNewPage(fullTitle)`. The shell answers `{ ok, title, existed, reason }`: when
  the title exists (`names.has(title) === true`, else `host.pageUid(title)`), nothing is written and
  `existed` is true; else `host.createPage({ title })` (one write) and `index.noteCreated(title)`.
  On `ok` the view asks for the level (`onLevel(title)`). While the input's title is known to exist
  the button reads `Open`. Failure: a toast; the popover stays open with the text.

**New diagram** in a level makes an Untitled board as the last block of the level's page and opens
it full screen through the existing cover. A namespace with no page gets its page first
(`host.ensurePage(title)`). At the root: today's daily page, as now. As in 3.51.0 the writes start
in the click and the cover starts when `createBlock` resolves.

**A namespace's page** is made only by: New diagram there, a diagram dropped on it, or
`Create & open page`. Making `A/B` never makes `A`.

## 8. Moving diagrams

New drop targets for a dragged tile: a **stack**, a **chip** (not `+ N more`), and a **crumb** that
is a page or namespace (not `All diagrams`). The target is `{ type: "page", title }`;
`{ type: "page", uid }` keeps working as today.

- `canDrop(uid, { type: "page", title })` reads nothing: refused without a label when the diagram is
  a top-level block of that page (`e.pageTitle === title && !e.parent`); else
  `Move to page <title>`, or `Create page <title> and move here` when `names.has(title)` is `false`.
- `move` resolves the uid (`host.pageUid(title)`, else `host.ensurePage(title)` and
  `index.noteCreated(title)`), then runs the existing page move (last block of that page, one Undo)
  and passes `pageTitle: title` to `index.applyMove`, so a diagram moved to a page that had none
  shows in that page's level. The result gains `created`.
- Undo moves the block back and leaves a page the move created.
- Crumb rects are read once when the drag starts. The view's target key includes the title.

Not in this release: dragging a stack or chip (renaming a page into another). `data.page.update`
leaves every `Old/…` descendant behind and rejects when the new title exists.

## 9. Search and keys

Search covers every diagram in the graph, as today, and keeps its text across levels.

- In the place shown: matching tiles as today. A stack matches when its own name matches or a
  diagram below it matches; it carries a number only when diagrams below it match. A chip matches by
  name: while the search has text, up to 24 matching chips are laid out, then `+ M more`. Everything
  else dims.
- The count is of diagrams: `M of total` at the root, as today; `N here · M in all` in a level,
  where `N` is matches at or below the level.
- Nothing matches in the place shown and `M > 0`: a button `M in All diagrams` goes to the root with
  the text.
- The camera fits the matches in this place. Enter opens the focused tile, or enters the focused
  stack or chip.

Arrow keys move the focus over tiles, stacks and chips. `0` fits the level. Typing starts a search.
No Roam read per keystroke; work per keystroke follows the nodes drawn, never the number of titles.

## 10. A diagram always opens full screen

Reading a page that holds a board is not navigating to a diagram: that stays inline. Full screen is
only ever entered by this code on the zoomed route (Roam's main window on the board's own block);
a board that is inline on a page is never put in full screen where it stands.

`openDiagram(uid)` in `src/feature.js`:

1. A primary main-window mount of that board exists (`!isSecondaryMount(rec)`) and the route is
   zoomed on it (`!routeLeftZoomedDiagram(rec.uid)`): `setFullscreen(rec, true)`.
2. Else arm the one-shot full screen (`atlasShell.forceFullscreen(uid)`, the mechanism behind
   `takeForcedFullscreen`) and `host.openBlock(uid)`.

Two rules make 2 hold: `onNavigate()` enters full screen for a primary mount whose route became
zoomed when `fullscreen-on-zoom` is on **or** the one-shot is armed for it; and code that waits for
the board after `openDiagram` (`waitOpenMount` in `openPublic`, `openNestedConnection`) accepts only
a mount whose route is zoomed, so it never aims at the inline mount that is going away.

| Path | Today | 3.53.0 |
|---|---|---|
| Atlas tile, Atlas New diagram | full screen | unchanged |
| `openPublic(boardUid)`, not sidebar (Trails, Show on board, `PlexusDiagram.open`) | reuses an open main mount as it is; scrolls to a sleeping one; else `openPage(pageUid)`, inline | `openDiagram(boardUid)`, then `aimMount` on the zoomed mount |
| `openNestedConnection(boardUid, edgeUid)` | reuses an open main or sidebar mount; else `openPage(pageUid)`, inline | a zoomed main mount or a sidebar mount of the root is reused as today; else `openDiagram(root)`, then `enterNested` |
| `openViewTarget`, not Shift (saved view chip) | `revealMain` + `deepLinkTo(pageUid)`, inline | `revealMain`, then `openDiagram(boardUid)`; the stashed view still applies on mount |
| `openImageTarget`, board target, not Shift | `revealMain` + `deepLinkTo(pageUid)`, inline | `revealMain`, then `openDiagram(boardUid)` |
| PDF pin, mode `board` | `openPage(page)`, inline | `openDiagram(board.uid)` |
| Boards panel `openBoardByUid` (after its `sendPending` branch) | `openBlock`, follows the setting | `openDiagram(uid)` through a callback from the feature |
| Card menu `openOwnPage` (a board card's own block) | `openBlock`, follows the setting | the same callback |
| `Plexus Diagram: New whiteboard here` | `openBlock`, follows the setting | `openDiagram(uid)` |
| `navigate()` to a nested diagram that is not enhanced | `openBlock`, follows the setting | `openDiagram(target)` |
| `onOpenBoard` (double-click, Enter, menu Open on a nested board card) on a primary main mount that is inline | in place, stays inline | `openDiagram(root of that mount)`, then enter the trail (and focus) on the zoomed mount, as `openNestedConnection` does |
| The same on a zoomed or full screen mount, or on a secondary or sidebar mount | in place | unchanged |
| Roam's own block zoom (bullet, `((ref))`, Back to a zoomed diagram) | follows `fullscreen-on-zoom` | unchanged |
| A diagram in a page being read, a daily note, linked references | inline | unchanged |
| Right sidebar (`sidebar: true`, Shift-click paths) | inline in the sidebar | unchanged |
| The board toolbar's own full screen button on an inline board | toggles where it stands | unchanged |

`src/relchips.js` keeps its page deep link for a host without `openNested`; the feature always
passes `openNested`. Roam's route `#/app/<graph>/diagram/<uid>` is not used.

## 11. Speed contract

| Interaction | In memory before the click | After the paint | Budget |
|---|---|---|---|
| Prewarm (idle) | nothing | Read 1, thumbnails, names (section 3) | the names query is one slice; every other slice 12 ms at most; no timer left |
| Enter a level | entries; names if read | names if missing; `ensureMinis` for what shows | first frame under 8 ms script; no Roam read before it |
| Crumb, Esc up, Back | layout inputs, the level's camera | nothing | one frame, under 6 ms script |
| Type in search | diagram keys, name tree | nothing | under 4 ms a keystroke; at most 24 chips laid out |
| New sub-page | name tree for the duplicate check | one `page.create`; the level paints the frame after it resolves | popover opens under 2 ms |
| New diagram in a level | level title | `ensurePage` (0 or 1 write), `createBlock`, then the cover | as 3.51.0: the cover starts when the block exists |
| Drag onto a stack, chip, crumb | target title | on drop: uid, the move | no Roam read during the drag; frame under 4 ms |

Layout cost follows the number of diagrams and of nodes drawn, never the number of titles: a
namespace with 2,401 sub-pages lays out 24 chips, its count is the name tree's stored child count,
and `names.kids(prefix)` is sorted once and cached. `+ N more` opened lays the chips out in one pass.

Closed, the Atlas still costs nothing: no listener, timer or observer is added by this release.
Nothing readable is written to the device (the parent spec's rule for encrypted graphs).

## 12. Roam data model: what was checked

Read `attributes-data-model-new.md` and `data-model.md` in the docs mirror.

- A page is an entity with a unique `:node/title`; a namespace is only a `/` in that string, with no
  parent edge. So the hierarchy is derived from titles and nothing else.
- No `Name::` block is written or read, so no harc is created or bent. No block is a bare page ref
  made by us. No `roam/meta::`. No `:block/props` on a page.
- New sub-page is `data.page.create` with a title. It rejects a duplicate title, so the Atlas
  checks first and offers `Open`. A title under a level always has a `/`, so it can never be a
  daily note title.
- A diagram move is the block move of 3.51.0.

## 13. Units, files, interfaces

Units A, B and FS are built at the same time in separate checkouts. C follows their merge.

### Unit A: names, index, host reads, history, actions

`src/model/atlas-names.js` (new, pure; imported by `atlas-index.js` and `atlas-layout.js` only):

```js
splitTitle(title) → string[]
parentTitle(title) → string | null
createNameTree() → {
  load(titles) → boolean,          // the titles with "/"; true when anything changed; keeps add()-ed titles
  setKnown(existing, missing),     // top-level titles checked by pagesExist or seen as a diagram's page
  add(title),                      // a page known to exist: made here, or named by currentPage
  has(title) → true | false | null,
  kids(prefix) → string[],         // direct children, FULL titles, existing or implied by a deeper title,
                                   // sorted as cmpText in atlas-layout.js sorts, cached until the tree changes
  count(prefix) → number,          // stored, not walked
  loaded() → boolean, ver() → number }
```

`src/host/roam.js`: `listNamespaceTitles() → string[]`, `pagesExist(titles) → string[]`.

`src/model/atlas-index.js`: `names()`, `readNames({ force })`, `touchNames()`, `noteCreated(title)`
(adds to the tree and to `created`), `noteKnown(title, exists)`, `created() → Set<string>`. Each
emits `{ names: true }` when the tree or the set changed. Titles sent to `pagesExist`: first parts
of namespaced diagram page titles and of created titles that are not themselves a diagram's page.

`src/model/atlas-route.js`: section 6. `open({ focusUid, level })`, `setLevel(level, hints)`,
`level()`, `depth()`; the `show` effect receives `{ focusUid, tileUid, back, level, ...hints }`.
Start code: it must not import `atlas-names.js` or `atlas-layout.js`.

`src/model/atlas-actions.js`: section 8.

### Unit B: layout, drawing, view

`src/model/atlas-layout.js` (imported by the view only; never by start code):

```js
export const PAGE_OPEN_MAX = 6, STACK_W = 220, STACK_H = 162, CHIP_W = 168, CHIP_H = 28, CHIP_MAX = 24;
layoutAtlas(entries, { recent, aspect, level = null, names = null, created = null, allChips = false, chipFilter = null })
  → { nodes, bounds, byId, tileOf, arrangement, level }
levelOfDiagram(entries, uid, { created }) → string | null    // null: its tile shows at the root
crumbsOf(level) → [{ title, label }]                         // root not included
```

Nodes: stack `{ id: "stack:<fullTitle>", type: "stack", role: "page" | "namespace", title (the label
shown), fullTitle, exists (true | false | null), diagrams, subPages, samples: uid[], drop: { type:
"page", title: fullTitle } }`; chip `{ id: "chip:<fullTitle>", type: "chip", role: "page" |
"namespace", title, fullTitle, drop }`; more `{ id: "chip:more", type: "chip", role: "more", title:
"+ N more", moreCount, drop: null }`; section containers `section:diagrams`, `section:subpages`,
`section:empty` with `role: "region"`. Page containers always carry `fullTitle`, so the draw code
records a tooltip only when the name was clipped or differs from what is drawn. `hitTest` returns
part `"body"` for stacks and chips. `neighbourTile` walks tiles, stacks and chips. `chipFilter` is
the search's word list: only matching chips are laid out, 24 at most.

`src/view/atlas-draw.js`, `src/view/atlas-view.js`, `src/css/atlas.css`:

```js
createAtlasView({ …,                               // every option of 3.52.0 stays
  currentPage,                                     // () => { title } | null; called after a paint only
  onLevel(level, { fromId }),                      // ask for another level; null is the root
  onOpenPageTitle(title, { sidebar }),             // Open page; the shell makes a missing page first
  onNewPage(fullTitle) → Promise<{ ok, title, existed, reason }>,
  onNew({ pageTitle }) })                          // pageTitle null at the root
view.show({ focusUid, level, fromId, back })       // closed: opens at that level, no ease. Open at another
                                                   // level: the transition. Open at the same: focus only
view.level() → string | null
view.levelOf(uid) → string | null                  // levelOfDiagram over the entries now
view.nodeScreenRect(id)                            // beside tileScreenRect and containerScreenRect
```

The view never touches `history`. It holds: the camera and focus per level, the levels whose
`+ N more` is open (cleared on `hide()`), the popover. With no `onLevel` option it changes level by
itself; with no `onOpenPageTitle` it falls back to `onOpenPage(uid)` when the node has a uid. So the
view works with the 3.52.0 shell until Unit C. `requestMinis` includes the `samples` of the stacks
on screen.

### Unit FS: full screen (section 10)

`src/feature.js`, `src/view/board-view.js` (one callback for `openBoardByUid` and `openOwnPage`),
`src/atlas-shell.js` (`forceFullscreen(uid)` only).

### Unit C: shell, docs, version (after A, B and FS are merged)

`src/atlas-shell.js`: the `show` effect passes `{ focusUid, level, fromId, back }` to `view.show`;
`open({ focusUid })` builds, then opens at `view.levelOf(focusUid)`; `onLevel` calls
`route.setLevel`, then in the next task checks the level's title when `names.has` is `null`;
`onNewPage`; `onOpenPageTitle`; `currentPage` (the page of the uid in the route, `null` for a daily
page); `newDiagram({ pageTitle })`. `src/feature.js` `createAtlasBoard({ pageTitle })`.
`atlas-layout.js` drops its private `splitTitle` for the import. README, CHANGELOG 3.53.0,
`package.json`, `tools/live/stress/scenarios/atlas.mjs` (level timings).

Start code must still not contain the string `pxd-atlas`, and the core bundle must not contain
`atlas-names.js` or `atlas-layout.js` (a build test asserts both).

## 14. Tests and gates

- Names: every splitting case in section 3; `has` in its three states; `kids` order and cache;
  2,401 children built in chunks of 8 ms at most.
- Layout: the three root rules; made-this-session cases (a sibling under a skipped prefix, a new
  top-level namespace, ancestors promoted in a level); no skipping in a level; a 2,401-child
  namespace lays out 24 chips in under 4 ms; the root is the same before and after names load.
- History: enter two levels then close; enter, open a tile, Back three times (`tileUid` passed
  once); Esc up at depth 3 then Forward; a Roam navigation at depth 2 then Back; `open({ level })`
  and `setLevel` while a close is in flight; the cap; a `go` that fires nothing; a drifted depth;
  `open` on our own entry keeps the depth.
- View: every row of the gesture table; the Esc ladder; popover validation; drop on stack, chip,
  crumb and namespace; search counts and the 24 cap; nothing left after `hide()`.
- Full screen: one test per row of the table in section 10, changed and unchanged.
- `npm run check` 0 fail; `npm run size`; `npm run verify:generated`.
- Host live checks on the bench graph with scratch pages only (`Plexus Atlas scratch <timestamp>`
  and pages under it, deleted afterwards): the flow in section 1, Back and Forward, close from depth
  3, a drop that creates a page, each changed row of section 10, timings against section 11.

## 15. Not in this release

A New page button at the root (a top-level page is made with Roam's Find or Create; `Go to <page>`
then enters it). Remembering an empty top-level page in the Atlas after a reload. Renaming a page
into another by drag. A level for a daily note. Custom order or positions for stacks. Skipping the
dead Back presses after a reload. Going up with `history.back()`.

## 16. Defaults taken, for Svy to overrule

1. The sidebar entry and top bar button open the root, with the `Go to <page>` chip, not the level of
   the page under the Atlas.
2. At the root, a page with at most 6 diagrams (boards nested in its boards count) and no page with
   diagrams below it keeps showing its tiles; bigger pages and namespaces fold into stacks.
3. Opening a nested board from a board that is inline on a page goes to that board full screen.
4. No New page button at the root in this release; sub-pages are made inside a page's level.
5. Going up a level is a new step in Back's history, as in a file browser.
