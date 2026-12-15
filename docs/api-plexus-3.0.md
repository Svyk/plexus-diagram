# Plexus Diagram 3.0: module contracts

Companion to `docs/api-plexus-2.0.md`. One section per module: exports, inputs, outputs, and what happens on a bad input. The running package version is `package.json`. This file covers the modules the 3.0 roadmap names, including later memory and PDF neighbours that share those names.

| Roadmap name | File |
|---|---|
| `regions.js` | `src/model/regions.js` |
| `minimap-svg.js` | `src/view/minimap-svg.js` (there is no `src/model/minimap-svg.js`) |
| `halo.js` | `src/model/halo.js`. The popover is `src/view/halo-pop.js` |
| trails | `src/model/trails.js` |
| `strength.js` | `src/model/strength.js`. Paint is `src/view/strength-lens.js` |
| `resurface.js` | `src/model/resurface.js`. The panel is `src/view/resurface-panel.js` |
| `highlighter.js` | `src/model/highlighter.js` |
| `status-tags.js` | `src/model/status-tags.js` |
| `detect.js` | `src/model/detect.js` |
| source chip | `src/model/source-chip.js` |
| PDF pin | `src/model/pdf-pin.js`. The outline pin is `src/view/pdf-pin-view.js` |
| timeline | `src/model/timeline.js` and `src/view/timeline.js` |
| landmarks | `src/model/landmarks.js` |
| journal | `src/model/journal.js` |
| tabs | `src/model/tabs.js` |
| touch | `src/model/touch.js` |
| public API | `src/model/public-api.js` (`window.PlexusDiagram`) |
| host additions | methods on `createHost` in `src/host/roam.js`, not their own files |

None of these modules write `:diagram/*` or `BT_attr*`. Open, pan, zoom, and select still write nothing.

## src/model/regions.js

Image regions and saved views share the Roam Plexus macro. PDF source pins have their own `plexus-pin` macro (kind `pdf`); the older `plexus-region` `k=pdf` form still parses. `img`, `view`, and `pdf` are the kinds this extension supports. The other kinds parse so a shared ref is recognised, and `supported` stays false.

| Export | Contract |
|---|---|
| `CONTAINER_STRING` | `{{[[plexus-regions]]}}` |
| `REGION_COMPONENT` | `plexus-region` |
| `PIN_COMPONENT` | `plexus-pin`. The macro of a PDF source pin. Roam Plexus does not claim it. |
| `PIN_CONTAINER_STRING` | `{{[[plexus-pins]]}}`. The container new pins are written under (a collapsed child of the PDF block). |
| `isContainerString(s)` | In: any value. Out: true only when a string trims to `CONTAINER_STRING` or `PIN_CONTAINER_STRING`. Fail: non-strings are false. |
| `normalizeFrac(f)` | In: `[rx, ry, rw, rh]`, or `{rx, ry, rw, rh}`, or `{x, y, w, h}`. Out: four numbers in 0..1, rounded to 4 decimals, or null. Fail: a short list, a non-finite number, or a width or height of 0 or less is null. Values outside 0..1 are clamped. |
| `normalizeView(v)` | In: a four-number world rect. Out: one decimal place, or null. Fail: not a four-array, a non-finite number, or a width or height of 0 or less is null. Not clamped. |
| `parseRegion(blockString)` | In: a block string. Out: null when the value is not a string, lacks `plexus-region` and `plexus-pin`, or the head does not match. Otherwise `{kind, drawingUid, caption, extra, supported, owner}` plus the kind's fields. A `plexus-pin` head is kind `pdf` with no `k=` needed and adds `macro: "plexus-pin"`; a `k=` other than `pdf` there is `supported: false`. Fail: a bad token, a missing field, or an unknown kind returns the object with `supported: false` and `error`. `img` needs `d` and `f`. `view` needs `d` and `v`. `pdf` needs `d`, `pg` (a positive integer), and `f`. A missing `pg`, a `pg` below 1, or a bad `f` returns `supported: false`. `ids` on a view is at most 24. Roam Plexus kinds (`area`, `rect`, `group`, `frame`, `cframe`, `poly`, `imgrect`, `imgpoly`) set `owner` to `roam-plexus` and stay unsupported. A bad `pad` is outside 0..200. |
| `serializeRegion(region)` | In: a region object. Out: `{{[[plexus-region]]: k=… d=…}}` plus a single-spaced caption. Kind `pdf` emits `{{[[plexus-pin]]: d=… pg=… f=…}}` (no `k=`), so rewriting an old `k=pdf` pin moves it to the new macro. Fail: throws `TypeError` (`serializeRegion: …`) for a missing region, an unknown kind, a bad id, a bad rect, a bad `pg`, too many ids, a bad pad, or a bad extra token. |
| `fracRectOf(region)` | Out: `{rx, ry, rw, rh}` from `region.f`, or null when `f` is not four numbers. |
| `viewRectOf(region)` | Out: `{x, y, w, h}` from `region.v`, or null when `v` is not four numbers. |
| `isStructuralString(s)` | Out: true for the container string, or when `parseRegion` returns an object (including an unsupported region). Fail: other values are false. |
| `regionsOf(owner)` | In: a block with `:block/children` or `children`. Out: parsed children of the `plexus-regions` container, or of a child whose plexus `type` is `regions`. Each child uid is copied onto the region. Fail: no container, or a child that does not parse, is skipped. An empty owner returns `[]`. |

## src/view/minimap-svg.js

A stroke-only map. There is no `src/model/minimap-svg.js`. Dark mode uses the stroke, not a fill.

| Export | Contract |
|---|---|
| `minimapSvg(doc, opts)` | In: `{v, items, size}`. `v` is a four-array or `{x, y, w, h}`. `size` defaults to 96. Out: an SVG of that size. A positive frame sets the viewBox and a frame rect. Items with a positive rect are stroked. `item.hot` adds `pxd-cardchip__hot`. Fail: a missing or non-positive frame still returns the SVG, with no viewBox. A bad item rect is skipped. |
| `previewFont(viewWidth)` | Out: at least 12, `round(viewWidth / 32)`. |
| `viewMapModel(board, v, ids)` | In: a board, a view rect, and an optional id list. Out: `{viewBox, cards}`. A card that meets the view is kept. Non-sections stop at 40. Sections that meet the view stay and do not count toward 40. An id in `ids` has `role: "hi"`. Others are `muted`. Fail: no board, or a rect that misses the view, adds no card. A non-finite `v` becomes a zero frame, so nothing meets it. |
| `drawViewMap(doc, parent, model)` | In: `{viewBox, cards}`. Out: an SVG appended to `parent`, class `pxd-viewmap`, at most 240 by 140 CSS pixels. Sections get `pxd-viewmap__card--section`. Fail: a missing model draws a zero viewBox and no cards. A card without `rect` is skipped. |
| `drawPreview(doc, parent, model)` | In: a connection preview model (`viewBox`, `cards`, `path`, ends, bars). Out: an SVG, class `pxd-relpop__map`, appended to `parent`. Block ends are bars clipped to their card. Fail: a missing `model` throws when `viewBox` is read. |

## src/model/halo.js

Provenance for one card or connection. No writes. The user entity id is not kept.

| Export | Contract |
|---|---|
| `HALO_PULL` | Pull pattern for create time, edit time, the display name, and ref create times. |
| `HALO_PULL_LIGHT` | The same pull without reverse refs. |
| `HALO_REF_CAP` | 200. The newest ref times kept by `haloRefs`. |
| `HALO_REFS_SPAN_QUERY` | Datalog: count, min create time, max create time of refs. |
| `HALO_REFS_TIMES_QUERY` | Datalog: each ref's entity and create time. |
| `haloRefs(q, uid, cap)` | In: `q(query, uid)` returns rows. `cap` defaults to `HALO_REF_CAP`. Out: `{total, times}`. `total` is the count. `times` holds the newest `cap` stamps, then the span's min and max when those are finite. Fail: a missing `q` or uid, or a throw from the span query, returns `{total: 0, times: []}`. A throw from the times query keeps the total and an empty newest list, then still appends a finite min and max. |
| `formatMade(ms)` | Out: `October 6th, 2026` in local time, or `""` when `ms` is not a finite number. |
| `headerText(opts)` | In: `{created, board, section, userName}`. Out: `Made <date> on <board>`, or `Made on <board>` when the date is missing. A blank board is `Untitled board`. A section adds ` › name`. A name adds ` by name`. |
| `company(rows, uid)` | In: rows with `uid` and `created`. Out: up to 6 other uids whose `created` is within 24 hours. The subject is left out. Fail: a missing subject, a non-finite stamp, or a non-array returns `[]`. |
| `buckets(times)` | Out: 12 counts. Every finite time lands in one bucket across the min..max span. A single time, or an empty list, is twelve zeros (a single time increments bucket 0). Non-finite values are dropped. |
| `refsLine(times, total)` | Out: `Referenced N times, first <date>, last <date>`. `N` is `total` when that is a finite number at least as large as the finite times. Otherwise `N` is the finite-time count. One time uses `time`. Fail: no finite time returns `Referenced 0 times`. |
| `readHaloPull(pulled)` | In: one pull result. Out: `{created, edited, userName, refTimes}`. Times are finite numbers or null. `userName` is the trimmed display name, or `""`. Fail: a missing pull yields null times, an empty name, and `[]`. A single ref object is accepted as well as an array. |

## src/view/halo-pop.js

The popover is not `halo.js`. It mounts its own `pxd-root` on `document.body`. No graph writes.

| Export | Contract |
|---|---|
| `openHaloPopover(opts)` | In: `{doc, anchor, model, pageExists, renderString, unmount, onPulse, dustAge}`. `doc` defaults to `globalThis.document`. Out: `{el, close, header, counts}`. `header` is `headerText(model)`. `counts` is `buckets` of the finite ref times. Dates are Roam links only when `pageExists(label)` is true and `renderString` is a function. Otherwise the date is plain text. Company buttons (at most 6) call `onPulse(uid)`. A non-empty `dustAge` sets `data-dust-age` and a line. Fail: a document that cannot `createElement` throws. A `renderString` throw paints the plain date. `close` calls `unmount` per mounted link (a throw is ignored) and removes the popover. Escape closes it and returns focus to the opener. |

## src/model/trails.js

A trail is a block under the board's collapsed Trails child. Stops are `((uid))` children in block order. A stop's note is its first child. Nothing here writes.

| Export | Contract |
|---|---|
| `trailString(name)` | Out: `{{[[plexus-trail]]}} ` plus the name, collapsed to one line. A blank name becomes `Trail`. |
| `parseTrailName(string)` | Out: the text after the macro, trimmed, or `""` when the string is not a trail macro. |
| `parseStopRef(string)` | Out: the uid inside a whole-string `((uid))`, or `""`. |
| `parseTrailBlock(node)` | In: a block node. Out: `{uid, name, stops}` when plexus `type` is `trail` or the string is the macro. Each stop is `{uid, ref, note, noteUid}`. Children that are not a `((uid))` are skipped. Fail: a missing node, or a node that is neither type nor macro, returns null. A missing name becomes `Trail`. |
| `parseTrails(containerNode)` | Out: `parseTrailBlock` hits among the container's children, in block order. Fail: a missing container returns `[]`. Children that are not trails are skipped. |
| `trailStrip(stops, titleOf, limit)` | Out: up to `limit` (default 8) `{uid, title, index}` rows. `titleOf(uid)` supplies the title. A throw, or an empty title, uses `stop.title` or the uid. Fail: a non-array is empty. A non-finite limit is 8. A negative limit is 0. Stops with no ref and no uid are skipped. |
| `trailBadges(trail)` | Out: a Map of card ref to a 1-based stop number. The first stop that names a ref wins. Fail: no stops returns an empty Map. |
| `trailPoints(stops, rects)` | Out: `{uid, x, y}` at the center of each stop that has a rect. Fail: a missing rect, or a rect map without `get`, skips that stop. |
| `renderTrailStrip(doc, parent, stops, handlers)` | In: `{onStop, onWalk}`. Out: `parent`, class `pxd-trail-strip`, with a button per stop and a Walk button. Listeners sit on the strip. Enter or Space on a stop calls `onStop`. Enter or Space on Walk calls `onWalk`. Fail: a missing parent is returned as-is. A non-array `stops` draws only Walk. |

## src/model/strength.js

Strength and dust. No Roam calls and no stored scores. Dust uses a 30-day month and a 365-day year. Six months is 180 days.

| Export | Contract |
|---|---|
| `STRENGTH_WEIGHTS` | `{refs: 0.6, shared: 0.25, recency: 0.15, opens: 0.15}`. The track-opens formula below uses 0.50 and 0.20 for refs and shared. |
| `REFS_CAP` | 12 |
| `SHARED_CAP` | 3 |
| `OPENS_CAP` | 10 |
| `RECENCY_HALF_LIFE_DAYS` | 180 |
| `DUST_PERIODS` | `6m` and `6 months` are 180 days. `1y` and `1 year` are 365 days. `2y` and `2 years` are 730 days. Values are milliseconds. |
| `strengthScore(components, opts)` | In: `{refs, shared, editTime or edit, opens, now}`. `trackOpens` defaults to false. `now` defaults to `components.now` or `Date.now()`. Out: 0..1. Off: `0.60 * refsNorm + 0.25 * sharedNorm + 0.15 * recencyNorm`. On: `0.50 * refsNorm + 0.20 * sharedNorm + 0.15 * recencyNorm + 0.15 * opensNorm`. Norms cap the counts at the constants above. Recency is `exp(-ln2 * ageDays / 180)`. Fail: bad counts are 0. A missing edit time is recency 0. |
| `strokeFor(score)` | Out: `{width, opacity}`. Width is `round(1 + score * 3)` so 0 is 1 and 1 is 4. Opacity is `0.5 + score * 0.5`. Fail: a non-finite or negative score is treated as 0. A score above 1 is treated as 1. |
| `dustLimit(period)` | Out: a positive finite number is returned as the limit in milliseconds. A known `DUST_PERIODS` key (lower-case, trimmed) returns that span. Fail: anything else is null. |
| `dustAge(editTime, createTime, now)` | Out: milliseconds since the newest finite stamp, or null. Fail: no finite stamp, or a non-finite `now`, is null. |
| `dusty(item, period)` | In: `item` with `editTime` or `edit`, `createTime` or `create`, and optional `now`. Out: true when the age is at least `dustLimit(period)`. Fail: an unknown period, or missing times, is false. Missing times are not dusty. |
| `ageLabel(ms)` | Out: `today`, `1 day`, `N days`, `N month(s)`, or `N year(s)`. Fail: a non-finite `ms` is `""`. |
| `explain(components)` | Out: `N refs, N shared boards, edited …` (or `not edited`). One ref and one shared board use the singular. |
| `edgeOpens(store, from, to)` | Out: `store.get(from) + store.get(to)`. Fail: a store without `get` returns 0. |
| `createOpenStore(opts)` | In: `{storage, graph, enabled}`. `storage` defaults to `localStorage`. Out: `{key, enabled, setEnabled, get, bump, dispose}`. `key` is `plexus-diagram:opens:<graph>`. `get` returns a positive finite count or 0. `bump` increments and writes only when enabled. `dispose` is a no-op. Fail: bad JSON reads as `{}`. A `setItem` throw is ignored. This is device storage, not a Roam write. |

## src/view/strength-lens.js

Paints stroke and dust classes. No writes and no listeners. Scores come from `src/model/strength.js`.

| Export | Contract |
|---|---|
| `applyStrength(edgeEls, scores)` | In: edge elements, and scores by uid (`Map`, object, or array by index). A number is the score. An object may carry `score` or `components` (then `strengthScore`). Out: sets `strokeWidth` and `strokeOpacity` from `strokeFor` on the line. Components also set a title, `N refs, … Heuristic.` Fail: a missing element, a missing score, or a non-finite score is skipped. |
| `applyDust(cardEls, ages, period)` | In: card elements, ages by uid, and a dust period. Out: dusty cards get `pxd-item--dust`, `data-dust-age`, and `Untouched for <label>. Heuristic.` Others lose that class, attribute, and tip. Fail: a missing element is skipped. An item `dusty` rejects loses the class. |
| `clearLens(edges, cards)` | In: element lists, or one object `{edges, cards}`. Out: restores stroke styles remembered by the apply calls, and removes dust classes, `data-dust-age`, and tips. Fail: a null entry is skipped. |

## src/model/resurface.js

Daily-page resurface matching. No Roam calls.

| Export | Contract |
|---|---|
| `DEFAULT_INTERVALS` | `[7, 30, 90, 365]` |
| `RESURFACE_CAP` | 6 items per interval |
| `pageTitleToDate(title)` | In: a Roam daily title such as `October 5th, 2026`. Out: local midnight in milliseconds, or null. Fail: a title that is not `Month Dth, YYYY`, an unknown month, or an impossible day (31 February) is null. |
| `parseIntervals(text)` | In: comma-separated days. Out: the positive finite numbers, or a copy of `DEFAULT_INTERVALS` when none remain. Fail: blanks, zero, and negatives are dropped. |
| `intervalLabel(days)` | Out: `1 week ago`, `1 month ago`, `3 months ago`, `1 year ago`, `N years ago` when `days` is a positive multiple of 365, otherwise `N days ago`. |
| `matchResurface(rows, pageDate, intervals, opts)` | In: rows `{uid, time, …}`, a page time (Date or number), intervals, `{slack, cap}`. `slack` defaults to one day. `cap` defaults to `RESURFACE_CAP`. Out: `[{days, label, items}]` for intervals that have a hit within `slack`. Items sort by absolute delta, then uid, and stop at `cap`. Fail: a null, empty or non-finite page time returns `[]`. Non-positive intervals and rows without a uid or a finite time are skipped. An interval with no hits is omitted. |

## src/view/resurface-panel.js

The panel beside a `plexus-resurface` button. Unload removes the panel only. Matching is `src/model/resurface.js`.

| Export | Contract |
|---|---|
| `fillResurface(doc, panel, opts)` | In: `{pageTitle, rows, intervals, onOpen}`. Out: replaces the panel's children with interval tabs and item buttons. The first tab is shown. A click calls `onOpen({boardUid, cardUid})`. Enter or Space activates the focused tab or item. Fail: no tabs paints `Nothing from a week, a month or a year ago.` See `matchResurface` for a title that is not a daily page. |
| `createResurface(opts)` | In: `pageTitle`, `rows`, and `intervals` are called as functions. `onOpen` is passed through. Out: `{scan, dispose}`. `scan` mounts a `pxd-resurface` panel after each `button.rm-xparser-default-plexus-resurface`, once. A mutation inside `.pxd-resurface` does not scan again. An unchanged row signature does not refill. `dispose` removes the panels and the button flag. Fail: a disconnected button is pruned. No button and no panel skips the row read. |

## src/model/highlighter.js

Colour-highlighter tags on a block string. No DOM and no props. A caller that already has a props fill keeps it and does not call `fillFromTags`.

| Export | Contract |
|---|---|
| `highlighterTags(string)` | Out: `{bg, text}`. The first `#bg-name`, `#bg-ch-name`, `#[[bg-name]]`, `#[[bg-ch-name]]`, `[[bg-name]]`, or `[[bg-ch-name]]` sets `bg`, and so do the Color Highlighter v7 dot forms `#.bg-name`, `#.bg-ch-name`, `#.box-name`, `#.box-ch-name` (also inside `#[[...]]` and `[[...]]`). Legacy and v7 tags compete left to right. The first `#c:name` or `#[[c:name]]` sets `text`. Fail: a non-string, or a string with neither `#` nor `[[`, returns `{bg: null, text: null}`. Later tags of the same kind are ignored. |
| `fillFromTags(tags, probe)` | In: a tag object or a string (parsed by `highlighterTags`), and `probe(name)`. Out: the first non-empty probe of the bg name, its lower-case form, `--cl-lh-<name>`, or `--cl-dk-<name>`. Otherwise a built-in wash for red, orange, yellow, green, blue, purple, pink, gray, grey, or teal. Fail: no bg name, a probe that is not a function, or an unknown name with an empty probe, returns `""`. |
| `rewriteBgTag(string, name)` | In: a block string and a tag name, or null. Out: null removes the first bg token and one bordering space. A name matching `[A-Za-z0-9_]+` replaces the first bg token with `#[[bg-<name>]]` (or `#[[.bg-<name>]]` / `#[[.box-<name>]]` when that token is a v7 bg or box tag) and drops later bg tokens. A string with none appends that token, with one space when the string is non-empty and does not already end in whitespace. Fail: a non-string is treated as `""`. A bad name returns the string unchanged. |
| `INLINE_HIGHLIGHT_COLORS` | Frozen `["yellow", "blue", "green", "orange", "red", "fuchsia", "teal"]`: the inline highlight colours of roam-extension-color-highlighter. |
| `highlighterPaletteColor(name)` | In: a Color Highlighter colour name, trimmed and case-insensitive. Out: a Plexus palette name. yellow, blue, green, orange, red, teal, purple, indigo and pink map to themselves; fuchsia is pink; silver, gray, grey and black are gray. Fail: a non-string, a blank, or an unknown name returns `null`. |
| `extractHighlights(string)` | Out: `[{text, raw, start, end, color, tagColor, paletteColor}]` left to right. `^^text^^` is yellow with `tagColor: null`; `#c:<color> ^^text^^` and `#[[c:<color>]] ^^text^^` (spaces or tabs between tag and markers) carry the tag. `text` is the trimmed inside, `raw` is `string.slice(start, end)` with any tag, `color` is lower case, `paletteColor` falls back to yellow. Pairs are matched left to right; an empty or blank pair is skipped and a trailing unmatched `^^` is ignored. Fail: a non-string or a string without `^^` returns `[]` without building a regex. |
| `wrapHighlight(string, start, end, color, opts)` | In: integer bounds `0 <= start < end <= length`, a colour (default yellow), `opts.forceTag`. Out: `{string, passage, color, paletteColor, start, end}`. Whitespace at the range's ends is left outside the markers. Yellow is `^^passage^^` unless `forceTag`; any other colour is `#c:<color> ^^passage^^`, with a space added before `#c:` when the previous character is not whitespace, an opening bracket, or a quote. A range inside one existing highlight (or its whole raw span) recolours that highlight in place. `start`/`end` locate the written markup in the new string. Fail: bad bounds, a blank range, a colour that is a non-empty string outside `[A-Za-z0-9_]+`, or a range crossing an existing highlight's edge returns `null`. |

## src/model/status-tags.js

Read-only. Colours and glyphs match Task Status Tags' defaults. A live API (`apiVersion` 1) replaces the table. Plexus never writes a status tag.

| Export | Contract |
|---|---|
| `statusKey(name)` | Out: a lower-case slug. Non-letters become single hyphens, trimmed. A rename is a different key. Fail: a null name is `""`. |
| `statusApi(win)` | Out: `win.RoamTaskStatusTags` when `apiVersion` is 1 and `statuses` is a function. Otherwise null. |
| `statusPalette(api)` | Out: a Map keyed by lower-case name, in API order. Fail: no API, a throw, or an empty list uses the seven defaults (Active, Waiting, In Review, Holding, Incubating, Alert, Cancelled). A row with no name is skipped. A repeated name keeps the first. An unknown glyph, or `custom`, becomes `diamond`, then a known default name keeps that default's glyph. |
| `paletteEntries(palette)` | Out: the Map values, or a shallow copy of an array. Fail: a missing palette is `[]`. |
| `paletteVars(entry, theme)` | In: `theme` is `dark` or `bp3-dark` for the dark pair. Any other theme uses light. Out: `{"--pxd-status-base", "--pxd-status-text"}`. Fail: a missing side yields empty strings. The OS colour scheme is not read. |
| `taskStatusOf(string, palette)` | Out: the palette's canonical name for a `#[[task-status/…]]` tag, or the status `taskMeta` already found. Fail: no tag, or a name the palette does not know, returns null. |
| `statusLook(name, palette)` | Out: the palette entry, or a neutral diamond for an unknown name (`glyph: "diamond"`, light and dark neutral pairs). Fail: a blank name uses key `unknown` and an empty tag. |

## src/model/detect.js

Feature detection for sibling extensions. Pure reads of a window-like object. Better Tasks and the colour highlighter do not fire ready or unload. The others do.

| Export | Contract |
|---|---|
| `INTEGRATION_EVENTS` | `roam-compass:ready`, `roam-compass:unload`, `roam-plexus:ready`, `roam-plexus:unload`, `roam-task-status-tags:ready`, `roam-task-status-tags:unload` |
| `betterTasks(win)` | Out: `{id: "better-tasks", label: "Better Tasks", state, version}`. Found when `RoamExtensionTools["better-tasks"]` or `win.betterTasks` is an object. Version is the first finite number or non-blank string among the entry, `betterTasks`, `v1`, and `v2`. Fail: a throw while reading, or neither object, is `state: "not installed"` and an empty version. |
| `taskStatusTags(win)` | Out: id `task-status-tags`, label `Task Status Tags`. Found when `RoamTaskStatusTags` is an object. Version text is `apiVersion N` when that field is a finite number or a non-blank string. Fail: anything else is not installed. |
| `roamPlexus(win)` | Out: id `roam-plexus`, label `Roam Plexus`, from `win.RoamPlexus`. Same version rule as Task Status Tags. Fail: a missing or non-object global is not installed. |
| `compass(win)` | Out: id `compass`, label `Compass`. Found when `RoamCompass` is an object or `__ROAM_COMPASS_VERSION` is a finite number or a non-blank string. The flag wins over `apiVersion` text. Fail: neither is not installed. |
| `highlighter(win)` | Out: id `highlighter`, label `Colour highlighter`. Found when `RoamColorHighlighter` or `colorHighlighter` is an object, or the document shows a `--cl-lh-*` / `--cl-dk-*` value, a style id containing `roam-extension-color-highlighter`, or CSS text with `[data-tag^=".bg-"]` or `--cl-lh-`. Version is the global's version only. Fail: a hostile document, a cross-origin sheet, or none of those signals is not installed. The published extension has no JS API. |
| `highlighterJob(win, { sheetsPerStep })` | The stylesheet part of `highlighter()` in background steps. `step()` is true when done; `result()` is the `styleMarker` (true/false) to pass to `highlighter()` / `integrations()` so the sheets are not read again. |
| `integrations(win)` | Out: `[betterTasks, taskStatusTags, roamPlexus, compass, highlighter]` for that window. |
| `statusLine(row, switchOn)` | Out: `Label: detected 1.3` or `Label: not installed`. `switchOn` true appends ` · on`. False appends ` · off`. Fail: a missing label uses `Integration`. An omitted `switchOn` leaves the switch off the line. A version is shown only when the state is detected. |

## src/model/source-chip.js

Source chip for a highlight dragged off a reading page. Computed from the page title and an `Author::` child. Nothing is written, and the author is never copied into props.

| Export | Contract |
|---|---|
| `authorBlockUid(children)` | Out: the uid of the first child whose string starts with `Author::`, or `""`. Fail: a non-array, a child with no uid, or no such child is `""`. |
| `chipWithAuthor(chip, authorString)` | Out: a copy of `chip` with `author` and `text` retaken from that string. `text` is `title · author`, or the title when the author is blank. A string that no longer starts with `Author::` drops the author. Fail: a non-object chip returns null. |
| `sourceChipFor(opts)` | In: `{pageTitle, pageUid, pageChildren}`. Out: `{title, author, pageUid, text}` when the title starts with `Articles/` or `Media Captures/`. Author text drops `[[` and `]]`. Fail: any other title, or a blank title, returns null. A non-string page uid becomes `""`. |
| `sourceChipKey(chip)` | Out: `pageUid`, `title`, `author`, and `text` joined by a unit separator. An author rename changes the key. Fail: a non-object returns `""`. |
| `buildSourceChip(doc, chip, opts)` | In: `{onOpen}`. Out: a `button.pxd-chip.pxd-chip--source`. Click and Enter call `onOpen(pageUid)`. `pointerdown` and `mousedown` stop on the chip so Roam does not enter edit. Fail: a missing chip, or a doc that cannot `createElement`, returns null. |

## src/model/timeline.js

Memory lane and the daily-notes spine. No Roam calls. Play is 700 ms per month so two years finish under 20 seconds. The day is the page title, not the block's create time.

| Export | Contract |
|---|---|
| `LANE_STEP_MS` | 700 |
| `timeIndex(items)` | In: items with `uid` and `time`. Out: `{uid, time, kind}` sorted by time, then uid. `kind` defaults to `card`. Fail: a missing uid or a non-finite time is dropped. A non-array is empty. |
| `monthSteps(start, end)` | Out: month starts from `start` through `end`, including both ends. The loop stops at 600 months. Fail: an invalid date, or an end that is not after the start, returns one stamp: the start when it is finite, otherwise `Date.now()`. |
| `playMs(start, end, stepMs)` | Out: `(monthSteps(start, end).length - 1) * stepMs`, at least 0. `stepMs` defaults to `LANE_STEP_MS`. |
| `laneSets(index, t)` | Out: `{future, fresh}`. `future` is uids with `time > t`. `fresh` is uids within 7 days at or before `t`. An older event is in neither. |
| `edgeHidden(edges, itemFuture, t)` | Out: edge uids whose own `time` is after `t`, or whose `from` or `to` is in `itemFuture`. Fail: an edge without a uid is skipped. |
| `previewLayout(items)` | Out: `{layout, writes: 0}`. `layout` maps uid to `{x, y, w, h}`. Fail: an item without a uid or without finite `x` and `y` is skipped. `writes` stays 0. |
| `TIMELINE_DAY_CAP` | 365 daily pages kept after the newest-first sort. |
| `DAILY_TITLE_PATTERN` | The datalog regex source for a Roam daily title. |
| `timelineQuery(uids)` | Out: `{query, args}`. `args` is `[unique uids, DAILY_TITLE_PATTERN]`. The query finds referring blocks on pages whose title matches that pattern. Tuple order is card uid, block uid, page title, page uid, create time. Fail: blank uids are dropped. This function does not run the query. |
| `attrDateUtc(item)` | In: a card item. Out: the UTC day (ms) of its `Date::` or `Due::` value, read through the attribute model, so a value held in a child block counts. `parseCardDate`, `calendarLayout` and `timelineAxis` fall back to it. Fail: `null` when the card has neither. |
| `groupTimeline(rows)` | In: tuples `[cardUid, blockUid, pageTitle, pageUid, time]` or objects with those fields. Out: `[{year, days}]`, newest day first, at most `TIMELINE_DAY_CAP` days. Each day is `{date, title, pageUid, count, cardUids}`. `date` comes from `pageTitleToDate`. Fail: a row with no card uid, or a title that is not a daily page, is skipped. |
| `firstMention(rows)` | Out: a Map of card uid to the earliest daily-page date in the rows. Non-daily titles are skipped. |
| `lastMention(rows)` | Out: the same Map, using the latest daily-page date. |
| `dateSource(item, rows, mode)` | In: `mode` is `attribute`, `date attribute`, `first`, `first mention`, `last`, or `last mention` (case is ignored). Out: a local midnight, or null. Attribute mode reads `item.date`, `item.attributeDate`, a daily title, then `Date::` or `Due::`, then an `YYYY-MM-DD` in the text. It does not use `rows`. First and last modes read the mention maps for `item.uid`. Fail: an unknown mode, or a missing mention, returns null. |

## src/view/timeline.js

The year and day list in the Info panel. One click listener. No writes. Grouping is `groupTimeline` in `src/model/timeline.js`.

| Export | Contract |
|---|---|
| `mountTimeline(parent, opts)` | In: `{doc, rows, onOpenDay, onShowOnBoard}`. `doc` defaults to `globalThis.document`. Out: `{el, update, dispose}`. The element is `div.pxd-timeline`, appended to `parent`. A year button folds its days. A day click calls `onOpenDay(pageUid)`. Show on board calls `onShowOnBoard` with a Set of that day's card uids. `update` re-renders. `dispose` removes the listeners and the element, and a second call does nothing. Fail: a document that cannot `createElement` throws `mountTimeline needs a document`. No days paints `No daily notes mention this board.` A click after dispose does nothing. |

## src/model/landmarks.js

Landmarks and the walk. Pure. Reading order buckets `y` to 200 world pixels, then `x`. This is not the board's exact y-then-x outline order.

| Export | Contract |
|---|---|
| `READ_BUCKET` | 200 |
| `LANDMARK_PX` | `{S: 48, M: 72, L: 96}` |
| `MINIMAP_W` | 180 |
| `MINIMAP_H` | 120 |
| `landmarkUids(board)` | Out: uids whose item has `landmark === true`, in `board.order` or map order. Fail: no `items` returns `[]`. |
| `readingLandmarkOrder(uids, rects)` | Out: a new array sorted by `floor(y / 200)`, then `x`, then `y`, then uid. A missing rect sorts as 0, 0. |
| `nearestNextOrder(uids, rects)` | Out: reading order, then greedy nearest centre. Ties keep the smaller uid. Fail: fewer than two uids returns the reading order. |
| `neighbourhoodRect(rect, screen)` | Out: a rect at least one viewport, centred on the landmark. `screen` is `{w, h}` or `{width, height}` in world pixels. Fail: a missing rect is null. A missing screen uses the landmark's own size. |
| `membersIn(board, rects, focusRect, focusUid)` | Out: a Set of the focus uid plus every item in `board.order` whose centre lies in `focusRect`. Fail: a missing board, rects, or focus rect returns a set of the focus uid only, or an empty set when that uid is missing too. |
| `landmarkClass(item)` | Out: `pxd-item--landmark pxd-landmark--S|M|L`, or `pxd-section--landmark` for a section. Size defaults to `M`. Fail: an item that is not a landmark returns `""`. |
| `minimapScale(rects, size, vp)` | Out: `{s, ox, oy}` for a 180 by 120 map, including a 40-pixel pad and the viewport rect when `vp.zoom` is set. Fail: no finite rect returns null. |
| `landmarkDots(board, rects, vp, size)` | Out: `{uid, glyph, x, y}` in map pixels for each landmark that has a rect. `glyph` is the item glyph or `""`. Fail: a null scale, a missing board, or a missing rect yields no dot for that case. |
| `walkStops(board, rects, opts)` | In: `{mode, screen, trail}`. `mode` defaults to `reading`. Out: `{uid, rect, title, note, members}`. `reading` and `nearest` walk landmarks. `trail` walks `trail.stops` that have a rect, and keeps the stop note. Off-board stops are left out. The rect is the neighbourhood. Fail: a missing board returns `[]`. A landmark with no rect is skipped. |

## src/model/journal.js

Daily-page journal rows. No Roam calls. Titles match Roam (`October 6th, 2026`). The daily page uid is `MM-DD-YYYY`.

| Export | Contract |
|---|---|
| `startOfDay(date)` | Out: local midnight in milliseconds. A number or a parseable value is passed through `Date`. Fail: an invalid date yields `NaN`. |
| `stepDay(date, delta)` | Out: local midnight, `delta` calendar days later (not a fixed 86400000, so a DST change does not skip). `delta` defaults to 1. A non-numeric delta is 0. |
| `dailyTitle(date)` | Out: the Roam daily title for that local day. |
| `dailyUid(date)` | Out: `MM-DD-YYYY` for that local day. |
| `journalWindow(uid, now)` | In: a journals follow uid (`days-N`, 1 to 31, or `week`) and a time. Out: local midnights of the window, oldest first: today and the N-1 days before it, or Monday to Sunday of `now`'s week. Fail: any other uid returns `[]`. |
| `titleToTime(title)` | Out: `pageTitleToDate(title)`. A non-daily title is null. |
| `firstLine(string)` | Out: the text before the first newline. Fail: null becomes `""`. |
| `journalRows(tree)` | In: an array, or an object with `:block/children`, `children`, or `blocks`. Out: top-level rows `{uid, string, text}` in block order. `string` is `((uid))`. `text` is the first line. Fail: a node with no uid is skipped. A missing tree returns `[]`. |

## src/model/tabs.js

Fullscreen board tabs. A uid list on this device, capped. No Roam writes.

| Export | Contract |
|---|---|
| `TAB_CAP` | 9 |
| `tabStorageKey(graph)` | Out: `plexus-diagram:fullscreen-tabs:` plus the graph name. A missing graph leaves the suffix empty. |
| `normalizeTabs(raw)` | Out: `{uid, title}` rows, unique, at most 9. A string entry has an empty title. Fail: a non-array, a blank uid, or a repeat is dropped. |
| `openTab(tabs, entry)` | Out: `{tabs, index}`. An existing uid stays put. A new title replaces a blank or different title. Past the cap, the oldest tab drops. Fail: a missing uid returns the normalized list and index 0, or -1 when the list is empty. |
| `closeTab(tabs, uid)` | Out: `{tabs, index, removed}`. Removing a tab does not delete the board. `index` is the neighbour that slides into the gap, or -1 when the list is empty. Fail: an unknown uid returns `removed: false` and `index: -1`. |
| `tabAt(tabs, index)` | Out: the tab at that index after normalize, or null. Fail: a non-integer or an out-of-range index is null. |
| `isBoardTabEvent(ev, n)` | Out: true for Cmd or Ctrl plus digit `n` (1..9), with no Alt and no Shift. The `code` may be `DigitN` with an empty key, or the key may be the digit. Fail: a missing event, a non-integer, or `n` outside 1..9 is false. Shift+1 and Shift+2 stay the zoom shortcuts. |

## src/model/touch.js

Two-finger camera and long-press. No DOM and no writes. Zoom goes through the same `zoomAt` as a trackpad pinch.

| Export | Contract |
|---|---|
| `LONG_PRESS_MS` | 500 |
| `LONG_PRESS_OPEN_PX` | 8 |
| `LONG_PRESS_CANCEL_PX` | 20 |
| `pointerDistance(a, b)` | Out: the distance between `{x, y}` points. A missing coordinate is 0. |
| `pointerMidpoint(a, b)` | Out: `{x, y}` halfway between the points. A missing coordinate is 0. |
| `fingerPair(points)` | Out: `{a, b, dist, mid}` for the first two points, or null when there are fewer than two. |
| `pinchViewport(vp, gesture)` | In: `{dist0, mid0, dist, mid}`. Out: `{x, y, zoom}`. When both distances are positive and differ, zoom is `zoomAt` around the first midpoint by `dist / dist0`. The midpoint's move is then added as a pan. An unchanged distance is a pan only. Fail: a missing viewport is `{x: 0, y: 0, zoom: 1}`. A missing midpoint stays at the origin. |
| `longPressAt(movement, elapsed)` | Out: `cancel` when movement is at least 20. `open` when `elapsed` is at least 500 and movement is under 8. Otherwise `wait`. The band from 8 to 20 is neither. `elapsed` defaults to 500. Fail: a non-numeric movement is 0. |

## src/model/public-api.js

Frozen `window.PlexusDiagram`. Reads go through the host. Writes are `addCard`, `addCards`, `addSection` and `connect`. `addCard` still checks the ref and the schema version before it writes. The other three share the AI tools' checks and run as the human user. `addCards` and `addSection` are each one undo step. `connect` of one arrow is one undo step. An array is one undo step when `session.host.group` exists (the Roam host), and one step per arrow when it does not. A group past 45 writes splits into consecutive steps. Thumbnail width is capped.

| Export | Contract |
|---|---|
| `API_VERSION` | 1 |
| `API_EVENTS` | `change`, `mount`, `unmount` |
| `parseAddRef(raw)` | Out: the string when it is one whole `[[Page]]` or one `((uid))`. Fail: null, empty, prose, a second ref, or a page ref that is not the whole string returns null. |
| `boardsFromRefRows(rows, pull)` | In: rows `[boardUid, pageUid, cardUid]`. `pull(boardUid)` may throw. Out: `{uid, title, card?}` for boards whose plexus `v` is 2. A repeated board keeps the first row. `card` is omitted when the child that holds the ref is not a placed card. When the tree does not hold the uid, `card` stays the row's card uid. Fail: a non-array is empty. A pull throw, or a version other than 2, skips that board. A missing title is `Untitled board`. |
| `fitThumbSize(naturalW, naturalH, maxWidth)` | Out: `{width, height}` with width at most `maxWidth`, height in proportion. Never scaled by 2. Fail: a side or a max that is not greater than 0 returns null. |
| `thumbStroke(color)` | Out: the trimmed colour string, or `#5c7080` when the value is not a string, is blank, or is `currentcolor` in any case. |
| `boardVersion(pulled)` | In: a pulled board block (raw pull tree or `{ plexus }`). Out: its `plexus.v`, or `undefined` when there is none. |
| `boardBounds(rects)` | Out: the union `{x, y, w, h}` of finite rects. Fail: no rects, or no finite rect, returns `{x: 0, y: 0, w: 160, h: 160}`. |
| `createPublicApi(opts)` | In: `{host, version, addCard, openBoard, thumbnail, tablesFromPdf, capabilities, withSession}`. `capabilities` is a frozen string list on the API and in `spec()` (e.g. `tablesFromPdf`, `tablesFromPdf.scan.helper`); `tablesFromPdf(opts)` calls the injected function and rejects `PDF tables are not available` without one. Out: a frozen API. `apiVersion` is 1. `version` is `String(version ?? "")`. `isAvailable` is true when `host.graphName()` returns a non-empty string. A throw is false. `boardsOn(pageUid)` filters `host.listBoards()` to that page. A throw returns `[]`. `boardsWith(targetUid)` runs the ref query and `boardsFromRefRows`. A query throw returns `[]`. `cardsOf(boardUid)` lists items whose type is `card`: `{uid, kind, title, rect, parent}`. No items returns `[]`. A pull that throws is not caught. `regionsOf(ownerUid)` returns `{uid, kind, caption}` from `regionsOf`. A throw returns `[]`. `viewsOf(boardUid)` returns `board.views` or `[]`. `thumbnail(boardUid, opts)` caps `maxWidth` at a positive finite value, otherwise 160, and calls `thumbnail`. No function returns undefined. `open(boardUid, opts)` calls `openBoard`, or returns undefined. `addCard(boardUid, opts)` rejects with `Error("Bad ref")` when `parseAddRef` fails, and `Error("Not a board")` when `v` is not 2. Otherwise it awaits `addCard(boardUid, string, x, y)` with `at` defaulting to 40, 40, emits `change`, and returns `{uid}`. A missing writer throws when called. `addEventListener` ignores an unknown type or a non-function. Listener throws stay inside the listener. `removeEventListener` deletes that callback. `spec` returns `{apiVersion, events, methods}`. `help` returns a one-line description of apiVersion 1. `capabilities` keeps any list passed in, then `listBoards`, `addCards`, `addSection` and `connect`, dropping a name already present. |
| `listBoards(opts)` | Method on the object `createPublicApi` returns. In: `{page}` optional. Out: `[{uid, title, pageUid, pageTitle, cards}]` from `host.listBoards()`, filtered by a case-insensitive page-title substring when `page` is set. `cards` is the board's card count. No 200 cap. Fail: a throw, a missing host, or `null` opts returns `[]` (null is treated as no filter, not a throw). |
| `addCards(boardUid, cards, opts)` | Method. In: 1 to 45 `{text, x?, y?}`. `text` is plain text, one `[[Page]]`, or one `((uid))`, trimmed. `{section}` is a section uid on the board. Placement matches the `add_cards` tool, except every card joins that section, including a card that brought its own x and y. One undo step. Out: `{added: [{uid, text}], count}` in input order. Emits `change` with `{boardUid, uids}` using the normalized board uid. The write runs as the human user. Fail: `Give at least one card`, `At most 45 cards per call (Roam undo holds 50 changes)`, `Every card needs text`, `Not a section on this board: …`, `Give a board uid`, or `Not a Plexus board. Open it in Roam and run Plexus Diagram: Enhance this diagram first.` A refusal emits nothing. |
| `addSection(boardUid, spec)` | Method. In: `{title, x, y, w, h}`. Same defaults as `add_section`: 640 by 400, below existing content, empty title `Section`. One undo step. Out: `{uid, rect: {x, y, w, h}}` with the rect after defaults. Emits `change` with `{boardUid, uids: [uid]}`. The write runs as the human user. Fail: the same board-uid errors as `addCards`. |
| `connect(boardUid, edges)` | Method. In: one `{from, to, label?, direction?}` or an array of 1 to 45. Validation matches `connect_cards`. An unknown direction is `one`. Out: `{uids}` in input order. Emits `change` with `{boardUid, uids}`. One undo step when `session.host.group` exists and there is more than one arrow (the Roam host). Otherwise each arrow is its own step. A group past 45 writes splits into consecutive steps. The write runs as the human user. Fail: `Give at least one connection`, `At most 45 connections per call (Roam undo holds 50 changes)`, `Not an item on this board: …`, `Could not connect these two` (after the write, when an arrow uid is null), and the same board-uid errors as `addCards`. A refusal emits nothing. |
| `emitPublicEvent(api, type, detail)` | In: an API from `createPublicApi`, and `change`, `mount`, or `unmount`. Out: calls listeners. Fail: an unknown type, or an unknown API, does nothing. |
| `installPublicApi(api, opts)` | In: `{win, CustomEventCtor}`. `win` defaults to `globalThis.window` or `globalThis`. Out: assigns `win.PlexusDiagram` and fires `plexus-diagram:ready`. Returns true. Fail: a different value already stored there returns false and does not overwrite. A missing `CustomEvent` or a dispatch throw does not block install. |
| `uninstallPublicApi(api, opts)` | Out: deletes `win.PlexusDiagram` only when it is still this object, fires `plexus-diagram:unload`, and returns whether it was ours. Fail: a delete that throws still fires unload and returns false. |

## src/host/pdf-tables.js

`createPdfTables({store, helper, pdfjs, fetchBytes, sha256, ocrSource})` returns `{tablesFromPdf, capabilities}`; `window.PlexusDiagram.tablesFromPdf` is that function. Nothing is fetched or read at creation. No graph writes.

`tablesFromPdf({url, pages?, scan?: "auto" | "off", ocrSource?, signal?})` resolves `{tables, engine, scanned, scanPages, ocrPages, needsOcr, ocr: {source: "helper" | "injected" | null, state}, from: "cache" | "parse" | "ocr" | "cache+ocr", pageCount}`. `pages` is a list of 1-based page numbers. Each table is `{id, page, caption, rows, cols, merged, confidence, source, spec}` and `spec` is the `createTableFromModel` argument from `toGridModelSpec`: `{rows, merges, headerRows (count), columnAlignments | null, widths (px by column) | null, enhance: true}`. Order: the cached parse (also the cached OCR read), else the built-in engine on the PDF bytes (`fetchBytes(url)`, only after the call). Scan pages are read through `opts.ocrSource`, else the creation `ocrSource`, else the helper when OCR is ready (`health.ocr === true`, or `health.state === "ready"` when `ocr` is omitted). Docling (`/v1/jobs`) is offered only when `health.docling === true` (layout and tableformer ready); a source is any object with `ocr({bytes, sha256, pages, signal})` returning pxd-ocr/1 pages. `scan: "off"` never runs OCR. `needsOcr` lists scan pages still unread; `ocr.state` is the helper state when no source is ready. A full-range parse is cached; a partial one is not. Errors carry `code`: `bad-url`, `no-pdfjs`, `no-fetch`, `fetch-failed`.

| Export | Contract |
|---|---|
| `PDF_TABLES_CAPABILITIES` | `tablesFromPdf`, `tablesFromPdf.cache`, `tablesFromPdf.scan.helper`, `tablesFromPdf.scan.source` |
| `tablesOfDoc(doc, wanted)` | In: a pxd-parse/1 document and an optional Set of pages. Out: the table list above. Tables with no cells are dropped. |
| `createPdfTables(deps)` | See above. |

## src/host/roam.js

Additions since the 2.0 contract. These are methods and a field on the object `createHost` returns. They are not `export function` names. The rest of the host stays in `docs/api-plexus-1.0.md`.

| Export | Contract |
|---|---|
| `blockExists(uid)` | In: a block uid. Out: false for a non-string or an empty uid. Otherwise one fresh `[:block/uid]` pull, not the board cache. True when that pull returns a block. False when the pull returns nothing. Fail: a pull that throws returns true, so a failed read is not treated as a missing block. No write. |
| `lastAction` | Field `stats.lastAction`, absent until a `group` closes with at least one write or an adopted create. Then `{label, writes}`. `label` is the string passed to `group`, or the write kinds in that chunk joined with `+`. `writes` is the chunk's write count. A nested `group` call does not close the outer group. Groups still hold at most 45 writes. This field is not itself a write. |
| `cardStats(targets, opts)` | In: `{kind, uid or title}` targets and `{boardUid}`. Out: a Map. Keys are `uid:<uid>` or `page:<title>`. Values are `{refs, boards, open, done}`. A fresh cache hit returns copies and does not pull. Otherwise one `data.pull_many` of `STATS_PULL` for the resolved entity ids. Fail: a throw from `pull_many`, or a result the host cannot use, falls back to four collection-bound Datalog queries (refs, boards, open TODOs, done TODOs). A missing `pull_many` uses `data.pull` once per entity. A throw from that pull uses the same four queries. Neither pull function uses the four queries. An empty target list, or targets that do not resolve, returns the zeroed Map and does not pull. No write. |

## src/model/pdf-pin.js

A pin is a `plexus-pin` block (kind `pdf`) under `{{[[plexus-pins]]}}` on the PDF block. This module plans the string, the dedupe, the clipboard payload, and the write count. It does not touch the graph. Nothing is fetched when the module loads.

| Export | Contract |
|---|---|
| `PIN_IOU` | 0.9. Two pins on the same page at or above this overlap are the same pin. |
| `CAPTION_CAP` | 300. Text and figure captions are cut here. |
| `WITH_SOURCE_KEY` | `plexus-diagram:with-source`. Values are `"1"` and `"0"`. Default is off. Not a settings row. |
| `CARD_JSON_MIME` | `application/x-plexus-card+json`. |
| `PIN_BOARDS_QUERY` | Datalog that finds boards whose card cites the pin through `:block/refs`. |
| `COPY_MENU` | Frozen list. Ids `copy`, `plain`, `card`, `source`, `crop`, `link`. Labels Copy, Copy as plain text, Copy as card, Copy with source, Copy crop as image, Copy link. Shortcuts ⌘C, ⇧⌘C, ⌥⌘C, ⌥⇧⌘C, then two blanks. |
| `answerSource({ doc, blockId, pdfUid, wholeDoc })` | Out: `{ pin }` for a parsed block with a box, `{ sourceUid: pdfUid }` for a whole-document question, else `{}`. The Ask AI answer card cites it as `Source::`. |
| `pageFracFromBbox(bbox, page)` | Out: four fractions in 0..1 from `viewportBox`, or null. Rotation and `page.userSpace` use that same frame. Fail: no box, or a viewport side that is not greater than 0, is null. |
| `pinCaption(block, doc)` | Text uses `block.text` or `block.latex`, squashed, cut at `CAPTION_CAP`. A table is `Table N · rows×cols, p. P`. `N` is the 1-based index of `type === "table"` in `doc.order`. A figure or formula uses a caption block id, a caption whose `for` is the block, or the caption string. Fail: a missing block is `""`. |
| `figureCardMarkdown(block, doc)` | Out: one line, `![alt](url)` then the caption, for a figure or a formula with no LaTeX. `alt` is the caption cut at 80 characters. Fail: another block type is `""`. No URL returns the caption only. |
| `figureCopySize(block, doc, opts)` | Out: `{w: 280, h}` for a pasted figure. Height is the image aspect plus every wrapped caption line (13px type, line-height 1.4) and, when `opts.source` is set, the Source chip. A tall picture shrinks toward 520. Caption lines are not dropped. A bare crop with no caption and no source matches the drag size. |
| `isSourceAttrString(text)` | Out: true when the trimmed string is exactly `Source:: ((uid))`. Fail: anything else is false. |
| `matchParsedBlock(doc, { page, frac }, min)` | Out: the parsed block on that page whose box overlaps `frac` the most, above `min` (0.5 when omitted). Captions are skipped. Fail: a bad page, a short frac, or no overlap, is null. |
| `rectIou(a, b)` | Out: intersection over union of two fraction rects (arrays or `{x,y,w,h}` / `{rx,ry,rw,rh}`). Fail: a bad rect, or no overlap, is 0. |
| `findDuplicatePin(regions, spec, min)` | Out: the first kind `pdf` region with a uid, the same `pg`, and `rectIou` at least `min` (`PIN_IOU` when omitted). Fail: a bad page, a missing frac, or no uid, is null. |
| `pinSpecFromBlock(block, doc, pdfUid)` | Out: `{pdfUid, page, frac, caption}` or null. `page` is the block's 1-based page. Fail: a blank pdf uid, a page below 1, or no frac, is null. |
| `sourceAttrString(uid)` | Out: `Source:: ((uid))`. Fail: a uid outside `[\w-]{1,32}` is `""`. |
| `sourcePinOf(children)` | Out: `{uid, string}` for the first child whose string is exactly `Source:: ((uid))`. Reads `string` or `:block/string`. Fail: none is null. |
| `gestureSource(stored, altKey)` | Out: `stored` when Option is up. The opposite when Option is down. `"1"` and `1` count as on. One call flips once. |
| `readWithSource(storage)` | Out: true only when `getItem` returns `"1"`. Fail: a throw, or no storage, is false. |
| `writeWithSource(storage, on)` | Out: the boolean written. Stores `"1"` or `"0"`. Fail: a throw still returns the boolean. |
| `cardJsonPayload(opts)` | Out: `{markdown, size:{w,h}, kind, source?}`. Size defaults to 280 by 160. `source` is set only for a uid. Kind `table` also keeps `table` (cells, rows, cols, grid) and `caption`. |
| `parseCardJson(raw)` | Out: a `cardJsonPayload` when `markdown` is a non-blank string. Fail: bad JSON, a non-object, or a blank markdown, is null. |
| `pasteCardPlan(data, point)` | Out: `{x, y, w, h, markdown, sourceUid}` at `point`, or 0, 0. A table payload also returns `kind: "table"`, `table`, and `caption`. Fail: no markdown is null. |
| `pinDeepLink(opts)` | Out: `#/app/<graph>/page/<pageUid>?pxd-pin=<pinUid>`. Fail: a blank graph, or a uid that fails the uid test, is `""`. |
| `pxdPinTarget(hash)` | Out: `{pinUid, pageUid, graph}` from `?pxd-pin=`. Fail: no query, or a bad uid, is null. `?pxd=` is not this key. |
| `pinClickMode(event)` | Out: `sidebar` when Shift is down, else `main` when Meta or Ctrl is down, else `popover`. Shift wins. |
| `pinOpenPlan(region)` | Out: `{pdfUid, page, frac, pinUid}` for a supported kind `pdf` region (either macro). Fail: anything else is null. |
| `sourceOpenPlan({ sidebar, card })` | Out: `sidebar` when that PDF is already in the sidebar, else `reader` when a board PDF card exists, else `roam`. The sidebar wins when both are open. |
| `pinnedToast(page)` | Out: `Pinned p. N` for a page at least 1. Otherwise `Pinned`. |
| `pinOpenFallback({opened, plan, pageUid, now})` | Out: `{openPage, pending: {pinUid, until}}` when no mounted board opened the pin and the PDF's page uid is known; `until` is `now + PIN_PENDING_MS`. Fail: null when opened, or no pin uid or page. |
| `PIN_PENDING_MS` | 8000. How long a pin opened from an outline waits for a board on the PDF's page to mount. |
| `fracStyle(frac)` | Out: `{left, top, width, height}` as percents. Fail: a short list, or a non-finite number, is null. |
| `surroundingParagraph(doc, block)` | Out: the previous and next text on the same page, with the block, joined by spaces. Fail: no neighbour text is `""`. |
| `boardsFromRefs(rows)` | Out: `{uid, string}` for parents whose string matches `{{diagram` or `{{[[diagram]]`. Accepts tuples or objects. Repeats are dropped. Fail: a non-diagram row is skipped. |
| `pinPdfUrl(url)` | Out: the trimmed URL. Fail: a blank URL, or a URL whose path ends in `.enc` (before `?` or `#`), is `""`. `getDocument` is not called. |
| `pinWriteSteps(opts)` | Out: `{steps, writes, oneTransaction: true}`. `writes` is `steps.length`. With `props` false, card + table + container + pin + attr is 5. `props` true adds one step per card and per table. A reused pin skips container and pin. |
| `planPinWrites(spec)` | Out: `{uid, reused, creates, containerUid}`. A duplicate returns `reused: true` and no creates. Otherwise a container create (when `containerUid` is blank) then a pin create. The pin string is `serializeRegion`. Fail: a bad spec throws `TypeError`. |
| `commitPinWrites(io, spec)` | Out: `{uid, writes, reused, containerUid, steps, outside: 0}`. `io.createBlock` runs each create. A reused pin writes 0 and does not call `createBlock`. `io.generateUid` fills a missing pin uid. |
| `planCopiedSource({ markdown, source })` | Out: `{markdown, sourceUid, sourced}`. A `Source:: ((uid))` line is removed and kept as `sourceUid`. Every line from the second top-level bullet is indented, including lines already under that bullet. Fail: no body and no uid is `{markdown: "", sourceUid: "", sourced: false}`. An empty body with a uid is one bullet of `Source:: ((uid))` and `sourceUid` is `""`. |
| `copiedPartPlan({ block, doc, markdown, source, withSource })` | Out: one plan for copy, paste, drop, and chip insert. A table block, a GFM table (header, rule row, body), or an HTML table in the text returns `kind: "table"` with `table` and `caption`. A figure, a formula with no LaTeX, or image markdown returns `kind: "card"`, `image: true`, and a size from `figureCopySize`, or from a `pxd-size:: w h` line when that line is present. Anything else is a text card at 280 by 160. `Source::` and `pxd-size::` lines are stripped from `markdown`. |
| `copyMenuPlan({ id, block, doc, markdown, source })` | Out: the `copiedPartPlan` plus `text`. `id` is `source` or `card`. A figure's text appends `pxd-size:: w h`. `source` also appends `Source:: ((uid))`. Table text stays the raw markdown. Fail: any other id is null. |
| `KEPT_PARSE_WAIT_MS` | 2500. How long a Source click waits for a stored parse before flashing the page alone. |
| `waitKeptParse(load, opts)` | Out: the document `load` returns when it has `blocks`, else null. Races `load` against `opts.timeout` (`KEPT_PARSE_WAIT_MS` when omitted) or `opts.sleep`. A hanging load loses. A value with no `blocks` is null. Fail: a throw from `load` is null. |
| `refOpenPlan({ uid, string, shiftKey })` | Out: `{kind: "pin", mode, plan}` when `string` is a supported pdf pin. `mode` is `sidebar` when Shift is down, else `main`. Anything else is `{kind: "block", uid}`, or `kind: "sidebar"` when Shift is down. |
| `fracScrollTop({ frac, pageTop, pageHeight, viewTop, viewHeight, scrollTop })` | Out: the scroll offset that puts the fraction's top at 30% of the view. Fail: a short `frac`, or a page or view height that is not greater than 0, is null. |
| `notePendingPin(pending)` | Out: the pending pin stored for the next board mount, or null when `pinUid` is missing. One slot. A later call replaces it. |
| `takePendingPin(now)` | Out: the stored pending pin, once. Fail: nothing stored, or `now` past `until`, is null. The slot is cleared either way. |

## src/view/pdf-pin-view.js

The outline pin. Hover stays Roam's. A click opens the popover. The crop loads only after the pin intersects the viewport, and never for a `.enc` URL.

| Export | Contract |
|---|---|
| `buildPinChip(doc, spec, onOpen)` | Out: `button.pxd-chip.pxd-chip--source` with `data-pin`. Click calls `onOpen(pinUid, event)` and stops the event. Fail: no uid, or a doc that cannot `createElement`, is null. |
| `openPinPopover(opts)` | Out: `{el, close}`. The dialog shows the crop or `p. N`, the quote, the surrounding paragraph when present, and buttons Open in reader, Sidebar, Boards, Copy ref. Boards lists titles, or `No boards`. Copy ref passes `((uid))`. Fail: no doc or no region returns `{el: null}`. |
| `mountPdfPin(opts)` | Out: `{el, loads, destroy}`. Hides Roam's region button and paints the quote plus `p. N`. `loadCrop` runs once, only after `IntersectionObserver` reports an intersection, and only when `pinPdfUrl` keeps the URL. A click with no Shift or Meta opens the popover. Shift calls `onOpen` with `sidebar`. Meta or Ctrl calls it with `main`. `destroy` removes the pin and shows the button. Fail: a region that is not `k=pdf`, or a button `claimRegionButton` rejects, returns a noop and does not call `loadCrop`. No observer means no crop. |

## src/model/query-run.js, src/host/query-backend.js, src/view/query-card.js

Query cards. A block whose whole string is `{{[[query]]: ...}}` or `{{query: ...}}` paints its own list when Plexus can translate it; otherwise Roam renders it and Plexus keeps the uids it rendered. Saved views of the Roam Reader "Advanced Query Builder" live on the page `Roam Reader Saved Views` (empty on the graphs checked, format undocumented), so they are not read.

| Export | Contract |
|---|---|
| `parseQuery(string, {now})` | Out: `{ok: true, ast, title}`. Clauses: `{and:}`, `{or:}`, `{not:}` (inside `and` only, with one positive clause), `[[page]]`, `#tag`, `#[[page]]`, `((uid))`, `{between:}` of two dated pages or `yesterday`/`today`/`tomorrow` (31 days at most, expands to an `or` of daily pages). `[[TODO]]` and `[[DONE]]` are page refs. A bare list is an `and`. A leading `"title"` is kept. Fail: `{ok: false, reason}` for `{search:}`, `{by:}`, `{daily-notes:}`, other relative dates, a lone `not`, a bare word, or bad syntax. |
| `runQuery(ast, backend, opts)` | Out: `{status: "ok", uids, partial}`. Each leaf is read once, with a yield between leaves. `and` intersects, `or` unions, `not` subtracts. Fail: `status` is `slow` (over 4 s), `error`, `cancelled` or `unsupported`, with no uids. |
| `loadQueryRows(ast, backend, opts)` | Out: rows newest edit first, at most 200 (`total` is the count before the cap), painted 30 at a time. `partial` when a hot page skipped its wide read or the cap cut results. |
| `queryRow(detail)` / `rowDragPayload(row)` | Out: a block row drags `((uid))`, a page row `[[Title]]`, on `application/x-plexus-card` and `text/plain`. |
| `createQueryBackend(host)` | Out: `hits(leaf)`, `times(uids)`, `details(uids)`. A page or block leaf is the blocks that cite it, the blocks under those, and for a page the blocks on it. Over 1500 citing blocks it skips the descendant read and reports `partial`; over 3000 it reads nothing and reports `partial`. |
| `createQueryCards({doc, host, storage, graph}).mount(parent, uid, string)` | Out: the card body, or `null` when the query needs Roam's renderer. Paints cached rows at once, runs once when idle, reuses a run for 15 s, and has a refresh button and "Show N more". |
| `.watchFallback(card, live, uid)` | After 1.8 s, stores the uids Roam rendered. When the render failed or is empty it shows the last stored rows. |

## src/model/inbox.js, src/view/inbox.js

Daily-note inbox. The pill `Inbox (N)` appears on a board when daily-page blocks cite the board's page title or its `{{[[diagram]]: title}}` title. There is no `plexus.title` prop; the title is the block string.

| Export | Contract |
|---|---|
| `inboxTitles({pageTitle, boardTitle})` | Out: unique names, never `Untitled board`. |
| `inboxPlan(titles)` | Out: one `[:find (pull ?p [... {(limit :block/_refs 1000) [...]}]) :in $ ?t ...]` per title. No graph scan. |
| `readInbox(q, titles)` / `inboxEntries(rows)` | Out: `{entries, full}`. Reads pull keys with or without `:block/`. `full` is true when a pull hit the 1000 limit. |
| `filterInbox(entries, {onBoard, skip, cap})` | Out: daily-page blocks only (`isDailyTitle`), not on the board, newest first, at most 100. |
| `createInbox(opts)` | Out: `{sync, refresh, rows, dispose}`. First read waits for idle, again when the list opens. Place and drag add a `((uid))` card through `addStringsBeside`; the row leaves at once. |

## src/model/hit-grid.js

W7 H1-2. A uniform grid over item rects that `hitTest` (src/model/board.js) reads when the `hitGrid` speed flag is on and the board has 64 items or more. The result of `hitTest` is the same as the linear pass for every input.

| Export | Contract |
|---|---|
| `gridFor(board, rects)`, `candidatesAt(grid, point)`, `setHitGridEnabled(on)`, `hitGridBuilds()`, `resetHitGrid()` (src/model/hit-grid.js) | `gridFor` returns the grid for a (board, rects) pair, built lazily and cached per `rects` object (stamp: order, items, item count, rect count), or null when the linear pass should run: the flag off, a board under 64 items, or a `rects` object that is new while the last build is under 100 ms old (a drag replaces `rects` on every move). The cell is the larger of 40 and the median card width and height; a rect over 36 cells goes to a shared list merged in at query time. `candidatesAt` gives the paint-order indices near a point; the caller applies the same two passes, type, exclusion and section bands as the linear `hitTest`. `hitGridBuilds` counts builds (tests). |

## src/model/board-rule.js

`window.__plexusDiagram.rules` carries the Datalog rule `(board-member ?board ?b)`. Checked live 2026-10-11: `roamAlphaAPI.data.q` accepts a rules string as a `%` input and combines it with Roam's own rules (`refs-page`), but no call registers a rule for other callers, and Roam's docs say custom rules are not supported. So the rule is a string you pass.

| Export | Contract |
|---|---|
| `rules.boardMember` | The rule text. A card is a direct child of the board that is not a Connections, snapshots, regions or trails container, or a child of a section anywhere under the board. Sections themselves are members. Legacy heading sections with no `plexus` props are not. |
| `rules.q(query, ...inputs)` | `roamAlphaAPI.data.q(query, rules.boardMember, ...inputs)`. The query needs `:in $ %`. |
| `installBoardRules(api, win)` | Sets `api.rules`; the returned function removes it on unload. |

```clojure
[:find ?s
 :in $ %
 :where [?board :block/uid "X"]
        (board-member ?board ?b)
        [?b :block/string ?s]]
```

Pass `window.__plexusDiagram.rules.boardMember` as `%`, or call `window.__plexusDiagram.rules.q(query)`.

## src/model/pdf-page.js

A PDF card can be a page link. `[[Title]]` (or `[label]([[Title]])`) is a PDF card when the first top-level `{{[[pdf]]: url}}` / `{{pdf: url}}` block on that page is the PDF. The item is `kind: "pdf"` with `target: {kind: "block", uid: <pdf block>, page: <title>, pageUid}`, so everything keyed by the pdf block uid or url (cover, reader, parse, pins, Ask AI, search) resolves through the target. `semanticRef` of such a card is `[[Title]]`. Old-style cards (the pdf block itself on the board) keep `target.kind === "self"`. Pure: no reads, no writes.

| Export | Contract |
|---|---|
| `isPdfString(s)` | True for a trimmed string that starts with `{{[[pdf]]:` or `{{pdf:` (lowercase only). |
| `pageCardRef(s)` | `{title, label}` for `[[Title]]` or `[label]([[Title]])`. Nested refs or extra text return null. |
| `pdfOfPageNode(node)` | A pulled page -> `{pageUid, title, pdfUid, string, children?}` for its first top-level pdf block by order, else null. `children` is the pdf block's sorted children when the pull carried them. |
| `pdfPageName(title)` | The part before the first ` -- ` (Roam's own PDF page title is `<title> -- <authors> -- … -- <hash>`). |
| `cleanPageTitle(s)`, `pdfPageBaseTitle({display, fileName})`, `uniquePageTitle(base, taken)` | A new page title: the card's display title, else the file name, else `PDF`; ` (2)`, ` (3)`, … while `taken(title)` is true. |
| `isInlinePdfCard(item)`, `inlinePdfCards(board)` | Old-style PDF cards (type `card`, kind `pdf`, target `self`). |
| `planPdfMigration(board, deps)` | The dry run of "Move PDFs to their own pages" for one board. deps `{graph, urlOf, layoutOf, findPage, pageExists, titleFor, newUid}`. Out `{graph, boardUid, moves, edges, skipped}`. A move carries `{pdfUid, url, parentUid, order, cardUid, cardString, layout, page: {uid | null, newUid?, title, reuse, why}}`. A second PDF with the same url is skipped (`same-file`); a found page whose pdf block is a different block is skipped (`page-has-pdf`). `edges` rewrites only connections that touch a moved card: new endpoint uid and the string rebuilt with `[[Title]]`. A board with no old-style card plans nothing. |
| `migrationLines(plan)` | Lines for the dry-run dialog. |

Session: `layoutOf(uid)`, `addPdfPageCards(rows)` (rows `{title, x, y, pageUid?, newPage?, url?}`; a new page gets the pdf block first), `movePdfsToPages(plan)` (one undo group: page create, drop `:plexus` from the pdf block (other props stay), `block.move` to order 0 of the page, the `[[Title]]` card at the old parent and order with the copied layout, then edge strings and endpoints; resolves `{moved, edges}`, `{moved: 0, refused: "graph" | "board"}` for a plan from another graph or board, and writes nothing on a second run). Host: `pdfOfPage(title)`, `findPdfPage({url, sha})` (`:pdf/url`, then `:pdf/content-hash` = the file's sha256, then a page whose top-level pdf block has the url), `pageExists(title)`, `createPage({uid, title})`, `graphName()`.

## src/model/highlight-ask.js

| Export | Contract |
|---|---|
| `highlightAsk({highlight, string, uid, parsed?, title?})` | `highlight` is `highlightModel(...)`. Text: with a parse, `{doc: parsed, focus: {selection, page}}` (the parse supplies the nearby text); without, a `selectionDoc`. Area: the `![](url)` snapshot is the figure `image`; with a parse the focus is the page, without it an `imageDoc`. `source` is `{sourceUid: uid}`. Null for an empty text highlight or an area with no image. |
| `highlightPart(ask, {uid, pdfUid, url})` | The basket part, keyed `hl:<uid>`. |
| `highlightImageUrl(string)` | The url of the first `![](url)`, else `""`. |

## 3.60.0 additions

Excalidraw in the map, Kanban and table fixes, library and map leftovers, Advanced settings.

| Export | Contract |
|---|---|
| `drawings()` (src/host/roam-plexus.js, on the adapter `createPlexusLibrary` returns) | Out: a Promise of a copy of the drawing rows `{uid, name, pageTitle, edited, texts}`. These are the same list and the same keep time as `find`. Resolves `[]` when Roam Plexus is not available or the read fails. No write. |
| `layoutAtlas(entries, {…, drawings})` (src/model/atlas-layout.js) | `drawings`: null, or the rows above. Each row becomes a tile with id `drawing:<uid>` and role `drawing` in region `region:excalidraw` behind the Excalidraw chip. Drawing tiles are not in `tileOf`, so board links never point at them. |
| atlas view options `plexus`, `onLeaveFor(go)` (src/view/atlas-view.js) | `plexus`: the adapter, or a function that returns it. Without it the map has no Excalidraw chip. `onLeaveFor(go)`: called before Open or Open in sidebar leaves the map for a drawing. `stats()` adds `drawings` and `drawMatches`. A drawing tile's menu has only Open and Open in sidebar. |
| `laneAvoidRects(board, rects, selUid)` (src/model/attr-lanes.js) | Out: the rects `{x, y, w, h}` of every bound lane (a section with look `lane` and a `laneAttr`). A lane that holds `selUid`, or is `selUid`, is left out. Cmd+Enter placement stays out of these. Out: `[]` for a board with no items. |
| `setAttrOptions({commaRefs, remoteProxies})`, `attrOptions()` (src/model/attr-model.js) | Out: `{commaRefs, remoteProxies}`. Both are false unless set to `true`. `commaRefs` makes `[[a]], [[b]]` two values; when false it is one text value. `remoteProxies` makes the host's `attrKidsMany` add the attributes under blocks elsewhere whose whole text is the entity's ref. `settings.js` sets both, and a change takes effect on the next model build. |
| `kanbanExtraValues(row, field)`, `kanbanRefusal(row, field)` (src/model/kanban.js) | `kanbanExtraValues` returns how many values beyond the first one the column shows (0 for the To do, highlight and status fields). `kanbanRefusal` returns `""`, or the toast text for a card that holds several values of `field`. |
| `belowHeader(land, top, {snap, pitch})` (src/model/library-drop.js) | Out: `land` with `y` raised to `top` when it lay above it, or to the next grid line when `snap` is on. Otherwise `land` unchanged. |
| `DAY_PDF_Q` (src/host/library-days.js) | The query for the calendar's PDF cells: blocks on the given day pages whose string contains `pdf`. At most 50 rows a day are kept. |
| `LIB_COVER_RETRY_MS` (src/view/library-covers.js) | `[30000, 120000]`: a failed cover is tried again after 30 s and then after 2 min, then left. |
| `shapeCardLook()` (src/settings.js) | Out: `framed` (the default) or `unframed`. This is the Advanced setting Shape cards. |
| `boardToMarkdown(board, rects, {blockTexts, blockKids, labels})` (src/model/export.js) | `blockKids`: a Map from uid to the child tree (`MD_KIDS_DEPTH` = 3, `MD_KIDS_LIMIT` = 200). A referenced or embedded block prints with its children. `labels`: an optional Map that is filled with uid -> the line each card and section prints. The AI tool `read_board` uses those lines as titles and adds a `ref` field for a card that points at a block or page. |

## 3.61.0 additions

Locking (HEP-5), Contents outline (HEP-6), Card block focus (HEP-7), Board tags & Active 30d/90d view in Atlas (HEP-16, Gap #4), Sort into piles + Compass relation vocabulary (Gaps #1–#3), More AI tools (HEP-17), Mind-map editing (HEP-18), and Round 10 polish.

| Export | Contract |
|---|---|
| `window.PlexusDiagram.sortIntoPiles(boardUid, fragmentsOrOptions)` (src/model/public-api.js) | Opens the board (if needed) and launches the Sort into piles ghost-section preview for the given fragments or source option. |
| `window.PlexusDiagram.sendFragmentsToBoard(boardUid, uids, {sort = true})` (src/model/public-api.js) | Sends a batch of loose fragment UIDs (or `{uid, text}` objects) from a sibling extension (e.g. Fragment Queue) onto a Plexus board, optionally opening Sort into piles. |
| `isBoardLocked`, `isOwnLocked`, `isItemLocked`, `canMutateItem`, `LOCKED_TOAST` (src/model/lock.js) | Pure lock model backed by `plexus.locked: true` on board or card/section props. Blocks structural mutation while allowing pan, zoom, text edit and undo. |
| `readFocusUids`, `writeFocusUids`, `filterFocusedBlocks`, `focusCountLabel` (src/model/card-focus.js) | Pure chosen-blocks focus model backed by `plexus.focus` (array of child uids) in card props. Leaves source pages unchanged. |
| `boardContentsTree`, `activeInViewport` (src/model/contents.js) | Builds a folding reading-order outline tree of sections, nested boards, cards, trails and views purely from the in-memory board model; highlights the innermost item covering the viewport center. |
| `groupFragmentsIntoPiles`, `planPilesLayout` (src/model/piles.js) | Deterministic primary grouping by shared `[[page links]]` / `#tags` with human-readable reasons, optional semantic-search pass on leftovers, and ghost-section layout obeying the 45-write cap. |
| `readCompassRelations`, `filterCompassRelations` (src/model/compass-relations.js) | Safely reads `window.RoamCompass.ontology()` on demand (never cached) to offer Compass's relation vocabulary in arrow label editors. |
| `extractBoardTags`, `applyTagDiff` (src/model/atlas-tags.js) | Reads board block tags and attributes (including bare `Name::` children) for Atlas tiles and tag filtering, and diffs `#tag` edits in one undo step without disturbing `{{[[diagram]]}}`. |
| `queryActivePages`, `sizeActiveTiles` (src/model/atlas-active.js) | On-demand 30d/90d active-page query (capped at 60 pages, daily notes toggleable) with log-scaled tile sizing and board cross-reference. |
| `createAiTools` additions (src/model/ai-tools.js) | Adds `add_text_or_shape`, `add_mindmap`, `recolor_items`, `move_items`, `read_pdf_highlights`, `delete_items` (returning a plain-JSON `restore` payload), and `restore_items` (13 tools total, 45-write cap, one undo step). |
| `planDeleteNodeKeepChildren`, `planMindMapToCards` (src/model/mind-tree.js) | Pure planners for `Alt+Delete` (delete mind-map node and lift children) and **Turn into cards** (nodes → board cards + arrows, 45-write cap, one undo step). |

## 3.62.0 additions

Pen on the board (HEP-10), Gallery view (HEP-8), Flashcard study (HEP-9), and Pen & text notes on PDF pages (HEP-11).

| Export | Contract |
|---|---|
| `INK_MAX_WIDTH` (src/model/ink.js) | The widest stroke an ink item stores (64 world units in its box); `inkWidth` clamps to it. |
| `strokesBounds`, `normalizeInkItem`, `strokesHitByEraser`, `inkToExcalidrawElements` (src/model/ink.js) | Pure freehand ink geometry, pressure-modulated path serialization (`plexus.ink`), eraser hit-testing, and Excalidraw `freedraw` export. |
| `galleryCards`, `extractCardCover`, `gallerySources` (src/model/gallery.js) | Pure cover-grid model for whole board, followed sections, and query cards (image > PDF > drawing > text cover priority, sort by title/created/edited, zero writes). |
| `buildStudyDeck`, `readCardSchedule`, `scheduleReview`, `planReviewWrites` (src/model/flashcards.js) | Pure SM-2 flashcard deck builder (Trails order or reading order) with Roam Memo auto-detection and scalar attribute fallback. |
| `planPdfPenNote`, `planPdfTextNote`, `pdfAnnotationsOnPage` (src/model/pdf-annotate.js) | Pure PDF page-fraction pen & typed-note annotation planner writing Roam-compatible highlight blocks + ink/note children in one undo group. |

## 3.63.0 additions

Speed Wave 5 performance helpers and cleanup hooks.

| Export | Contract |
|---|---|
| `sameJsonValue(a, b, inArray, skipKey)` (src/session.js) | Allocation-free structural equality matching `JSON.stringify(a) === JSON.stringify(b)` with an optional top-level key skip for diffing board items without serializing. |
| `ATLAS_QUIET_MS`, `createQuietIdle(opts)` (src/feature.js) | Holds background Atlas prewarm slices until `ATLAS_QUIET_MS` (3500 ms) after the last board open unless the Atlas overlay is open. |
| `ATLAS_SLICE_MS` (src/model/atlas-index.js) | 6 ms slice budget for Atlas background name/diagram indexing. |
| `disposeTopbarCache()`, `topbarStats` (src/view/fullscreen.js) | Disconnects cached `.rm-topbar` `ResizeObserver` entries on extension unload and exposes topbar read/hit counters. |

## 3.64.0 additions

Video & YouTube cards with Roam-native timestamps (HEP-12), Depot-safe EPUB reader & highlights (HEP-13), Web page cards with readable text & highlights (HEP-14), Picture OCR in Card Library search & Depot (HEP-15), and Automatic picture kind sorting (IMG-1).

| Export | Contract |
|---|---|
| `classifyVideoUrl`, `parseVideoSource`, `parseVideoTimestamp`, `formatRoamTimestamp`, `formatDisplayTime`, `parseTimestampSeconds` (src/model/video-macro.js) | Core-resident Roam video/audio/YouTube/Vimeo/Loom/upload URL parser and Roam-native `{{[[video-timestamp]]: ((uid)) HH:MM:SS}}` formatter/parser (`fRb` / `hRb` parity). |
| `extractTranscriptLines`, `parseVttOrSrt`, `parseCaptionsXml`, `planTranscriptWrites`, `planTimestampCard`, `fetchVideoText` (src/model/video.js) | Lazy `read`-piece transcript extraction, caption/VTT/SRT parsing, capped collapsed `Transcript` write planner, and timestamp card planner. |
| `createVideoPane` (src/view/video-pane.js) | Lazy `read`-piece side pane playing YouTube/Vimeo/Loom iframes (`postMessage` seek) and user-uploaded Roam `<video>`/`<audio>` (with `.enc` blob URL cleanup), clickable timestamps, Insert timestamp, on-demand Get/Paste transcript, and drag/add to board. |
| `parseEpubSource`, `isEpubCard`, `epubCardState` (src/model/epub-source.js) | Core-resident EPUB card and EPUB highlight card detector. |
| `unzipEpub`, `parseEpubBytes`, `chapterBlocks`, `locateHighlightInChapter`, `planEpubHighlightWrite`, `writeEpubHighlight`, `blockRuns` (src/model/epub.js) | Pure-JS zero-`eval` Depot-safe ZIP (`DecompressionStream("deflate-raw")`) and EPUB 2/3 OPF/ToC/chapter parser with zip-bomb caps and `plexus-epub` highlight locator planner. |
| `createEpubPane`, `loadEpubBytes` (src/view/epub-pane.js) | Lazy `read`-piece EPUB reader side pane with ToC, chapter navigation, font scaling, text-selection highlights in one undo group, click-to-jump from highlight cards, drag/add to board, and blob URL cleanup. |
| `mayBeWebLink`, `parseWebCardSource`, `readWebCardChildren` (src/model/web-link.js) | Core-resident web link card detector (excluding PDFs, EPUBs, pictures, videos and Roam uploads) and stored readable-text/highlight child reader. |
| `extractReadableHtml`, `planReadableWrite`, `planWebHighlight`, `roamSafe` (src/model/web-card.js) | Lazy `read`-piece HTML article extractor (`og:title`, `og:image`, bounded paragraphs), Roam-syntax escaping, collapsed `Readable text` writer, and `Highlights` writer. |
| `fetchReadable` (src/host/web-fetch.js) | On-demand public-URL web fetcher (direct CORS, then Roam's CORS proxy via `isProxyableUrl`, never private/local/Roam uploads) with quiet fallback on blocked sites. |
| `createWebReader` (src/view/web-pane.js) | Lazy `read`-piece web reader side pane with on-demand fetch, Paste article text fallback, text-selection highlights, and drag/add highlight cards onto the board. |
| `createHelperImageOcr` (src/host/helper-image-ocr.js) | Depot-safe adapter delegating picture OCR bytes to the paired local parse helper's `POST /v1/ocr-image` (`127.0.0.1` loopback only, Apple Vision on macOS). |
| `ocrImageBytes` (src/host/parse-helper-client.js) | Sends raw image bytes (`image/*`) to `POST /v1/ocr-image` on the local parse helper with bearer auth and loopback address space. |
| `IMAGE_KINDS`, `IMAGE_KIND_SET`, `KIND_REV`, `normalizeImageKind`, `extractPixelCues`, `classifyImageKind`, `effectiveImageKind`, `kindFilterMatch` (src/model/image-kinds.js) | On-device picture kind classifier (`photo`, `screenshot`, `chart`, `diagram`, `table`, `page`, `handwriting`, `cover`) fusing 64×64 pixel/shape/palette/text cues with optional CLIP prototypes under high-precision abstention gating and sticky manual `userKind` overrides. |
| `decodeProtos` (src/model/image-kind-protos.js) | Compact Int8-quantized 512-dim CLIP text prototypes for the 8 picture kinds (Depot-safe pure JS). |

## 3.67.0 additions

### Clippings (a source pin card drawn as its page rectangle)

| Export | Contract |
| --- | --- |
| `CLIP_WIDTH`, `CLIP_HEADER`, `CLIP_BUCKET`, `CLIP_MAX_PX`, `CLIP_MIN_FRAC`, `CLIP_PAD` (src/model/clipping.js) | Card width and header height for a new clipping, render-width bucket and cap, smallest rectangle side, paragraph padding. |
| `PIN_REFS_PULL` (src/model/clipping.js) | The bounded read (`(limit :block/_refs 3)`) of who refers to a clipping's pin. `session.reshapeClipping` rewrites the pin only when the card is its one referrer; otherwise the card gets a pin of its own. Clipping writes never reuse an old `plexus-region` pin. |
| `clipRect`, `fracOf`, `clippingOfString`, `reshapeRect`, `boundsOfRects`, `padRect` (src/model/clipping.js) | Page-fraction rectangle maths. `clippingOfString` returns `{pdfUid, page, frac, caption}` for a `plexus-pin` block with a rectangle, else null. |
| `highlightGeometry`, `highlightShapes`, `intersect`, `overlapping`, `paintList`, `paintKey`, `highlightsInClips` (src/model/clipping.js) | Read Roam `:pdf-highlight` props and pick, clip and key the highlights inside a rectangle. Pure; never writes. |
| `renderStep`, `renderPlan`, `clipAspect`, `clipCardSize` (src/model/clipping.js) | Zoom-step render width, pdf.js scale and offset for the rectangle, and card size for its aspect. |
| `paragraphRect`, `clipSelectionBox` (src/model/clipping.js) | Default rectangle (the paragraph around a text selection) and a selection on a clipping turned into page points. |
| `createClippings` (src/view/clipping-view.js, piece `clip`) | Draws clipping faces through `sharedBgBudget()`, repaints on highlight changes (one page watch per clipped PDF page with a card on screen), and offers text selection and edge handles. `{supports, mount, refresh, refreshPage, sharpen, stats, dispose}`. |
| `ANNOT_COLORS`, `ANNOT_HEX`, `INK_KEY`, `NOTE_KEY`, `INK_SPACE`, `annotColor`, `rectFractions`, `safeInkPath`, `pdfAnnotationsOnPage`, `recordOf`, `walkHighlights`, `childMarker` (src/model/pdf-annot-read.js) | Read side of PDF pen and typed notes, shared by the reader layer and clippings (re-exported by `pdf-annotate.js`). |
| `clipAnnotations`, `strokeInside`, `clipViewBox`, `inkStrokeWidth`, `NOTE_TITLE_MAX`, `INK_WIDTH` (src/model/clipping-ink.js) | Saved strokes and note markers inside a clipping's rectangle, the SVG viewBox that clips them, and the pen width on a face. |
| `highlightOfSelection`, `extentPosition`, `canSetExtent` (src/model/clipping.js) | The highlight a text selection lies on; that highlight's position moved to a clipping's rectangle; whether the card menu offers "Set highlight to this extent". |
| `setHighlightExtent` (session), `updateHighlightPosition` (host) | Rewrite the highlight a clipping was made from so it covers the clipping's rectangle. One write, one undo step. |
| `reshapedCardSize` (src/model/clipping.js) | Card size that follows a clipping's new rectangle. |
| `pdfBlockForUrl` (src/model/clipping.js) | The `{{pdf}}` block for a PDF page's url: a PDF card on the board, then the page-ref read (`host.pdfBlockByUrl`, linked PDFs), then the board's cached PDF block list (uploaded PDFs, whose page has no ref to the block). |
| `makeClipping`, `reshapeClipping`, `showAsClipping`, `showAsHighlight`, `clipOfCard` (session) | New pin plus card, rectangle and card size, or highlight card and back. Each user action is one undo step. |
| `highlightText` (read pane) | `{page, bbox, pageSize, text}` (points): waits for the page's text layer, then writes through Roam's highlighter (`makeHighlight`). Returns `{path}`. |
| `refreshClips`, `clips` option (read pane) | The reader outlines this board's clipped rectangles; `This board` limits the highlight list to highlights inside them (the card badge keeps the full count). |

### Print for markup

| Export | Contract |
| --- | --- |
| `SHEET_MACRO`, `SHEET_CONTAINER`, `SHEET_TYPE`, `isSheetString` (src/model/sheet-block.js) | The names of a print record: its `{{[[plexus-sheet]]}}` macro, the `Print sheets` child and its `plexus.type`. The only part of the sheet model in the start code. |
| `PAPERS`, `MARGINS`, `MAX_TILES`, `MAX_SHEET_ID`, `paperSize`, `marginMm`, `tilesOf`, `markBand`, `contentBox`, `fitRect`, `planSheets`, `planPdfSheet`, `newSheetId`, `paperLabel`, `sheetRecord`, `parseSheetRecord`, `sheetsOnBoard` (src/model/print-sheet.js) | Paper and tile layout inside the corner marks (content is the paper less the mark band less the margin), one scale over all tiles, each sheet's `rect` = the world rectangle its whole paper covers, a free 20-bit sheet id, and the record block (`plexus.sheet = { id, kind, rect \| page, paper, w, h, made }`, a PDF record also `box` in mm). `parseSheetRecord` reads roam-plexus records too; `sheetsOnBoard(host, uid)` reads the `Print sheets` children and writes nothing. |
| `writeSheets` (session) | `{targetUid, records}` under a board or a PDF block: the collapsed `Print sheets` child (`plexus.type = sheets`, never a card, never copied) and one block per record, one undo step. |
| `mountSheetChip` (src/view/sheet-chip.js) | Shows Roam's `{{[[plexus-sheet]]}}` button as a small `Print sheet` chip; `destroy` gives the button back. |
| `contentGroup`, `defsSvg`, `boardSheetSvg`, `pdfSheetSvg`, `printHtml`, `clipFaceSvg` (src/model/print-sheet.js) | The pure markup of print: the shared board content, one sheet SVG with marks, the document the hidden iframe prints (named `@page` per paper size), and a clipping page image with its highlights and pen. |
| `boardToSvg` option `faces` | `Map` item uid to `{title, aspect, render(box)}`: a card drawn as its title and a picture instead of a title only. |
| `itemRows`, `layoutRows`, `estimateWidth`, `measurerFor`, `bodySvg`, `cardBodies` (src/model/print-content.js, piece `print`) | What a card shows on screen as rows (text, block, page, highlight and text items; same folding and row caps), wrapped to its width and cut with "…" at its height. `cardBodies(items, read)` returns the `bodies` map. |
| `boardToSvg` option `bodies` | `Map` item uid to `{render(box, style)}`: a card or text item drawn with its content instead of its title. Without it the picture is unchanged. |
| `CONTENT_LIMIT`, `CONTENT_DEPTH`, `childString`, `childKids`, `visibleKids` (src/view/cards.js) | The card outline's row and depth caps and child readers, shared with print so paper shows the rows the screen shows. |
| `parseSheetRecord` `foreign` | `true` for a roam-plexus record (`kind: "excalidraw"`, with `drawingUid`), `false` for a Diagram one. A Diagram record also has `print`, the render options; `lifted` comes back when present. |
| `renderImage` (clippings view) | `(spec, {width, waitMs})` gives `{href, aspect, marks, strokes, notes, frac, pageWidth}` or null; writes and watches nothing. |
| `openPosterDialog`, `boardAreas`, `boardContent`, `clippingsOn`, `selectionUids`, `printFrame`, `DRAW_TIMEOUT_MS` (src/view/print-dialog.js, lazy piece `print`) | The "Print as poster" dialog, its areas, and the hidden-iframe print. The preview writes nothing; Print writes the records first, then prints. |
| `openPdfPrintDialog`, `MAX_PDF_PAGES` (src/view/print-dialog.js), `pageCount` (clippings view), reader option `onPrintPages(pdfUid, source)` | "Print pages for markup": one marked sheet and one `pdf` record per page, the records under the PDF block. Pages are drawn without Roam highlights. |
| `recordView`, `boardOriginalSvg`, `pdfOriginalSvg` (src/model/print-sheet.js) | The original a photo lift compares against. `recordView(record)` turns a parsed print record into the print options (margin default narrow); `boardOriginalSvg(record, content)` draws the record's paper area without marks from board content made with the record's own print options; `pdfOriginalSvg(record, href, strokes)` places the PDF page image in the record's `box` and adds earlier lifted pen notes (mm strokes). Pure markup, writes nothing. |
| `sheetContent({ doc, host, board, rects, items, uids, blockText, renderImage, imageHrefs, timeoutMs, rawInk, win })` (src/view/print-dialog.js) | The board content for one printed sheet, as print draws it (card bodies, clipping faces, ink; `rawInk` also draws lifted raw ink). Returns `{ svg, faces }`, `faces` a Map of clipping uid to face aspect. Writes nothing. |
| `liftInkItem(strokes, { color, width })`, `FINGERPRINT_NEAR_MM` (src/model/lift-apply.js) | `liftInkItem` is `normalizeInkItem` for lifted ink; a stroke wider than `INK_MAX_WIDTH` (a band or Other region, whose width is its box height) is stored scaled down and the item keeps its world size. A fingerprint also matches when every edge lies within `FINGERPRINT_NEAR_MM` (1 mm), so a thin underline found 0.1 mm off is already lifted. Ink past an item's caps goes on in another item (pen notes likewise past 6000 points); over the write cap a note card made for nothing typed is dropped with its ink. |
| `LIFT_CAP`, `FINGERPRINT_IOU`, `LIFT_WRITE_CAP`, `NOTE_LINES_MAX`, `MARK_CODES`, `fingerprintOf`, `boxIou`, `cleanFingerprints`, `isLifted`, `standingFingerprints`, `nextLifted`, `alreadyLifted`, `landedEntries` (src/model/lift-apply.js, lazy piece `lift`) | Lift fingerprints: `{ k, b }` with kind `p d n a h u s` and a box in sheet mm rounded to 0.5. A mark is already lifted when an entry of the same kind overlaps at IoU >= 0.6. `standingFingerprints` keeps only entries whose block still exists; `nextLifted` caps the record list at 4000. |
| `separateOptionsFor`, `toggleOf`, `otherMarks`, `noteString`, `marksOf`, `noteMarks`, `boardInkColor`, `annotColorOf`, `sheetToWorld`, `sheetToPage`, `clipTransformed`, `clipFor`, `pageBoxOnClip`, `planBoardLift`, `planWrites`, `planCounts`, `planPdfLift`, `positionOfRects`, `pdfWriteOps`, `textInBox`, `textInRects`, `couldNotLineUp`, `CLIP_OVERLAP`, `CLUSTER_MM`, `BAND_LAYER`, `RAW_LAYER`, `INK_LAYER`, `NOTE_LAYER`, `EDGE_LAYER` (src/model/lift-apply.js) | The pure lift planner. `planBoardLift({ record, result, toggles, texts, clips, cards, existing, cap })` turns a lift result into ink items, clipping highlights (only on clippings with no crop, flip or turn), notes and arrows, leaving what was lifted before and what is over the 40-write cap. `planPdfLift` does the same for a PDF page record; `pdfWriteOps` turns it into Roam PDF highlight and pen-note block ops with the landing fingerprints. Missing `marks` read every pen stroke as ink and every highlighter rect as a highlight. A mark's own `width` (sheet mm) sets the ink width; `result.other` regions become translucent band items (or highlights on a PDF page) only when the `other` toggle is true (off by default; `otherMarks`); a note with nothing typed and `rows` becomes a card with one empty line per row (`noteString`, at most `NOTE_LINES_MAX`) while its ink stays visible. |
| `RESIDUE_MM` (src/model/lift-apply.js) | `isLifted(existing, fp)` also counts a speck (both sides at most `RESIDUE_MM` mm) that lies inside a lifted mark's box (1 mm slack) as lifted, whatever its kind: on a new photo of a lifted sheet the redrawn ink leaves such specks. |
| `shouldWarnLineUp` (src/model/lift-apply.js) | `shouldWarnLineUp(result)`: true when a lift result's `not-lined-up` reason should show the "did not line up well" warning. A sparse sheet (few printed lines) held by all four finder marks (`markScore` 1) and a read code, with no `suspect` flag, does not warn: its residual measures the empty paper, not the fit. The lift dialog's ctx may give `createdAt(uids) -> Map(uid -> :create/time)`; cards made after the record's `made` time are left out of the original (they were not on paper). |
| `mergeBands`, `TEXT_COVER` (src/model/lift-apply.js) | `mergeBands(highlights, gap)`: same-colour highlight bands on one page that share some x and lie within `gap` (page fraction; the lift dialog uses 1 mm on paper) become one highlight before writing; rects union, fingerprints (`fps`) and notes are kept, so a re-lift finds every merged mark lifted. `textInRects` reads the line a band covers most (at least `TEXT_COVER` of its height) when no line's middle lies inside the band. |
| `lookupSheet`, `knownSheetIds`, `GUESS_NOTE`, `sheetSizes`, `pickOptions`, `sheetLabel`, `overlayShapes`, `noteCropBox`, `FOREIGN_TEXT`, `NO_RECORD_TEXT`, `NO_CODE_TEXT`, `NO_MARKS_TEXT`, `NO_SHEETS_TEXT` (src/model/lift-apply.js) | Sheet match: a read code finds its record among this board's or this PDF's records (`ok`), no code or no match asks to pick (`pick`), a code from a Roam Plexus drawing stops with "Printed from a Roam Plexus drawing" (`stop`). A guessed code (`codeGuess`, from `knownSheetIds` of this board's records) returns the record with `guess: true`; the dialog adds `GUESS_NOTE` ("code partly read") to the sheet line and keeps the picker open. |
| `QUICK_SIDE`, `QUICK_TIMEOUT_MS`, `EXPORT_MAX_SIDE`, `SHEET_NOT_DRAWN`, `PHOTO_NOT_READ`, `liftError`, `isLiftError`, `decodePhoto`, `offerOf`, `quickLook`, `rasterSvg`, `cropPhoto` (src/host/lift-photo.js) | Browser side of the lift: decode a photo blob to RGBA (`createImageBitmap` resize), a quick look (`probeMarks` with this board's known sheet ids) on a 1000 px copy that gives up after 1.5 s; `offerOf` says when it earns "Lift onto board?" (marks with a read or guessed code, or marks with no code), rasterise an original SVG (over 4096 px, an empty blob or a failed load throw "Could not draw the printed sheet"), and crop a note box for handwriting reading. |
| `pdfPartText(fail, count)` (src/view/lift-dialog.js) | Why the PDF part of a lift cannot be written (`no-page`: the PDF has no Roam page yet; `page`: a page did not read; anything else: the marks could not be placed), ending "Nothing was written." `count` names the board sheet's highlights on that PDF. Apply builds every PDF part first and, when one fails, writes nothing and shows this. |
| `paperCornersOf(res)`, `TOO_MUCH_INK_TEXT`, `NO_SIZE_TEXT` (src/view/lift-dialog.js) | The corner handles start on the paper's corners: `res.pageCorners`, or `res.corners` for a lift without marks, else null. After a lift, Retry with corners placed by hand sends the paper size that lift found (`sheetSize: [res.sheet]`). The core's `too-much-ink` and `no-sheet-size` results show these two texts as errors, with no corner handles. |
| `openLift(ctx)`, `openLiftDialog`, `serialRenders`, `originalCache`, `keepNoteTexts`, `countsText` (src/view/lift-dialog.js) | The "Lift a photo" dialog and its controller: one lift run at a time (a stale run is skipped), one original render per (sheet, w, h), before/after overlay, toggles, strength, corner handles, per-note text with "Read handwriting", counts. Nothing is written until Apply; Apply is one undo step. Returns `{ el, close, apply, rerun, change, done, state, ready }`. |
| `faceBox(r, aspect)` (src/model/export.js), `LIFT_LAYERS`, `readLift(raw)` (src/model/ink.js), session `liftedOnBoard(sheetUid)`, `writeLift(spec)`, `pageText(pdfUid, page)` (clippings view) | Lift plumbing: the clipping face box print draws, the `plexus.lift { sheet, layer, fp }` prop on lifted items, the fingerprints of items on the board lifted from a sheet, the one-undo-step write of a lift (items, arrows, PDF ops, the record's `lifted` list and `photos` keys from `spec.photoKeys` (at most 40; the lift dialog skips a photo whose key is there while its marks stand), the kept photo), and a PDF page's text items for span-matched highlights. |

### Highlight actions (Poster P7)

| Export | Contract |
|---|---|
| `HL_ACTIONS`, `HL_ACTION_LABELS`, `HL_RULE_COLORS`, `HL_DEFAULT_RULES`, `HL_RULES_KEY`, `HL_RESULT_KEY`, `normalizeHlRules`, `readHlRules`, `withHlRules`, `hlRuleFor`, `hlResultOf`, `hlRuledRows`, `hlColorOf` (src/model/hl-rules.js) | A board's highlight rules: `plexus.hlRules`, a list of `{ color, action }`, one per Roam highlight colour (yellow, red, green, blue, purple), action `find-cited`, `skeptical` or `ask`. No key means off; `withHlRules(plexus, [])` takes the key away and keeps the other props. The suggested rules (green Find, red Skeptical, purple Ask) are offered, never on until saved. A result card or arrow carries `plexus.hlAct { uid, action }`, the highlight it answers. |
| `dropNoteRows(tree, rows)` (src/model/hl-rules.js) | The reader's highlight rows less pen notes and typed notes (highlight blocks with a `plexus-ink` or `plexus-note` child), so they start no highlight action. |
| `createFreshHighlights({ now, freshMs, cap })`, `liftedHighlightRows(ops, landed, pdfOf)` (src/model/hl-rules.js) | What counts as a new highlight. `see(key, rows)`: the first look at a PDF only notes its highlights; a uid seen later is fresh for 20 s and reported once per colour; `baseline(key, rows)` takes what is shown as seen. `liftedHighlightRows` names the highlights a photo lift's create ops landed, with their PDF and the text of a lifted note under each; pen notes are left out. |
| session `hlRules()`, `setHlRules(rules)`, `hlResultFor(hlUid, action)`, `writeHlResult({ hlUid, action, anchorUid, cards })` | Read and save the rules (one props write, one undo step); the result card a highlight already has on this board (any block whose plexus carries `hlAct.uid`), or ""; write up to three result cards with their rows and an arrow from `anchorUid` as ONE undo step. A failed write deletes what it made and returns `{ ok: false, reason: "write-failed" }`. |
| `HL_MAX_RUNS`, `PARAGRAPH_MAX`, `QUESTION_MAX`, `REF_PAGES`, `CARD_LINES_MAX`, `MY_TAKE`, `NOT_FOUND`, `AI_CARD`, `FIND_CARD`, `PDF_CARD`, `textSpans`, `pageLines`, `paragraphText`, `looksLikeReference`, `citationMarkers`, `referenceFields`, `parseReferences`, `resolveCitations`, `markerText`, `libraryScore`, `LIBRARY_MIN_SCORE`, `bestLibraryHit`, `libraryNeedles`, `doiUrl`, `searchUrl`, `findCards` (src/model/hl-actions.js, lazy piece `hlact`) | Find the cited paper, pure. Markers `[12]`, `(Smith et al. 2020)`, superscripts, or the highlight itself when it is a reference entry. The reference list is the text after the last References heading in the PDF's last 6 (then 12) pages, split into numbered or author-year entries. A marker resolves by number or by first author and year. The library match scores a DOI 10, else author 2, year 1.5 and the share of title words 4, and needs more than 3.4. Cards: the library PDF (`((uid))`) or page (`[[Title]]`), else a web card `[Title](https://doi.org/...)`, else the reference with "Not found: search the library" and a title search link. |
| `SKEPTICAL_PROMPT`, `ASK_PROMPT`, `aiRequest`, `answerRows`, `aiCard`, `createRunQueue` (src/model/hl-actions.js) | What the AI actions send: the fixed prompt, the highlight's text, its paragraph (at most 1500 characters) and the document title, with the lifted note as the question for Ask. The card: titled by its action, the answer as rows (Roam syntax kept as text), an empty "My take" block and `Source:: ((highlight))`. The queue runs three at once and refuses a key that is running or waiting; `add` returns a promise of the job's result, resolved after the key is free. |
| `createHlRunner(ctx)`, `liveAiFor(win, storage)`, `SET_UP_AI` (src/view/hl-actions.js) | The runner: rows `{ uid, color, pdfUid?, note? }` whose colour has a rule; skips a highlight with its result card, never runs one twice at once, writes through `session.writeHlResult`; a failed run leaves no card and one quiet toast. With no Ask AI model nothing is sent and the toast says "Set up Ask AI first". |
| `openHlRulesEditor({ doc, win, rules, onSave, onClose })` (src/view/hl-actions-editor.js), reader options `onNewHighlights(rows, { cardUid, blockUid })`, `hlArmed()`, reader `armHighlights()`, lift context `onLifted(rows)` | The "Highlight actions…" editor (a select per colour, Use suggested, All off, Save); keys stay in it. The reader reports highlights made in it while `hlArmed()` is true and the user pressed in the pane in the last 30 s; `armHighlights` takes what it shows as seen. The lift calls `onLifted` after Apply with the highlights it wrote. |

## Speed Wave 7 (unit z1)

| Export | Contract |
|---|---|
| `FRAME_60_MS`, `FRAME_SAMPLES`, `SLICE_MIN_MS`, `createFrameClock({win, raf, caf, idle, setTimer, clearTimer, canMeasure})` (src/frame-clock.js) | A display frame clock. `frameMs()` is 16.7 (`FRAME_60_MS`) until measured; the first call arms one measurement: at an idle moment it takes `FRAME_SAMPLES` (20) rAF intervals, keeps the median and stops (no rAF loop while idle). A median over 40 ms (a busy page) is dropped and retried after 5 s. It measures again on window resize, on the document becoming visible and on a `matchMedia` resolution change (a move to another screen). `canMeasure` (default: `win.matchMedia` exists) false keeps 16.7. `sliceMs(base)` is `base * frameMs / 16.7` clamped to [`SLICE_MIN_MS` 1.5, base]; at 59-62 Hz (frame 15.5 ms or more) it is `base` exactly. Also `{measure(), state(), setFrameMs(ms), dispose()}`. |
| `sharedFrameClock()`, `resetSharedFrameClock()`, `frameSliceMs(base)`, `displayFrameMs()` (src/frame-clock.js) | The page's one clock (on `window`, or a stub with no measuring outside a browser). `frameSliceMs(base)` is its `sliceMs(base)` when speed flag `hzBudget` is on, else `base`. `displayFrameMs()` is its `frameMs()`. |
| `createBgBudget({..., liveSlice})` (src/bg-budget.js) | `liveSlice(ms)`: maps the slice cap while a hold is on or the camera moved within `cameraQuietMs`; idle slices keep the plain cap. Default `(ms) => ms`; `sharedBgBudget()` passes `frameSliceMs`. |

## Lift (shared with roam-plexus)

`src/model/lift/` lifts handwriting from a photo of a printed sheet (spec P1, `docs/spec-plexus-poster.md`). Pure: no DOM, no Roam; images are `{ width, height, data: Uint8ClampedArray RGBA }`, planes are `Float32Array`, masks `Uint8Array`. Every file is copied byte for byte into roam-plexus (`src/vendor/lift/`) and imports only `./*.js` files, so the folder stands alone; `src/model/ink.js` and `src/model/highlight.js` re-export the shared pieces from `lift/shared.js`. Sheet units are mm; pixel (i, j) covers [i, i + 1) x [j, j + 1).

| Export | Contract |
|---|---|
| `simplifyStroke(points, tolerance)`, `decimate(points, minDist)`, `HIGHLIGHT_COLORS` (src/model/lift/shared.js) | The board-model pieces the lift needs, moved here unchanged: Ramer-Douglas-Peucker stroke simplification that keeps a pressure change over 0.15, the sample decimation it runs first, and the seven highlighter palette names. `src/model/ink.js` and `src/model/highlight.js` re-export the same objects. |
| `makeImage`, `toGray`, `resizeArea`, `shrinkPlane`, `samplePlane`, `expandPlane`, `boxBlur`, `maxFilter`, `minFilter`, `dilateMask`, `erodeMask`, `components`, `distanceSquared`, `otsu` (src/model/lift/raster.js) | Typed-array raster helpers: Rec. 601 grey, separable area resample, running-sum box blur, monotonic-deque max/min (and square mask dilate/erode), 8-connected components with areas and boxes, exact squared distance transform (Felzenszwalb), Otsu threshold. One pass per axis; no per-pixel objects. |
| `MARK_LAYOUT`, `MAX_SHEET_ID`, `markCenters(sheet)`, `codeCells(sheet)`, `markRects(sheet, pad)`, `encodeSheetCode(id)`, `decodeSheetCode(bits)`, `renderMarks(sheet)`, `orderCorners(pts)`, `binarize(gray, w, h)`, `detectMarks(img, opts)`, `readSheetCode(img, H, sheet, opts)`, `quadFit(q, sizes, oneWay)`, `QUAD_FIT_LIMIT`, `searchSheetCode(img, H, sheet, opts)`, `markZones(sheet, opts)` (src/model/lift/marks.js) | Printed sheet marks: four QR-style 7-module finders (module 1.5 mm) inset 8 mm, centres ordered TL TR BR BL; a 24-cell code between the bottom finders (20-bit id 1..`MAX_SHEET_ID`, CRC-4 x^4+x+1 xor 0b0101, so a blank strip never reads). `renderMarks` gives one `<g class="pxd-lift-marks">` in sheet units (empty string for a bad sheet). `detectMarks` runs the 1:1:3:1:1 run scan on rows then columns with a cross-check, clusters, and keeps the largest convex quad of consistent finders (60 to 300 modules apart); returns `{ corners, module, score, candidates, quads }` or null. `quads` (L4-5): the convex quads of consistent finders, at most six, best first, as `{ corners, module, fit, area }`; with `opts.sizes` (the sizes being tried) a quad whose every side, in modules over its two finders' mean module, is within `QUAD_FIT_LIMIT` (0.25) of a size's finder spacing (`quadFit`, either way round) comes first, closest fit first, so a finder-like spot off the sheet that makes a larger quad is not taken; the rest follow largest first (every quad when no size is given); `corners` is the first quad's; each quad also gives `modules`, its corners' module sizes (`quadFit` reads `module` on each corner; `oneWay` tries the size only as given). `searchSheetCode` (L4-6) reads the code when `readSheetCode` fails (a photo at about 1 MP under perspective, or a strip drifted off the finders' line, as the generated calibration photos draw it): the strip resampled through H at `opts.res` (4) per sheet unit, each cell's mean over its middle 60 %, the cell grid moved at each end by up to `opts.reachX` (2) across and `opts.reachY` (3) down in `opts.step` (0.5) steps; a placement counts when every cell is a fifth of the finders' contrast clear of the threshold and its bits pass the CRC; the id most placements read wins when at least three read it and no other id has a third as many. With `opts.knownIds` and no read, the known id nearest a clear placement of four or more black cells, at most two bits away and alone at that distance, is a guess. Returns `{ id, ok, bits, guess, votes, distance, place }`; `place` (L4-7) is where the strip was found, `{ dxL, dyL, dxR, dyR }` in sheet units (the median of the placements that read it), null with no read. `markZones` (L4-7) is the areas a lift leaves out: the four finders and the code strip padded by `opts.pad` (1.5), the strip moved by `opts.place`, and with `opts.anySide` a strip along every side (each sized for that side), as `{ x, y, w, h }` in sheet units. `markRects` stays as it was. `readSheetCode` samples the cells through H (sheet to image) against each bottom finder's own black and white; returns `{ id, ok, bits }`. |
| `homographyFrom4(src, dst)`, `invert(H)`, `apply(H, p)`, `multiply(A, B)`, `rescale(H, sIn, sOut)`, `warp(img, H, outW, outH)`, `warpPlane(src, w, h, H, outW, outH, outside)`, `pageQuadGuess(img, opts)` (src/model/lift/homography.js) | Row-major 3 x 3 homographies with H[8] = 1. `homographyFrom4` is the Hartley-normalised DLT (null for bad or degenerate input); `invert` is null when singular. `warp` samples bilinearly at pixel centres, H mapping output to input; outside reads transparent white; an optional `rowShift(y, dx, dy)` fills per-row local shifts added to each output pixel centre before H (the local field). `pageQuadGuess` finds the brightest large region on a copy shrunk to about 600 px (Otsu), takes its outer border only, fits a line per side and meets them; returns `{ corners: TL TR BR BL, score }` (region area / quad area) or null under 12 % of the frame. |
| `REGISTER_LIMIT`, `FIELD_DEFAULTS`, `EDGE_MEAN`, `SPARSE_EDGES`, `SHARP_LIMIT`, `gradientMagnitude(src, w, h)`, `scaleOriginalEdges(O)`, `matchEdgeScale(P, O)`, `edgeFraction(originalGrad)`, `refineRegistration(warped, original, w, h, opts)`, `alignmentResidual(warped, originalGrad, w, h)`, `alignmentCheck(warped, originalGrad, w, h, radius, opts)`, `localField(warped, original, w, h, opts)`, `fieldUsable(measured, gw, gh, coverage)`, `fieldAt(field, x, y)`, `fieldRow(field, y, dxRow, dyRow)`, `affineToH(A)` (src/model/lift/register.js) | Edge scales (L3-0a): `scaleOriginalEdges` scales an original's gradient image in place so its edge pixels (above the mean) average at most `EDGE_MEAN` (7, a page of text), since a sparse sheet's blank paper sets a tiny mean and its edges read 50 or more; `matchEdgeScale` scales the photo's gradient image in place so its strongest pixels, as many as the original has edge pixels, have the same median as those edges (returns the gain, clamped to 0.2..20); the median, not the mean, so ink the original lacks (pen over highlighter) among the photo's strongest pixels does not set the gain. Registration, the field and `alignmentResidual` use both, so their fixed clip and Huber limits mean the same on any sheet. `edgeFraction` is the original's share of edge pixels (about 0.15 for text; under `SPARSE_EDGES`, 0.04, is a sparse sheet). `alignmentCheck` (opts.skip, a mask of pixels to leave out; opts.cap) gives `{ residual, around, sharp }`: the residual over the median residual with the photo moved `radius` px in eight directions; lined up, `sharp` sits well under `SHARP_LIMIT` (0.6). The field leaves a patch unmeasured when the original's structure tensor over its points has an eigenvalue ratio under `aperture` (0.15): edges that run one way (a table rule) fix only one direction. | Three-level coarse-to-fine registration on mean-normalised gradient magnitude: exhaustive translation on the coarsest level (default reach 1.5 % of the long side), then Huber-weighted Gauss-Newton, translation first and a small affine (scale within 3 %, rotation and shear about 2 degrees) on the finer levels. Returns `{ A, residual, before, ok, moved }`; A takes original raster to warped raster; residual is mean absolute gradient difference over mean original gradient at edge pixels; `ok` is residual at most `REGISTER_LIMIT` (0.45); a result no better than identity returns identity. `alignmentResidual` is that residual for a plane with no further motion. `localField` is the local correction after it (Nakai 2008, 3.3): square patches (long side / 14), each patch's shift by an exhaustive integer search (+- patch / 24, at least 4 px) of clipped absolute gradient differences at the original's edge pixels only, then Huber-weighted Lucas-Kanade steps for the sub-pixel part; a patch with under 40 edge points, or whose best shift sits on the search border, is unmeasured and filled from its neighbours; a patch more than 1.5 px from its measured neighbours' median is an outlier and takes the median of good neighbours; a light 3 x 3 smoothing. Returns `{ gw, gh, patch, w, h, dx, dy, measured, outliers, share, ok, usable, measuredCount, spread, resid }`: original pixel (x, y) matches warped (x + dx, y + dy) at patch centres; `usable` (L4-1, `fieldUsable`) is false when under `coverage` (0.15, and 4) of the grid's patches were measured or they all sit in one row or one column, so the shifts are not pinned both ways; `ok` is false when the field is usable and over `disagree` (0.34) of measured patches are outliers. `fieldAt` reads the field bilinearly between patch centres (clamped at the border); `fieldRow` fills one pixel row for `warp`'s `rowShift`. |
| `HIGHLIGHT_INK`, `SEPARATE_DEFAULTS`, `flattenLighting(img, opts)`, `snapHighlightColor(rgb)`, `matchOriginal(photoGray, origGray, w, h, opts)`, `windowedMin(plane, w, h, win)`, `windowRadii(field, opts)`, `inkMask(photoFlat, original, opts)`, `otherRegions(mask, w, h, opts)` (src/model/lift/separate.js) | `windowedMin` is the subtraction's windowed minimum difference on grey values (Nakai 2008, 3.4): for a pixel darker than every original pixel in its window that difference is the window's minimum minus the pixel, so it is the running minimum with one radius per patch (`win = { gw, gh, r }`). `windowRadii` sizes those radii from a `localField` result: `min + k * resid` clamped to [min, max] (defaults 1, 2, k 4), unmeasured and outlier patches take max. `inkMask` takes `opts.window` in place of the fixed `dilate` radius. Before the ink layer `inkMask` restores pen ink the subtraction removed (Nakai 2008, step 6): pixels dark in the photo with print in their window come back when they lie in the pen mask's closing (radius `restoreMm`, 0.5 sheet units) or touch the pen (a coloured pen's touching pixels must share its hue), taking the label of the pen they join; `opts.restore` false turns it off. Pen over highlighter is split by hue (Mazzei 2010, Fig. 4d; `opts.penOverHighlight` false turns it off): dark plain-paper pixels with highlighter on both sides within 1.5 sheet units join the marker's patch, whose colour still comes from marker pixels only; a highlighter pixel next to pen and more than `fringeHue` (70) degrees from its patch's hue becomes pen; pen wins every overlap pixel in the ink layer, while pen pixels inside a band, or with highlighter on both sides within `penMaxMm`, count for the highlight mask, so a stroke across a band neither recolours nor cuts it. It returns `restored` (the mask of restored pixels, or null), `fringe` (pen fringe taken from the marker, or null) and `marker` (every pixel that reads as highlighter over plain paper, before the opening) beside the others. `matchOriginal` matches the original to the photo before subtracting (Nakai 2008, 3.1 and 3.2): the blur is picked from a ladder (none, a light 3 x 3 mix, 3 x 3, twice 3 x 3, 5 x 5, twice 5 x 5) by the smallest tone-mapped difference at the original's edges; the tone map is, per 32-bin original grey level, the median photo grey over pairs closer than `pairMax` (120), empty bins filled, non-decreasing. Returns `{ plane, blur, map }`. `inkMask` takes `opts.matched` (that plane) as the expected print. `flattenLighting` divides by a background from the brightest channel (block max, wide max filter, blur) and by the paper tint, so paper reads about 255 and highlighter ink survives. `snapHighlightColor` picks the `HIGHLIGHT_COLORS` name nearest in hue (a photo washes saturation out, not hue). `inkMask` compares the flattened photo with the original: highlighter is light and saturated where the original is plain paper (opened, patches of at least 6 mm², closed over the print); ink is darker than the print's 2-px grey dilation (or than the highlighter patch) by a margin, at least half its local peak, holding a strong pixel; pen up to 3 mm thick, thicker is other. `opts.scale` (px per sheet unit), `opts.ignore` (px rectangles), a 1.5 mm sheet border is ignored (`opts.border`: pixels, one number or `{ top, right, bottom, left }`, L5-1). Returns `{ penMask, otherMask, highlights: [{ color, mask, area }], inkLayer, darker }`; `inkLayer` is RGBA with transparent paper (pen in its core colour with coverage alpha, highlighter in its palette ink at alpha 96, other as photographed). `otherRegions` (L4-3) gives one entry per 8-connected component of `otherMask`, top then left: `{ box: { x, y, w, h } sheet fractions, color ("#rrggbb", the mean of `opts.colors`, the ink layer), area (sheet units squared) }`; `opts.sx`, `opts.sy` are px per sheet unit; components under `opts.minAreaMm` (4) are dropped. |
| `thin(mask, w, h)`, `vectorizePen(mask, w, h, opts)`, `joinStrokes(strokes, opts)`, `textLines(gray, w, h, opts)`, `highlightRects(highlights, w, h, opts)`, `FOLD_MAX`, `FOLD_SPAN`, `PAIR_ENDS` (src/model/lift/vectorize.js) | `thin` is Zhang-Suen plus a staircase-corner pass (one pixel per diagonal step). L6-3 bounds the junction step on noise: a crossing folds at most `FOLD_MAX` (24) junction clusters whose folded bridges span at most `FOLD_SPAN` (8) bridge lengths (a bridge over a limit stays a path), the union-find compresses paths, and at most `PAIR_ENDS` (16) ends, those nearest the crossing's middle, are paired at one crossing (real ink in the bench and calib sets reaches 15, 5.4 and 10); `joinStrokes` finds candidate end pairs on a grid of `gapMm` cells and tests a speck only against strokes whose box, grown by half their width, holds it, with the same output and order as testing every pair. `vectorizePen` traces the skeleton between ends and junctions, prunes spurs shorter than the stroke is wide, folds a thick crossing's bridge into one junction and joins the straightest continuations (L5-3: at a four-end junction left with no straight pair, or one, the ends left pair where no pair leaves side by side, least turning first: two waves touching at their troughs; where two strokes run together for up to 2.5 mm, a bridge thicker by a quarter than every stroke coming in between two three-way junctions, the stroke running through keeps the bridge and the other stroke's two ends join across it), then gives `{ points: [{ x, y, p }], width, color }` in sheet units (ink.js stroke shape, simplified with `simplifyStroke`): width is twice the median distance-transform radius, p maps each point's radius the way ink.js draws it, colour from `opts.colors` (the ink layer); then (L5-3) `joinStrokes` with `opts.join` (false skips it). `joinStrokes(strokes, opts)` joins pieces of one pen line so a re-lift gives the same strokes: two piece ends within `gapMm` (1.5) whose outward directions over the last `reachMm` (1) are within `angleDeg` (35) of opposite and, past `unit` (sheet units per raster pixel, 0.1), each within `angleDeg` of the gap; near colour only (RGB distance under 90); the cheapest first (gap / gapMm + 1 + dot), each end once, no ring closed; chains keep the order of their head pieces, width length-weighted, colour of the longest piece. A crossing's, a T's or a corner's pieces stay apart. Then a speck no longer than it is wide (or `unit`) whose points all lie within half a longer stroke's width of it is dropped. `textLines` is the rows of print as `[{ y0, y1 }]`. `highlightRects` cuts each highlighter patch at the midlines between text lines, merges same-colour pieces on one line closer than `opts.maxGap`, or further apart when `opts.gray` (the original) and `opts.marker` (inkMask's `marker`) show the gap is print and marker only (at least half its paper pixels read as marker: a band across a ruled table row), and gives `{ color, x, y, w, h }` in sheet fractions (rows and columns at least half as full as the fullest). |
| `MARK_KINDS`, `CLASSIFY_DEFAULTS`, `clusterStrokes(strokes, opts)`, `textLineBoxes(gray, w, h, opts)`, `classifyMarks(result, opts)`, `penWidth(strokes, ids)`, `noteRows(strokes, ids, opts)`, `spendWork(work, n)` (src/model/lift/classify.js) | Marks as structure (spec P6). L6-3: `clusterStrokes` labels a point when it is queued, so each point is queued once (labelling on dequeue queued it once per core neighbour: 10 M entries on a 600 x 450 noise photo, out of memory at 1200 x 900); same clusters. `classifyMarks` `opts.work` (`{ used, max }`, or none for no limit) is a work budget: its merge loops (line joins, straight bits on one line, heads, loop pieces) add their pair tests and points to `used` through `spendWork`, which throws an error with `code` "too-much-ink" once `used` passes `max`; those loops restart after each merge and ran for minutes on thousands of noise specks. Real markup: up to 23 M (calib 02-b, 665 strokes). `clusterStrokes` is DBSCAN over the strokes' points resampled every `step` (0.5 mm) with an ellipsoid neighbourhood (`eps` 1.8 mm in space, `epsColor` 90 in RGB), `minPts` 3; a stroke takes the cluster most of its points fall in, and a stroke that is all noise but at least `noiseMm` long is its own (Mazzei 2010): returns one cluster index per stroke, -1 for a speck. `textLineBoxes` gives the original's printed lines as `[{ x, y, w, h }]` in sheet fractions: the row bands of `textLines` (or `opts.bands`), each split where blank paper runs wider than `segmentGapMm` (6 mm; `opts.pxPerMm`). `classifyMarks` takes `{ strokes, highlights, sheet }` (a liftPhoto result) and `opts.lines` (text line boxes) or `opts.originalGray` (a grey plane at `result.size`, or `{ width, height, data }`), and `opts.sheet`. Clusters are refined: a long straight stroke (or a short very straight one) is split from the writing it touches, line pieces facing each other across a gap (`bridgeMm` 4, or `bridgeOverPrintMm` 16 over print) join, three or more straight bits on one line join, and a small straight piece at a line's end, on its axis or just past it is its head. Then (L5-2) the pieces of one pen loop join: two or more groups of near colour within `ringGapMm` (4 mm) of each other, or that group less one of its groups or less its straight line groups, that together go round a centre (their points in a band round the ellipse of their box, normalised radius 0.45 to 1.15 for at least 85 % and under 0.35 for at most 5 %; at least 18 of 24 sectors, no empty run over 60 degrees; at least half the circumference drawn; the box at least `ringMinWidthMm` 4 by `ringMinHeightMm` 3) and hold printed text are one loop (two wavy lines one above the other hold none), which then takes in the near-colour groups inside its box grown by `ringGapMm` while the whole still tests as a loop: print cuts a loop drawn round printed words into pieces, and a loop may be traced twice. A loop is a drawing that keeps the lines it holds (segments whose middle lies in its box, clipped to it), never an underline or a sidebar, and is never taken in as an arrow's head. Each cluster is classed by rule: an arrow (a straight or gently curved shaft, in pieces if print crossed it, with off-axis ink at one end: the head; a headless line from paper to print also points at the print, and a straight line leaving a note leads from it), a ring (closed, about one turn, holding print: a drawing that keeps the lines it holds), an underline (thin, within 15 degrees of level, under at least half a line segment and not running more than 4 mm past it), a sidebar (thin, near vertical, at least 6 mm, beside two or more lines without crossing one), a note (handwriting: turning often or dense, letter-sized rows; notes within `noteJoinMm` join) or a drawing. Short pieces straight on past an arrow's head join the arrow. Each highlight rectangle is a highlight mark, consecutive lines of one colour that wrap joined. Arrow ends join the nearest non-arrow mark within `linkMm` (3 mm) of the end, of its ink or of the text it marks, or up to 9 mm straight on along the arrow (its own ink only past 3 mm); an arrow whose head lands inside a note and whose tail meets a marked passage is turned round. A note anchors to the highlight, underline or sidebar an arrow ties it to, or else the nearest beside it (`anchorYMm` 6 above or below, `anchorXMm` 70 across). Returns the marks (see `liftPhoto`) in reading order, ids `m1`, `m2`, ...; text lines are found once. `penWidth` (L4-2) is the length-weighted median, over the given strokes' points, of the width each point draws at (stroke width x (0.4 + 1.2 p), as ink.js draws pressure), in sheet units to 0.01, or null. `noteRows` (L4-2) splits a note's strokes into handwriting lines: the ink's vertical profile (0.2-unit bins, lightly smoothed) cut at runs under a fifth of its peak, each stroke joining the run holding its length-weighted median height, runs with under `rowMinShare` (0.15) of the largest run's ink given to the nearest, boxes overlapping by half the smaller one's height merged; returns `[{ x0, y0, x1, y1 }]` in sheet units, top to bottom. |
| `LIFT_WORK_SIZE`, `PAPER_SIZES`, `liftPhoto(photo, opts)`, `probeMarks(image, opts)`, `findSheet(work, gray, sizes, opts)`, `printInkShare(penMask, origGray, w, h, scale, opts)`, `SUSPECT_SHARE`, `paperBorder(at, Hm, sheet, W, Hh, scale, opts)`, `borderInk(strokes, sheet, opts)`, `MAX_INK_SHARE`, `MAX_STROKES`, `MAX_CLASSIFY_WORK` (src/model/lift/index.js) | L6-3, the work budget: once the ink is separated, pen and other ink over `opts.maxInkShare` (`MAX_INK_SHARE`, 0.35) of the sheet, more than `opts.maxStrokes` (`MAX_STROKES`, 3000) vectorised pen strokes, or classify work past `opts.maxClassifyWork` (`MAX_CLASSIFY_WORK`, 150 M, see `spendWork`) returns `{ ok: false, reason: "too-much-ink", inkShare, strokeCount (null when stopped on the share), marked, sheetId, codeOk, sheet, corners, pageCorners, timings }`: a textured photo or one that is not of the sheet; a 1200 x 900 random-texture photo now stops in about 1.3 s instead of running out of memory. An ok result carries `inkShare` (to 0.001) and `classifyWork`. `paperBorder` (L5-1) gives `inkMask` its per-side border bands in raster pixels for a raster warped by `at` (raster px to work px) from a photo whose sheet maps through `Hm`: 1.5 mm, plus how far the paper's edge (the sheet outline through `Hm` and back through `at`) lies inside the raster on that side, up to `opts.maxMm` (15); returns `{ top, right, bottom, left }`. The registration moves the content and the raster with it, so a side it moved the edge into read the table past the paper as a long pen stroke (the Roam Plexus live case: 2.3 mm moved, a 276 mm stroke at y 214.2). `borderInk` (L5-1) drops strokes (sheet units) that lie within `opts.nearMm` (4) of the sides all along (walked in 1 mm steps; the edge read round a corner counts) and whose run along one side spans at least `opts.span` (0.5) of its length: the paper edge or its shadow; returns `{ strokes, dropped }`. liftPhoto runs both: the bands always, `borderInk` on the vectorised pen (`opts.borderInk` passes its options), clearing a dropped stroke's pixels from `penMask`. `printInkShare` (L4-8) is the largest share of the original's dark pixels (grey under 160) that pen lies on once the print is moved by up to `opts.reachMm` (15) each way, counted on 1 mm cells then on 0.5 mm cells near the best move, over at most `opts.maxPts` (3000) print cells: print lifted because the photo is not lined up comes back as a moved copy of the print, real ink does not; returns `{ share, dx, dy }` (the move in sheet units); about 20 ms at 2400 px. `findSheet` is the marks step of both (L4-5; it also returns `place` from the search, L4-7): `detectMarks` with the sizes, then each quad best first, each size and each turn until the code reads; then (L4-6) `searchSheetCode` on the first two quads at each size and turn they fit (`quadFit` one way under `QUAD_FIT_LIMIT`), passing `opts.knownIds`; a read wins, else the first guess (`codeOk` false, `codeGuess` true, corners in sheet order); else the first quad and the first size; `opts.found` takes a `detectMarks` result; returns `{ markScore, corners, sheet, H (sheet units to image px), sheetId, codeOk, codeGuess }` or null. `opts.knownIds` (L4-6, liftPhoto and probeMarks): the hosts' record ids, for a guess when the code's check fails; `codeGuess` is returned beside `codeOk` (probeMarks and liftPhoto), and the renderer's info carries `codeGuess` and the guessed `sheetId`. `probeMarks` (L4-4) is the quick look a host takes on drop ("Lift onto board?"): on an image the caller already shrank to about 1000 px, it finds the marks and reads the code the way `liftPhoto` does (each size in `opts.sheetSize`, each turn), with no registration and no original, in about 20 ms at 1000 x 750; returns `{ marked, sheetId (null unless the code read or was guessed), codeOk, codeGuess, sheet, corners (finder centres in image px, TL TR BR BL), markScore }`. L6-4: when `opts.sheetSize` is a list with no entry whose w and h are over 0 (`[]` included), `liftPhoto` returns `{ ok: false, reason: "no-sheet-size" }` before rendering anything, `probeMarks` returns `marked` false with `reason` "no-sheet-size", and `findSheet` with no sizes returns null. `liftPhoto`: Async. Shrinks the photo to `workSize` (2400) on the long side, finds the marks (trying each size in `opts.sheetSize`, default the `PAPER_SIZES` both ways round, and each of four turns until the code reads) or else `opts.corners` or `pageQuadGuess`, warps to a sheet raster at the photo's own resolution, awaits `opts.renderOriginal(w, h, { sheetId, codeOk, corners, marked })` (the sheet without marks; `sheetId` is null when no code read, `corners` are the page corners in photo px TL TR BR BL; it may return a promise), flattens, registers (re-warps when it moved over 0.15 px), then measures the local shift field (`localField`, two passes, the second on the re-warped photo; `opts.field` false turns it off, `opts.fieldPasses` sets the passes) and re-warps through it when it moves over 0.2 px, matches the original to the photo (`matchOriginal`; `opts.match` false turns it off), subtracts with a window per patch from the field's residual (`windowRadii`, `opts.windowOpts`; the fixed 2 px window when the field is off), separates and vectorises (L4-7: once marks were found, the finders and the code strip are never ink, read or not: `markZones`, every side's strip when no code read or was guessed, the strip where a search found it, each zone placed through the marks' own homography as well as the sheet's so registration moving the content does not move them off the marks; L6-1: with `opts.corners` no marks are looked for, yet the zones are still ignored, placed through the corners' homography: only the bottom strip when the code reads through it (`readSheetCode`, used for the zones only: `marked`, `sheetId` and `codeOk` stay as for an unmarked lift), every side's strip when it does not). L4-8: a sparse sheet that is not lined up is registered once more from the marks' warp with a translation search reaching 5 % of the long side (`opts.wideShift`; `opts.wide` false turns it off), kept only when it lines up and is not suspect (`wide` true in the result); then, on every sheet, when `printInkShare` is over `opts.suspectShare` (`SUSPECT_SHARE`, 0.25) the ink is kept but `suspect` is true and `reason` is "not-lined-up"; `printShare` is returned. Patches that disagree give `{ ok: false, reason: "could-not-line-up" }`; a field that is not `usable` (too few patches measured, or one row or column of them) is dropped: `field` is null, no local correction and no reject; `residual` is measured after the field. A sparse sheet (`edgeFraction` under `SPARSE_EDGES`) skips the field and is judged by `alignmentCheck` over print edges more than a millimetre from the lifted ink, moved 1.5 mm: it warns only when the residual is over `REGISTER_LIMIT` and `sharp` over `SHARP_LIMIT`, and `residual` is that check's. Then classes the ink into marks (`classifyMarks` against `textLineBoxes` of the original). Returns `{ ok, reason ("" , "not-lined-up", "could-not-line-up", "no-page", "no-geometry", "too-much-ink", "no-sheet-size"), sparse, wide, suspect, printShare, alignment ({ residual, around, sharp } or null), marked, markScore, sheetId, codeOk, codeGuess, sheet, corners (photo px: the finder centres when marks were found, else the paper corners used), pageCorners (L6-2: the paper corners in photo px, TL TR BR BL, with the same meaning as `opts.corners`: fed back as `opts.corners` with `sheetSize` the result's `sheet` they give the same lift; also on "could-not-line-up"), H and Hinv (sheet units to photo px), residual, registration, field, matched ({ blur, map } or null), scale, size, strokes, highlights, marks, textLines, inkLayer, penMask, otherMask, other, timings }`. `marks` (empty when nothing was lifted) is `[{ id, kind (one of MARK_KINDS: highlight, underline, sidebar, note, arrow, drawing), color (a HIGHLIGHT_COLORS name for a highlight, "#rrggbb" for pen), box ({ x, y, w, h } sheet fractions), strokes (indices into strokes; [] for a highlight), highlights (indices into highlights; [] for pen), lines ([{ x, y, w, h }] printed lines it covers or marks: highlight, underline, sidebar, and a ring's held words; [] otherwise), tail and head ({ x, y } sheet fractions, arrows only, else null), from and to (mark ids or null, arrows only, else null), anchor (notes only: a highlight, underline or sidebar id, or null), score (0..1), width (L4-2: pen marks, `penWidth` of its strokes in sheet mm; null for a highlight), rows (L4-2: notes only, one `{ x, y, w, h }` sheet-fraction box per handwriting line from `noteRows`; [] otherwise), closed (L5-2: true for a drawing that is a loop round print, from the pieces' loop test or a closed shape turning about once; false otherwise) }]`; `textLines` are the original's line segments (sheet fractions); `other` (L4-3) is `otherRegions` of the separation's `otherMask` (dark ink thicker than `penMaxMm`: filled shapes, heavy marker, stamps; not in `marks`), and `otherMask` sits beside `penMask` on the same raster; `timings.classify` is the marks step. Writes nothing. |
| `trim(s)`, `trimStart(s)`, `trimEnd(s)` (src/text-fast.js: whitespace cut by loops, not the page's `String.prototype`) | `setParseMemo(on)`, `parseMemoOn()`, `clearParseMemos()`, `memoOf(fn)`, `memoStats` (src/model/parse-memo.js: bounded per-string memo for pure classifiers; speed flag `parseMemo`) |

## 3.68.0 additions: speed report v2 (R1)

| Export | Contract |
|---|---|
| `createSlowLog({ names, ledger, builtins, gestureMs })` (src/slow-log.js) | Adds repeating records (three or more moments of one cause at a steady interval take one ring slot; `repeating()`), a 50 ms floor while a ledger gesture is live (`gestureFrames()`, top 20), `reportFull(opts)` (names resolved, built-ins checked once) and the v2 layout. `report()` stays synchronous. |
| `blobKeyOf(url)`, `howStarted(invoker, invokerType)`, `GESTURE_MS`, `REPEAT_MIN`, `REPEAT_GAP_TOL`, `REPEAT_MS_TOL` (src/slow-log.js) | The blob key without query, a fixed-vocabulary word for how a script started, and the folding limits. |
| `createExtNames`, `cleanExtName`, `nameFromTabTitle`, `nameFromBanner`, `nameFromText`, `NAME_HEAD_BYTES`, `NAME_MAX_BYTES` (src/ext-names.js) | A display name for another extension's blob, read once at idle (flag `slowNames`); only the name and size in kB are kept. |
| `createSpeedLedger`, `FRAME_BUCKETS`, `KINDS`, `HITCH_FRAMES`, `GESTURE_FRAME_MS` (src/speed-ledger.js) | Gesture ledger: `begin(kind)`, `frame(ts)`, `end()`, `discrete(kind, ms)`, `attribute(kind, owner, ms)`, `attach()`, `detach()`, `measure()`, `snapshot()`. Fixed histograms; no per-event objects. |
| `checkBuiltins({ g, now, findSource })`, `CHECK_CALLS` (src/builtin-check.js) | Read-only: which of nine built-ins another extension replaced, 20,000 timed calls against a plain loop, and the extension when its source is found. |
| `bindPieceSheets(fn)`, `piecePreloadCss(schedule)` (src/piece-loader.js) | Flag `pieceSheets`: a lazy piece's CSS goes in a constructable stylesheet on `document.adoptedStyleSheets` (fallback `<style>`); `piecePreloadCss` adds every piece's CSS at idle. `removePieceStyles` removes only the sheets it added. |
| `__plexusDiagram.speedReportFull()`, `.speedLedger()`, `.slowRepeating()` | The full report, the ledger rows and the repeating records. |
| `createCardNoter({ cache, pageUid })` (src/model/card-cache.js) | W1-2 (speed flag `patchListeners`): `note(board, title, { patch })` hands a built board's cards to the card cache; an item that is the same object with the same string as at the last note is passed over, the rest go through `cache.patchBoard(boardUid, title, upserts, removed)` (false, and a full `setBoard`, when a changed card shares a target with another card on that board or the cache was written by someone else since: `cache.revOf(boardUid)`). `resolved()` and `cache.entriesWritten()` count the work. |
| `caretReadScheduler(read, { frame, later, afterPaint })` (src/view/cards.js) | W1-5 (speed flag `caretFrameRead`): the card editor's caret keeper schedules its layout read with it. With `afterPaint()` true the read runs in a task after the next frame (clean layout, no forced layout inside the frame); otherwise inside the frame, as before. The caller keeps one read per frame. |
| `editorMenuWalks()` (src/view/editor-menus.js) | W1-5 (speed flag `menuWatch`): how many times the menu lists were walked. While an edit loop runs, a body MutationObserver marks a walk due only when an added node is or holds a menu; with no menu open and nothing added, a frame walks nothing. |
| `sidebarPdfScans()` (src/view/sidebar-pdf.js) | W1-5: how many times the right sidebar list was looked up. With no PDF shown and no sidebar found at the last look, `sidebarPdfDirty` checks only the added nodes for a sidebar. |
