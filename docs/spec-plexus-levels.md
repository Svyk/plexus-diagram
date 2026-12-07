# Plexus Atlas levels: pages inside pages (3.53.0)

Draft 1, 2026-12-06. Builds on `docs/spec-plexus-atlas.md` (3.51.0) and the top bar button (3.52.0).
Base: branch `feat/atlas-levels` from `a0c3cc20`. Research: `~/wo/pxd-atlas/research-levels.out.md`.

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

The hierarchy is Roam's own: namespace page titles (`Projects/Alpha`). Nothing new is stored in the
graph: no attribute, no block prop, no marker. Entering a level reads and writes nothing.

## 2. Words in the UI

`All diagrams` (the root), `page`, `sub-page`, `namespace` (a prefix with no page of its own),
`diagram`, `Open page` (leave for Roam's page view). Never "folder", "space" or "collection".

## 3. Names: where the hierarchy comes from

### Splitting a title

`splitTitle(title)` splits on `/`. The title is a namespace path only when every part is non-empty
and no part starts or ends with white space. Otherwise it is one name (`A / B`, `https://x.y/z`,
`/x`, `x/`). A page's parent is the title without its last part. A parent need not exist as a page.

### What is in memory

1. **Diagram entries** (exists): each has `pageTitle`, `pageUid`, `day`, `parent`. Free.
2. **Namespace titles** (new): every page title that contains `/`, read with one query,
   `host.listNamespaceTitles()`:
   `data.fast.q("[:find [?t ...] :where [_ :node/title ?t] [(clojure.string/includes? ?t \"/\")]]")`
   (falls back to `data.q`). Measured 10.4 ms median for 3,497 titles on the bench graph (no
   `:block/uid` join; with the join it was 73 to 91 ms). Titles only: a page uid is resolved with
   `host.pageUid(title)` when an action needs it (0.1 ms).
3. **Top-level names with no diagram of their own** (few): whether such a page exists, one
   `host.pagesExist(titles)` (`pull_many` on `[:node/title t]`, 1.4 ms for 30) in the same slice.
4. **Kept pages** (new, this device): titles of top-level pages made in the Atlas that hold no
   diagram yet, `localStorage` key `plexus-diagram:atlas-pages:<graph>`, newest first, 24 at most.
   A title leaves the list when the page has a diagram or `pagesExist` says it is gone.

The index owns 2 and 3 as a **name tree** (`src/model/atlas-names.js`): prefix to direct children,
and which prefixes exist as pages.

### When 2 and 3 are read

- In the idle prewarm, as one slice after Read 1.
- On every open, in a task after the first paint, after Read 1 (never before the paint).
- After a page made in the Atlas: added to the tree at once, no read.

Never per keystroke, never during a drag, never inside a click.

## 4. What each place shows

### The page tree

From the entries that are top level (no parent board) and not on a daily page, build a tree keyed by
title parts. Each node has `own` (diagrams on the page with exactly that title) and `kids` (child
nodes that hold a diagram somewhere below). The name tree adds children with no diagram.

**How a node with diagrams is drawn**, at the root and inside a level, by one function:

1. **Skip empty links.** While the node has no `own` diagram and exactly one kid, show that kid in
   its place, labelled with the path from where it is shown (`Alpha/Notes`). A lone namespaced page
   keeps looking the way it does today.
2. **Small leaf: page container.** No kid and at most `PAGE_OPEN_MAX = 6` own diagrams, and the
   place is the root: a container with its tiles, as today.
3. **Everything else: page stack.** One card the size of a tile (220 by 162).

Inside a level every sub-page is a stack (rule 2 applies at the root only), so "flat card = diagram,
stacked card = page" holds everywhere below the root.

### Root (`All diagrams`)

`Recent` and `Daily notes` are unchanged. `Pages` holds one item per top-level node (after rule 1),
alphabetical, plus a stack for each kept page. The namespace containers of 3.51.0 are gone: a
namespace with diagrams under two or more pages is a stack.

The root is laid out from the diagram entries and the kept list only, so it never moves when the
name tree arrives.

### A level (a page or a namespace)

Three sections, each left out when empty, in this order:

1. **Diagrams**: the page's own top-level diagrams as tiles, in outline order; a board nested in a
   board is a container, as today.
2. **Sub-pages**: direct children that hold a diagram below them (after rule 1), and any sub-page
   made in this session, as stacks, alphabetical.
3. **Empty sub-pages**: the other direct children from the name tree as chips (a pill, 168 by 28,
   name ellipsised), alphabetical, 24 at most, then a `+ N more` chip that shows them all for this
   level until the Atlas closes.

Section 3 is last so that tiles and stacks do not move when the name tree arrives after the paint.

A level with nothing in it shows, centred: the page name, `New diagram` and `New sub-page` buttons,
and a quiet `Open page`.

### Stack, tile, chip at a glance

- **Tile** (diagram): one flat card, live preview, `12 cards · 3 boards`.
- **Stack** (page): two sheet edges behind the card (4 px up and right each), a page glyph, the
  name, a 2 by 2 mosaic of up to four previews from its subtree (own diagrams first), and
  `14 diagrams · 5 sub-pages`. With no diagram: a blank page glyph and `No diagrams yet`. A
  namespace with no page: dashed outline, `Namespace · no page yet`. The whole card is the target.
- **Chip** (empty sub-page): a pill with the name. The whole pill is the target.

Counts: diagrams are all entries on pages at or below the title (nested boards included);
sub-pages are direct children (from the name tree once loaded, else those with diagrams).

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
| Close button, sidebar entry, top bar button, `Plexus: All diagrams` | Close the whole Atlas |
| Browser Back / Forward | Walk the levels visited; leave the Atlas when the root's entry is passed |

**Toolbar in a level.** The title `Plexus Diagrams` becomes the breadcrumb
`All diagrams › Projects › Alpha`. Every crumb but the last is a button. More than four crumbs: the
first, a `…` button (goes to the deepest hidden one), the last two. The region chips (`Recent`,
`Daily notes`, `Pages`) show at the root only. In a level the bar adds `Open page` (Shift-click:
right sidebar; for a namespace with no page it reads `Create & open page`) and `New sub-page`; at
the root it adds `New page`. `New diagram` is always there; its tooltip names the page it will use.

**Transition.** Entering: the camera eases 160 ms into the clicked card or header, then the level's
layout replaces the map with its camera. Going up: the parent's layout is shown zoomed on the child's
card and eases out to the parent's camera. With `atlasMotion` off or reduced motion: one frame, no
ease. Wheel and pinch never change level.

**Cameras.** The view keeps a camera and a focused node per level for the session. A level seen for
the first time is fitted. Coming back to a level (crumb, Esc, Back, returning from a board) restores
its camera and focus.

**Where the Atlas opens.**

- Sidebar entry, top bar button, command: the root.
- A board's `All diagrams` button: the place whose layout shows that board's tile
  (`levelOfDiagram`): the root when its tile is visible there, else its page's level. The tile is
  focused and marked.
- Back from a board: the level stored on the history entry, with the tile focused.
- At the root, when Roam under the Atlas is on a page that is not a daily page, the bar shows a
  chip `Go to <page name>` that enters that page's level. It is read in the task after the paint.

**Right-click** on a stack, chip or page container header: `Open`, `Open page`, `Open in sidebar`,
`New diagram here`, `New sub-page`.

## 6. History

State on an Atlas entry: `{ pxdAtlas: token, level: string | null, depth: number }`. `depth` counts
Atlas entries from the Roam entry underneath: 1 for the entry `open()` pushes.

- `open({ level })`: as today; pushes `{ level, depth: 1 }` when the current entry is not ours. When
  it is ours (the Atlas was hidden by `leave()` and the navigation did not happen), it shows and
  replaces the state when the level differs.
- `setLevel(level)` (enter, crumb, Esc up): a no-op when it is the current level. Else
  `pushState({ level, depth: depth + 1 })` with the unchanged URL, then the `show` effect with that
  level. Synchronous: the level paints in the click's frame. At `depth >= 32` it replaces the
  current entry instead (Chrome keeps 50 entries; past that the Roam entry underneath is evicted and
  `go(-depth)` does nothing).
- `close()`: hide, then `history.go(-depth)` with `pendingBack` set, where today it calls
  `history.back()`. If that landing `popstate` is another Atlas entry of this load (depth drifted),
  go back again by that entry's depth; four tries at most, then `replaceState(null)` and stop.
- `popstate` with our token: `show({ back: true, tileUid: lastTile, level: state.level })`. The rest
  of the function is unchanged, as are `hashchange()`, `openTile()`, `leave()`, `load()`.
- Roam navigation while a level is open (a sidebar link): `hashchange()` hides, as today. Back then
  returns to the level entry and shows it.
- After a reload at depth `d`, the `d - 1` entries below carry the old token: each Back there is a
  press that changes nothing (today there is at most one). Accepted.

`skipNavigate` is unchanged: level changes keep the hash, so the feature's `onNavigate()` is skipped.

## 7. Making pages and diagrams

**New sub-page** (level) and **New page** (root) open a small popover under the button: the prefix
`Projects/Alpha/` in muted text, then a focused input. Enter or `Create`:

- The name is trimmed. Refused, with one line under the input: empty; a part that is empty or has
  outer white space; `[[`, `]]`, `((`, `))` or a line break.
- `A/B` is allowed: one page `Projects/Alpha/A/B` is made; `…/A` stays a namespace.
- The full title exists (name tree, or `host.pageUid(title)` at submit): the button reads `Open` and
  enters that level. Nothing is written.
- Else `host.createPage({ title })` (one write), the title joins the name tree and the session's
  created set (and the kept list when it is top level), and the Atlas enters the new level.
  Failure: a toast, the popover stays open with the text.

Daily notes have no level, so there is no sub-page of a day in this release.

**New diagram** in a level makes an Untitled board as the last block of the level's page and opens
it full screen through the existing cover. A namespace with no page gets its page first
(`host.ensurePage(title)`). At the root: today's daily page, as now.

**A namespace's page** is made only by: New diagram there, a diagram dropped on it, or
`Create & open page`. Making `A/B` never makes `A`.

## 8. Moving diagrams

New drop targets for a dragged tile: a **stack**, a **chip**, and a **crumb** that is a page or
namespace (not `All diagrams`). The target is `{ type: "page", title, uid? }`; `canDrop` compares by
title when there is no uid and reads nothing. On drop the action resolves the uid
(`host.pageUid`, else `host.ensurePage`) and runs the existing page move: last block of that page,
one Undo. The drag pill names it: `Move to Alpha`, or `Create page Alpha and move here` for a
namespace. Undo moves the block back and leaves a page it created (an empty page is harmless;
deleting one is not ours to do). Crumb rects are read once when the drag starts.

After a move the level is laid out again from the patched index (`applyMove`), as today.

Not in this release: dragging a stack or chip (renaming a page into another). `data.page.update`
leaves every `Old/…` descendant behind and rejects when the new title exists.

## 9. Search and keys

Search covers every diagram in the graph, as today, and keeps its text across levels.

- In the place shown: matching tiles as today. A stack is a match when its own name matches or a
  diagram below it matches; it shows the number of matching diagrams. A chip matches by name;
  matching chips past the 24 are shown while the search has text. Everything else dims.
- The camera fits the matches in this place. The count reads `3 here · 14 in all`.
- No match here and some elsewhere: a button `14 in All diagrams` goes to the root with the text.
- Enter: open the focused tile, or enter the focused stack or chip.

Arrow keys move the focus over tiles, stacks and chips. `0` fits the level. Typing starts a search.
No Roam read per keystroke: diagram keys and the name tree are in memory.

## 10. A diagram always opens full screen

One function in `src/feature.js`, `openDiagram(uid)`: when a main-window mount of that board is
already open, `setFullscreen(rec, true)`; else arm the one-shot full screen for that uid (the
mechanism behind `takeForcedFullscreen`, now set through `atlasShell.forceFullscreen(uid)`) and
`host.openBlock(uid)`.

| Path | Today | 3.53.0 |
|---|---|---|
| Atlas tile, Atlas New diagram | full screen | unchanged |
| `openPublic(boardUid)` not sidebar (Trails, Show on board, `PlexusDiagram.openBoard`) | `host.openPage(pageUid)`, inline | `openDiagram(boardUid)`, then `aimMount` as today |
| `openNestedConnection` | `host.openPage(pageUid)`, inline | `openDiagram(root)`, then `enterNested` |
| Boards panel `openBoardByUid` | `host.openBlock`, follows the setting | `openDiagram(uid)` |
| `Plexus: New whiteboard here` | `host.openBlock`, follows the setting | `openDiagram(uid)` |
| Double-click a nested board card on an inline board (main window) | stays inline | `setFullscreen(owner.rec, true)`, then `visit` |
| Roam's own block zoom (bullet, `((ref))`, Back to a zoomed diagram) | follows `fullscreen-on-zoom` | unchanged |
| A diagram in a page being read, a daily note, linked references | inline | unchanged |
| Right sidebar (`sidebar: true`, Shift-click) | inline in the sidebar | unchanged |

Roam's route `#/app/<graph>/diagram/<uid>` is not used.

## 11. Speed contract

| Interaction | In memory before the click | After the paint | Budget |
|---|---|---|---|
| Prewarm (idle) | nothing | Read 1, thumbnails, one name read (10 ms bench) | each slice 12 ms at most; no timer left |
| Enter a level | entries; name tree if read | name read if missing; `ensureMinis` for what shows | first frame under 8 ms script; no Roam read before it |
| Crumb, Esc up, Back | layout inputs, the level's camera | nothing | one frame, under 6 ms script |
| Type in search | diagram keys, name tree | nothing | under 4 ms a keystroke at 3,500 titles |
| New sub-page | name tree for the duplicate check | one `page.create`; level paints the frame after it resolves | popover opens under 2 ms |
| New diagram in a level | level title, whether the page exists | `ensurePage` (0 or 1 write), `createBlock`, open with cover | cover starts in the click's frame |
| Drag onto a stack, chip, crumb | target title | on drop: uid, the move | no Roam read during the drag; frame under 4 ms |

Layout cost must follow the number of diagrams and of nodes drawn, never the number of titles: a
namespace with 2,401 sub-pages lays out 24 chips, and its counts come from the name tree's stored
child count.

Closed, the Atlas still costs nothing: no listener, timer or observer is added by this release.

## 12. Roam data model: what was checked

Read `attributes-data-model-new.md` and `data-model.md` in the docs mirror.

- A page is an entity with a unique `:node/title`; a namespace is only a `/` in that string, with no
  parent edge. So the hierarchy is derived from titles and nothing else.
- No `Name::` block is written or read, so no harc is created or bent. No block is a bare page ref
  made by us. No `roam/meta::`. No `:block/props` on a page.
- New sub-page is `data.page.create` with a title. It rejects a duplicate title, so the Atlas
  checks first and offers `Open`.
- A diagram move is the block move of 3.51.0.

## 13. Units, files, interfaces

### Unit A: names, layout, route, actions (pure code and host reads)

`src/model/atlas-names.js` (new):

```js
splitTitle(title) → string[]          // one element when not a namespace path
parentTitle(title) → string | null
createNameTree() → { load(titles, existing), add(title), has(title) → true|false|null,
  kids(prefix) → string[], count(prefix) → number, loaded() → boolean, ver() → number }
```

`src/host/roam.js`: `listNamespaceTitles() → string[]`, `pagesExist(titles) → string[]`.

`src/model/atlas-index.js`: `names()`, `readNames()` (one idle slice; emits `{ names: true }`),
`noteCreated(title)`, `created() → Set`. `prewarm()` and `refresh()` call `readNames()` after Read 1.

`src/model/atlas-layout.js`:

```js
layoutAtlas(entries, { recent, aspect, level = null, names = null, kept = [], created = null, allChips = false })
  → { nodes, bounds, byId, tileOf, arrangement, level, sections }
levelOfDiagram(entries, uid) → string | null     // null: its tile shows at the root
crumbsOf(level) → [{ title, label }]             // root not included
```

New nodes: `{ id: "stack:<fullTitle>", type: "stack", role: "page" | "namespace", title, fullTitle,
exists, diagrams, subPages, samples: uid[], drop: { type: "page", title } }` and
`{ id: "chip:<fullTitle>", type: "chip", role: "page" | "namespace" | "more", title, fullTitle, drop }`.
Page containers gain `fullTitle` always. `hitTest` returns part `"body"` for both. `neighbourTile`
walks tiles, stacks and chips.

`src/model/atlas-route.js`: section 6. `open({ focusUid, level })`, `setLevel(level)`, `level()`,
`depth()`; `show` effect receives `level`.

`src/model/atlas-actions.js`: `canDrop(uid, { type: "page", title })`, `move` resolving the uid;
result gains `created: boolean`.

### Unit B: view

`src/view/atlas-view.js`, `src/view/atlas-draw.js`, `src/css/atlas.css`. Sections 4 (drawing), 5,
7 (popover), 8 (targets, pill), 9.

```js
createAtlasView({ …, getKept, currentPage,          // () => { title } | null
  onLevel(level),                                   // the shell answers through setLevel
  onOpenPageTitle(title, { sidebar, create }),
  onNewPage(title) → Promise<{ ok, title, existed, reason }>,
  onNew({ pageTitle }) })                           // pageTitle null at the root
view.show({ focusUid, level })
view.setLevel(level, { animate })
view.level()
view.nodeScreenRect(id)                             // tests and the live harness
```

The view never touches `history`; it asks through `onLevel` and is told through `setLevel`.

### Unit FS: full screen (section 10)

`src/feature.js`, `src/view/board-view.js` (`openBoardByUid` through a callback), `src/atlas-shell.js`
(`forceFullscreen(uid)` only).

### Unit C: shell, docs, version (after A, B and FS are merged)

`src/atlas-shell.js`: level wiring, `createPage`, kept list, `open()` level rule, `currentPage`,
`newDiagram({ pageTitle })`; `src/feature.js` `createAtlasBoard({ pageTitle })`; README, CHANGELOG
3.53.0, `package.json`, `tools/live/stress/scenarios/atlas.mjs` (level timings).

Start code must still not contain the string `pxd-atlas`. `atlas-names.js` is in the lazy piece.

## 14. Tests and gates

- Unit tests per module: title splitting edge cases; the three drawing rules; a 2,401-child
  namespace lays out 24 chips in under 4 ms; the root does not move when names load; every history
  sequence in section 6 (enter, up, Back from a board, close at depth 3, the cap, drift); popover
  validation; drop on stack, chip, crumb, namespace; each row of the table in section 10.
- `npm run check` 0 fail; `npm run size`; `npm run verify:generated`.
- Host live checks on the bench graph with scratch pages only (`Plexus Atlas scratch <timestamp>`
  and pages under it, deleted afterwards): the flow in section 1, Back and Forward, close from depth
  3, a drop that creates a page, timings against section 11.

## 15. Not in this release

Renaming a page into another by drag. A level for a daily note. Custom order or positions for stacks.
Remembering empty top-level pages across devices. Skipping the dead Back presses after a reload.

## 16. Defaults taken, for Svy to overrule

1. The sidebar entry and top bar button open the root, with the `Go to <page>` chip, not the level of
   the page under the Atlas.
2. At the root, a page with at most 6 diagrams and no page below it keeps showing its tiles; bigger
   pages and namespaces fold into stacks.
3. Double-clicking a nested board card on an inline board goes full screen (his rule read strictly).
