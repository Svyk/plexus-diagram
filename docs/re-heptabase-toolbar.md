# Heptabase 1.119.1 left toolbar study for Plexus Diagram (T0)

Clean-room static study of the whiteboard left toolbar in **Heptabase 1.119.1** (`~/wo/pxd-hepta/target/Heptabase-1.119.1.app`, unpacked bundle at `~/wo/pxd-hepta/target/1.119.1/extracted/build/assets/`). No runtime inspection and no signed-in Heptabase account was touched. Corroborated visually against Svy's recordings (`~/wo/pxd-hepta/r5/frames/heptabase-left-toolbar.png`, `heptabase-board-cards.jpg`, `heptabase-crumbs.jpg`).

**Chunk legend**
- `M` — `main-CgpHTxGL.js` (8.5 MB)
- `U` — `updateObjectIdToFilenameMap-CXYDYqHQ.js` (1.8 MB)
- `CSS` — `main-CnGxOX2x.css`

---

## 1. Layout and geometry

On desktop whiteboards, the creation toolbar (`TTi`, memoized as `ETi`) is a slim, vertically centred floating pill pinned to the **left edge of the whiteboard pane** (`absolute top-1/2 -translate-y-1/2`, `left: 6px`), never inside the global app sidebar.

- Container: vertical flexbox (`flex-col gap-y-2`, `8 px` vertical gap), `3.5 px` inner padding (`p-[3.5px]`), `10 px` corner radius (`rounded-[10px]`), `0.5 px` hairline border (`border-light-grey`), `bg-background-primary`, and `shadow-float`.
- Buttons (`G4`): `32 px` wide × `28 px` tall (`w-8 h-7`), `rounded-md`, hosting `18 px` (`size-4.5`) icons.
- With all 9 desktop slots enabled, the bar measures roughly `40 px` wide × `324 px` tall.
- View controls (navigation mode, zoom to fit, zoom controls, minimap toggle, help) are **not** in the left bar; they live in a separate horizontal cluster (`GRi`) at the **bottom-right** corner (`absolute bottom-1`, offset by any open right sidebar), with the minimap popping up directly above them.

---

## 2. Tools, order, and keyboard shortcuts

Default enabled tools (`Lxe` / `ql`) on an editable whiteboard render in this fixed top-to-bottom order:

| # | Tool | Internal ID | Shortcut | Behaviour |
|---|---|---|---|---|
| 1 | Select | `select` | `V` | Clicking or pressing `V` toggles between `select` and `grab` (hand pan). Holding Space temporarily switches to `grab` while remembering `toolBeforeTemporarilyUseGrabTool`. |
| 2 | Note card | `createCard` | `N` | Click or drag on canvas to create a note card (shows ghost preview while cursor moves). |
| 3 | Upload files | `uploadFile` | `Mod+U` | Triggers a hidden `<input type="file">` accepting PDF, image, video, audio. Action button only — does not enter a persistent tool mode. |
| 4 | Connect | `connect` | `C` | Draws connections between whiteboard objects. |
| 5 | Create text | `createText` | `T` | Click on canvas to place a text element (text cursor). |
| 6 | Shape | `createShape` | *(none)* | Opens the Shape picker flyout; picking a shape activates `createShape` with `shapeKindToCreate` (default `roundedRectangle`). |
| 7 | Section | `createSection` | `G` | Drag on canvas to draw a section (crosshair cursor). |
| 8 | Search this whiteboard | `search` | `Mod+P` | Resets active tool to `select` and opens the in-whiteboard search dialog. |
| 9 | More (`...`) | *(menu)* | *(none)* | Opens a secondary tool popover containing: **Journal** (`createJournal`), **Calendar** (`createCalendar`), **Mindmap** (`createMindmap`, `M`), **Sub-whiteboard** (`createSubWhiteboard`, `W`), and **Whiteboard shortcut** (`createWhiteboardShortcut`). |

Read-only whiteboards filter `enabledTools` down to `['select', 'search']`.

---

## 3. Sub-menus and where they open

Only **two** items on the desktop left bar open sub-menus; **Upload files** opens the OS file picker directly rather than an in-app menu:

1. **Shape (`createShape`)**: opens a `160 px` wide popover directly to the **right** of the Shape button at `{ x: rect.right + 8, y: rect.top }`, animated with `popupTopLeft` (`150 ms ease-out-back` opacity + `0.94 -> 1` scale from `origin-top-left`). Inside is a scrollable (`max-h-[calc(100dvh-32px)]`) 5-column grid (`GX`) showing the first 15 shapes plus a full-width "Show more" chevron button that expands all 35 flowchart/diagram shapes.
2. **More (`...`)**: opens a `200 px` wide vertical menu directly to the **right** of the More button at `{ x: rect.right + 8, y: rect.top }` with the same `popupTopLeft` transition. Items show icon, title, and right-aligned shortcut hint (`M`, `W`).
   - **Active-overflow substitution**: when any tool from the `More` menu is active (e.g., pressing `W` for Sub-whiteboard or picking Mindmap), the `...` button swaps its icon and tooltip to that active tool in the active accent colour. Clicking the substituted button returns immediately to `select` instead of reopening the `More` menu.

---

## 4. Active, hover, and locked states

- **Active state**: indicated solely by changing the icon's fill/stroke from `var(--middle-hard-grey)` to `var(--active-item)` (blue accent). No filled pill background is applied to the active button. While temporarily holding Space to pan (`toolBeforeTemporarilyUseGrabTool`), the previously chosen tool keeps its active colour so the bar does not flicker.
- **Hover state**: `G4` applies `hover:bg-light-grey` on the `rounded-md` button box. Tooltips open to the **right** (`placement: 'right'`) showing the tool name and shortcut keycap (`p8`).
- **Locked state**: **None.** Heptabase has no double-click tool lock in `useWhiteboardToolStore` or `TTi`. Creating a card, text, shape, section, journal, or sub-whiteboard automatically resets the tool back to `select` (`shouldSwitchToDefaultTool = true` in `$gn` and `setWhiteboardTool(gE())` on drag completion). Only `connect` stays active after drawing an edge (`shouldSwitchToDefaultTool: false`) and resets when clicking empty canvas or switching tools.

---

## 5. Short boards and overflow behaviour

- On desktop (`placement="left"`), Heptabase **does not handle vertical overflow on short boards**. `<ETi />` is mounted with default `isCompact = false` and vertically centred with `top-1/2 -translate-y-1/2`. If the whiteboard pane is shorter than ~`335 px`, the top and bottom buttons are clipped by the pane's `[clip-path:inset(0px)]`.
- The only compact mode (`isCompact = true` when container width `< 720 px` or on touch devices via `GH()`) is wired exclusively to the alternate top-placement toolbar (`DTi`, used in MCP/embedded views), where all creation tools collapse into a single "Add objects" button.

---

## 6. Visibility while typing, targeting, or drawing

- **While typing (Editor Focus Mode)**: Yes — the bar fades out cleanly. `UZi` sets `isInEditorFocusMode = true` on any non-modifier `keydown` inside `[data-main-pane="true"]` and clears it once the pointer moves more than `5 px` (`HZi = 5`). The toolbar wrapper applies `transition-opacity duration-700` and `pointer-events-none opacity-0` while focus mode is active.
- **During targeting mode**: Yes — `FH.invisible` sets `visibility: hidden !important` whenever a parent container is in targeting state.
- **During onboarding steps 1–2**: Hidden (`left` placement returns `null`).
- **While dragging a marquee selection box on desktop**: No — the desktop left bar stays visible (`ETi` does not read `isDrawingSelectionBox`; only the `DTi` top bar hides while marquee-selecting on non-touch devices).

---

## 7. Where tool options appear

- The left toolbar carries **no** colour, border, fill, or arrow-style controls.
- Pre-creation options exist only for **Shape** (the 5-column shape grid flyout to the right of the Shape button).
- All styling options (card/section/text/shape colour, border thickness/style, text alignment, arrow head/line style) appear **after selection** in a floating contextual formatting bar positioned above the selected object(s) (`IRi` for multi-select at `y - 52 px`, or per-object inline bars like `mYi` for text/shape elements), with sub-popovers anchored below each formatting button.

---

## 8. Design implications for Plexus Diagram (T1)

Where Plexus can improve on Heptabase rather than copying its limits:
1. **Real vertical overflow on short boards**: Roam inline boards are frequently short (`360–480 px` tall). Unlike Heptabase's unguarded left pill that clips on short panes, Plexus should measure available height and dynamically fold excess tools into a `More` button (with active-tool badge/substitution when an overflowed tool is active) so nothing is ever clipped.
2. **Keep Plexus's tool lock and make it legible**: Heptabase lacks tool lock altogether. Plexus already supports double-click tool lock; on the left bar we should make the locked state unmistakably distinct from single-use active (active tint + crisp pin/lock badge and tooltip note) while keeping the quiet Roam aesthetic.
3. **Pre-creation options flyout to the right**: Plexus already lets users choose colour, look, arrow style, and shape before drawing. Moving `.pxd-dock__options` into a clean floating flyout anchored to the right of the active tool button preserves that faster workflow without adding vertical bulk to the bar or cluttering the bottom edge.
4. **Clearer active-state contrast**: Adding a subtle tinted surface fill behind the active tool button (in addition to the accent icon colour) makes the active tool easier to read at a glance in both light and dark Roam themes than Heptabase's icon-color-only indicator.
5. **Keep `.pxd-rail` in the bottom-right**: Heptabase's own separation (creation tools on the left, zoom/fit/minimap cluster `GRi` in the bottom-right) confirms that keeping Plexus's zoom/fit/minimap/outline/edit rail at the bottom-right avoids overloading the left bar and keeps the minimap anchored next to its toggle.

---

## 9. Evidence table

| Claim | Chunk, offset | Excerpt | Mark |
|---|---|---|---|
| Tool store state (`tool`, `shapeKindToCreate`, `toolBeforeTemporarilyUseGrabTool`, `toggleWhiteboardSelectTool`) | `M@5699960` | ``tool:e().tool,shapeKindToCreate:`roundedRectangle`,toolBeforeTemporarilyUseGrabTool:void 0``; ``i(e===`select`?`grab`:`select`)`` | Seen |
| Default enabled tool list (`Lxe` / `ql`) | `U@854580` | ``Lxe=Object.freeze([`connect`,`select`,`search`,`createCard`,`createText`,`createShape`,`createMindmap`,`createJournal`,`createCalendar`,`createSection`,`createSubWhiteboard`,`createWhiteboardShortcut`,`uploadFile`])`` | Seen |
| Tool shortcut map (`qX`) and `More` menu items (`STi`) | `M@7375860` | ``qX={select:`V`,connect:`C`,createCard:`N`,createText:`T`,createShape:``,createMindmap:`M`,createSection:`G`,createSubWhiteboard:`W`,…uploadFile:`${Eu}+U`}`` | Seen |
| Single-key shortcut handler (`V/C/N/T/M/G/W`) | `M@7754210` | ``case`KeyV`:i.toggleWhiteboardSelectTool()…case`KeyC`:…`connect`…case`KeyN`:…`createCard`…case`KeyT`:…`createText`…case`KeyM`:…`createMindmap`…case`KeyG`:…`createSection`…case`KeyW`:…`createSubWhiteboard` `` | Seen |
| Left bar container geometry (`top-1/2`, `left: 6`, `gap-y-2`, `p-[3.5px]`, `rounded-[10px]`) | `M@7379120` | ``e===`left`?`absolute top-1/2 flex -translate-y-1/2 flex-col gap-y-2 rounded-[10px] bg-background-primary p-[3.5px] shadow-float border-[0.5px] border-solid border-light-grey`…style:e===`left`?{left:6}:void 0`` | Seen |
| Button size & hover (`h-7 w-8`, `hover:bg-light-grey`) | `M@1261520` | ``e.push(`hover:bg-light-grey`)…e.push(`h-7 w-8`)`` | Seen |
| Active colour logic (persists through temp Space-grab) | `M@7377420` | ``re=e=>ee===e||L===e?`var(--active-item)`:`var(--middle-hard-grey)` `` | Seen |
| Tooltip placement on right for left bar | `M@7375790` | ``xTi={left:{placement:`right`},top:{placement:`bottom`}}`` | Seen |
| Shape flyout position (`rect.right + 8`, width `160`, 5-col grid `15` + Show more) | `M@7374250`, `M@7383700` | ``N(e===`left`?{x:r.right+8,y:r.top}:yX(r,160))``; ``uTi=15``; ``grid-cols-5`` | Seen |
| `More` menu position (`rect.right + 8`, width `200`) & active-tool substitution | `M@7377620`, `M@7378350` | ``i=e===`left`?{x:r.right+8,y:r.top}:yX(r,wTi)``; ``ce=e=>{gTi(ee)?a.setWhiteboardTool(`select`):se(e)}``; ``he=()=>{if(gTi(ee))…}`` | Seen |
| Upload button triggers native file input (no submenu) | `M@7371980` | ``acceptableKinds:[`pdf`,`image`,`video`,`audio`]…handleFileUploadClick:()=>{r.current?.click()}`` | Seen |
| Search button resets to `select` & opens in-whiteboard search (`Mod+P`) | `M@7372084` | ``title:`Search this whiteboard`,description:`${Eu}+P`…n.setWhiteboardTool(`select`),r(Rm({type:`inWhiteboardSearch`}))`` | Seen |
| Popover transition (`150 ms ease-out-back`, scale `0.94`) | `M@4340186` | ``exitActive:`!opacity-0 !scale-[0.94] ${e} transition-[opacity,transform] duration-150 ease-out-back` `` | Seen |
| No tool lock; creation resets to default tool, `connect` stays active | `M@3022835`, `M@8311000`, `M@8401486` | ``shouldSwitchToDefaultTool:r=!0…i.setWhiteboardTool(gE())``; ``shouldSwitchToDefaultTool:!1`` (on connection finish) | Seen |
| Desktop left bar mounted with default `isCompact=false`; `GH()` `<720px` used only in `DTi` top bar | `M@8409386`, `M@7385291`, `M@5656963` | ``(0,Y.jsx)(ETi,{})``; ``selectWidth(e)<720`` | Seen |
| Editor Focus Mode fades toolbar on typing (`duration-700`, `opacity-0`), wakes on >5 px mouse move | `M@8409360`, `M@8412150` | ``transition-opacity duration-700,{"pointer-events-none opacity-0":n}``; ``HZi=5``; ``wpn(a,r.current)>HZi&&(n(!1)…)`` | Seen |
| Targeting mode hides toolbar (`FH.invisible`) | `M@5646172`, `CSS` | ``._targeting_1tbve_1 ._invisible_1tbve_4{visibility:hidden!important}`` | Seen |
| Selection formatting bar floats above selection (`IRi`, `mYi`) | `M@7839686`, `M@8278900` | ``l({x:r.x,y:r.y-24-FRi})`` (`FRi=28`); ``tooltipContent:`Shape`…`Border style`…`Text alignment` `` | Seen |
| Zoom/fit/minimap bar (`GRi`) stays bottom-right | `M@7846975` | ``pointer-events-none absolute bottom-1 flex flex-col items-center gap-y-1.5,style:{right:a+4}`` | Seen |
