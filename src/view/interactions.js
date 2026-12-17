// Pointer / keyboard state machine for the board (spec 3.3). No DOM: the view normalizes
// events into { type, screen, world, target, ... } and this controller calls `actions`.
//
// actions (all optional unless noted):
//   board() rects() viewport() size()                      — model + view state (required)
//   setViewport(vp) fitAll() fitSelection(uids)
//   onSelection({ items, edge, link }) onTool(tool, locked) onHover(uid|null)
//   setGesturing(bool) showMarquee(rect|null, kind) showLasso(points|null) showGuides(list) previewMove(uids, dx, dy)
//   previewRects(list) showTempWire({ from, fromSide, point }|null)
//   commitMove(uids, dx, dy) commitRects(list) createCard({x,y}) createText({x,y}) createTable({x,y,w,h})
//   createSection({rect}) wrapInSection(uids) deleteItems(uids, opts) deleteEdges(uids)
//   createBoard({rect}) moveIntoBoard(uids, boardUid, dx, dy) openBoard(uid) popBoard() → true when it went up a level
//   historyBack() historyForward() — Cmd/Ctrl+[ and Cmd/Ctrl+] through boards opened in place
//   addEdge({from,to,fromSide,toSide}) undo() redo()
//   enterEdit(uid) exitEdit() isEditing() editingUid() autocompleteOpen()
//   renameSection(uid) editLabel(edgeUid) openBlock(uid)
//   toast({message, action}) openSearch() cycleLinks() isFullscreen() setFullscreen(bool)
//   setSpace(bool)
//
// 1.2 actions (all optional):
//   openMenu({ kind, uid, screen, world, selection })      — right-click; kind is 'canvas'|'card'|'section'|'text'|
//                                                            'edge'|'link'|'multi' (board cards are 'card'); uid is null
//                                                            for 'canvas'; selection is the item uid list after the hit
//   showGhosts([{x,y,w,h}]|null)                           — alt-drag duplicate preview (originals stay put); null clears
//   duplicateItems(uids, { dx, dy, asRef })                — Alt-drag drop (asRef when Shift was held) and Cmd/Ctrl+D (24, 24, false)
//   cancelPreview()                                        — every gesture end/cancel: reset grown-section previews
//   foldSelection()  toggleFocus()  quickLook()  present()  expandOutline(uid)   — Cmd/Ctrl+Alt+Enter, F, Q, P, M
//   presentActive() presentNext() presentPrev()            — presentation state / paging keys
//   closeOverlay() overlayEscapeRecent()                   — Gallery/Timeline/Graph close; true for 600ms after an overlay, search or popover closed
//   closeQuickLook() exitPresent() exitFocus()             — each returns true when it closed something (Escape chain)
//   fitHeight(uid)  fitSection(uid)  resetSize(uids)       — double-click on a bottom / corner grip (a section fits its contents)
//   dropReveal(uid|null) rowDropGhost(uids|null)           — PXD-5: a held card unfolds a folded card / turns see-through over a lit row
//   refIntoRow(uids, cardUid, rowUid)                      — PXD-5: a card drop on another card's child row (the cards snap back)
//   oneClickEdit()                                         — E2: true when one click on a card's text edits it (device setting)
// An item target may carry text:true when the press is on the card's own text (see tapEditsCard).
// Keydown events may carry tabOwned:false (focus is not on the board itself); Tab is then left to Roam and the browser.
// Escape order: gesture, quick look, presentation, edit, focus, selection, popBoard, fullscreen.

import { DEFAULT_BOARD_CARD, DEFAULT_SIZES, MIN_SIZES, STICKY_SIZE } from "../model/schema.js";
import { IMAGE_CARD_CHROME_X, IMAGE_CARD_CHROME_Y, IMAGE_CARD_MIN_W, resizeImageRect, snapImageRect } from "../model/image-aspect.js";
import { clampPdfCard } from "../model/pdf.js";
import { TABLE_SIZE, tableUidOf } from "../model/roam-table.js";
import { tapEditItem } from "./tap-edit.js";
import { descendantsOf, findEdge, hitTest, itemsInPolygon, itemsInRect, outlineOrder, rowDroppable, topLevelOf, boundsOf } from "../model/board.js";
import { clampToBox, edgeMayTarget, pointInside, regionBoxFrac, regionPolyFrac } from "../model/endpoints.js";
import { regionDrawMode, setRegionDrawMode } from "../model/image-region.js";
import { GRID_PITCH, nearestInDirection, nearestSide, selectionZoomAnchor, snapMove, snapToGrid, zoomAt } from "../model/geometry.js";
import { fingerPair, pinchViewport } from "../model/touch.js";
import { SHORTCUTS, findShortcut } from "./shortcuts.js";
import { isTaskString, isoDay, parseRoamDay } from "../model/tasks.js";
import { LOCKED_TOAST, isBoardLocked, isItemLocked } from "../model/lock.js";

// PXD-5: a card whose child rows can take a held card: a page card, a block card, or a note card with children.
// Not a table card.
function showsRows(item) {
  if (!item || item.type !== "card" || tableUidOf(item)) return false;
  return item.kind === "page" || item.kind === "block" || (item.kind === "note" && Array.isArray(item.content) && item.content.length > 0);
}

// The day a drop target stands for: a page card or a section whose title is a Roam daily-page title.
function dayTargetOf(b, hit) {
  const item = hit ? b?.items?.get(hit.uid) : null;
  if (!item) return null;
  const title = item.type === "section" ? item.title : item.kind === "page" ? (item.target?.title || item.title) : null;
  const day = title ? parseRoamDay(title) : null;
  return day ? { uid: item.uid, title, iso: isoDay(new Date(day.y, day.m - 1, day.d)) } : null;
}

export const TOOL_KEYS = Object.fromEntries(SHORTCUTS.filter((row) => row.letter).map((row) => [row.letter, row.tool]));
export const TOOLS = ["select", "hand", "card", "task", "text", "sticky", "shape", "mindmap", "section", "board", "table", "connect", "pen"];
// The tools that put an object on the board. Each shows a placement ghost while armed, and Escape disarms it.
export const CREATE_TOOLS = new Set(["card", "task", "text", "sticky", "shape", "mindmap", "section", "board", "table"]);
const SHAPE_PLACE = { w: 160, h: 100 };
// A drag smaller than this drops the default size, as a click does.
// S1-a: a drag draws at least this box; a click drops the kind's default size (actions.placeSize).
const SHAPE_MIN = { w: 40, h: 30 };
export const DRAG_THRESHOLD_PX = 4;
// A held arrow key repeats ~30 times a second. Repeats are previewed and written as one move on key-up or after this much quiet.
export const NUDGE_IDLE_MS = 250;
const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
export const REGION_HINT = "⌥ to mark a region · P switches pen";
export const REGION_BOX_HINT = "Drag a box on the image · P switches to pen · Esc cancels";
export const REGION_PEN_HINT = "Draw around the region · P switches to box · Esc cancels";
export const ROW_DROP_HINT = "Drop adds a ref under this row · ⇧ moves the card";

// E2. A tap (no drag, no modifier) on a card's text edits it when that card was the only selection, or on any card
// when "Edit with one click" is on. Note, block and text cards (stickies, shapes); not page rows (PG-3 has its own
// rule), tables, pictures, PDFs or boards. The caret goes where the tap was. Only the Select tool edits; the Hand
// tool moves. tapEditItem is the same test the shell class for the text cursor uses.
export function tapEditsCard({ item, text = false, wasOnly = false, oneClick = false, moved = false, dup = false, multi = false,
  deferred = false, pageHeader = false, pageRow = "", shift = false, alt = false, meta = false, ctrl = false, editing = false,
  tool = "select" } = {}) {
  if (tool !== "select") return false;
  if (!item || !text || moved || dup || multi || deferred || pageHeader || pageRow || editing) return false;
  if (shift || alt || meta || ctrl) return false;
  if (!(wasOnly || oneClick)) return false;
  return tapEditItem(item);
}

// Delete / Backspace in an empty arrow label deletes the arrow. A label with text still edits.
export function emptyLabelShouldDeleteEdge({ key, meta, ctrl, alt, shift, edgeSelected, inLabel, empty } = {}) {
  if (!edgeSelected || !inLabel || !empty) return false;
  if (meta || ctrl || alt || shift) return false;
  return key === "Delete" || key === "Backspace";
}

// The label field, including when Roam Caret's .cs-sel wrapper is the key target.
// The why note is not the label. Null when the node is not an arrow label.
export function whyLabelField(target, active) {
  const fieldOf = (node) => {
    if (!node || typeof node.closest !== "function") return null;
    if (node.classList?.contains?.("pxd-why__note") || node.closest?.(".pxd-why__note")) return null;
    if (node.classList?.contains?.("pxd-why__label")) return node;
    const editing = node.classList?.contains?.("pxd-label--editing") ? node : node.closest?.(".pxd-label--editing");
    if (editing) return editing;
    const pop = node.closest(".pxd-why");
    if (!pop) return null;
    const labeled = pop.querySelector?.(".pxd-why__label");
    if (labeled) return labeled;
    const wrap = node.closest?.(".cs-sel") || pop.querySelector?.(".cs-sel");
    if (!wrap || wrap === pop) return null;
    const inner = wrap.querySelector?.("input, textarea");
    if (inner?.classList?.contains?.("pxd-why__note")) return null;
    return inner || wrap;
  };
  if (target?.closest?.(".pxd-why__note")) return null;
  return fieldOf(target) || (active && active !== target ? fieldOf(active) : null);
}
export const SNAP_PX = 6;
// R11 HEP-10: the Pen stays armed between strokes; its layer (ink-layer.js) takes the presses.
const STICKY_TOOLS = new Set(["select", "hand", "pen"]);

function boxRegion(imageRect, a, b) {
  const frac = regionBoxFrac(imageRect, a, b);
  return frac ? { frac, poly: null } : null;
}

function normRect(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

// Q3: a section or board drag below the kind's minimum grows to it from the corner the drag started at, so the outline
// shown while drawing is the box that lands (before, the release dropped the default size centred on the press).
export function drawRect(start, end, min) {
  const r = normRect(start, end);
  const w = Math.max(min.w, r.w);
  const h = Math.max(min.h, r.h);
  return { x: end.x < start.x ? start.x - w : start.x, y: end.y < start.y ? start.y - h : start.y, w, h };
}

const WHEEL_ZOOM_IDLE_MS = 160;

export function createInteractions({ actions, settings } = {}) {
  const a = actions || {};
  const call = (name, ...args) => (typeof a[name] === "function" ? a[name](...args) : undefined);
  const setting = (key, def) => {
    const v = typeof settings?.get === "function" ? settings.get(key) : settings?.[key];
    return v === undefined || v === null ? def : v;
  };

  const state = {
    nudge: null,
    tool: "select",
    locked: false,
    selection: new Set(),
    edge: null,
    region: null,
    link: null,
    gesture: null,
    space: false,
    hover: null,
  };
  // Live touch points, by pointer id. Two of them pinch or pan. One keeps the mouse path.
  const fingers = new Map();

  const board = () => call("board");
  const rects = () => call("rects");
  const hitRects = () => call("hitRects") || rects();
  const vp = () => call("viewport") || { x: 0, y: 0, zoom: 1 };
  const zoom = () => vp().zoom || 1;

  const emitSelection = () => {
    call("onSelection", { items: [...state.selection], edge: state.edge, link: state.link, region: state.region || null });
  };
  const selectItems = (uids) => {
    state.selection = new Set(uids);
    state.edge = null;
    state.link = null;
    state.region = null;
    emitSelection();
  };
  const selectEdge = (uid) => {
    state.selection = new Set();
    state.edge = uid;
    state.link = null;
    state.region = null;
    emitSelection();
  };
  const selectLink = (key) => {
    state.selection = new Set();
    state.edge = null;
    state.link = key;
    state.region = null;
    emitSelection();
  };
  const selectRegion = (card, uid) => {
    state.selection = new Set(card ? [card] : []);
    state.edge = null;
    state.link = null;
    state.region = card && uid ? { card, uid } : null;
    emitSelection();
  };
  const clearSelection = () => {
    if (!state.selection.size && !state.edge && !state.link && !state.region) return false;
    selectItems([]);
    return true;
  };
  const regionMode = () => {
    const custom = call("regionDrawMode");
    if (custom === "pen" || custom === "box") return custom;
    return regionDrawMode();
  };
  const regionHint = () => (regionMode() === "pen" ? REGION_PEN_HINT : REGION_BOX_HINT);
  const regionDrawing = () => state.gesture?.kind === "region-start" || state.gesture?.kind === "region-end";
  const toggleRegionDraw = () => {
    const next = setRegionDrawMode(regionMode() === "pen" ? "box" : "pen");
    call("setRegionDrawMode", next);
    const g = state.gesture;
    if (g && regionDrawing()) {
      g.points = null;
      g.moved = false;
      call("showRegionPen", null);
      call("showMarquee", null);
      call("connectHint", next === "pen" ? REGION_PEN_HINT : REGION_BOX_HINT, g.hintAt || null);
    }
    return next;
  };

  const setTool = (tool, lock = false) => {
    if (!TOOLS.includes(tool)) return;
    if (tool !== state.tool) call("showPlacementGhost", null);
    state.tool = tool;
    state.locked = Boolean(lock) && !STICKY_TOOLS.has(tool);
    call("onTool", state.tool, state.locked);
  };
  const afterToolUse = () => {
    if (!state.locked && !STICKY_TOOLS.has(state.tool)) setTool("select");
  };

  const noteFinger = (ev) => {
    if (ev?.pointerId == null || (ev.button != null && ev.button !== 0)) return;
    // A primary pointer starts a new touch sequence: fingers from a gesture whose pointerup never reached the
    // board (released over chrome, or outside) must not turn this one-finger press into a pinch.
    if (ev.isPrimary === true) fingers.clear();
    fingers.set(ev.pointerId, { x: ev.screen?.x || 0, y: ev.screen?.y || 0 });
  };
  const dropFinger = (ev) => {
    if (ev?.pointerId == null) fingers.clear();
    else fingers.delete(ev.pointerId);
  };
  const pairNow = () => fingerPair([...fingers.values()]);
  const beginPinch = (pair) => {
    const prev = state.gesture;
    if (prev && prev.kind !== "pinch") {
      if (prev.kind === "move" && !prev.dup && prev.uids?.length) call("previewMove", prev.uids, 0, 0);
      if (prev.kind === "resize") call("previewRects", []);
      end();
    }
    if (state.gesture?.kind !== "pinch") {
      const v = vp();
      state.gesture = { kind: "pinch", moved: true, vp0: { x: v.x, y: v.y, zoom: v.zoom }, dist0: pair.dist, mid0: pair.mid };
      call("setGesturing", true);
    }
    const g = state.gesture;
    call("setViewport", pinchViewport(g.vp0, { dist0: g.dist0, mid0: g.mid0, dist: pair.dist, mid: pair.mid }));
  };
  // The held-arrow nudge not yet written (see the "nudge" shortcut).
  function flushNudge() {
    const pending = state.nudge;
    if (!pending) return;
    state.nudge = null;
    if (pending.timer != null) clearTimeout(pending.timer);
    if (pending.dx || pending.dy) call("commitMove", pending.uids, pending.dx, pending.dy);
    call("cancelPreview");
  }
  const begin = (g) => {
    state.gesture = { moved: false, ...g };
    call("setGesturing", true);
  };
  const end = () => {
    const moved = Boolean(state.gesture?.moved);
    const ghosted = Boolean(state.gesture?.rowDrop);
    const chuted = Boolean(state.gesture?.chute);
    const outlined = Boolean(state.gesture?.outline);
    state.gesture = null;
    if (ghosted) call("rowDropGhost", null);
    if (chuted) call("chuteDragOver", null);
    if (outlined) call("outlineDragCancel");
    call("showMarquee", null);
    call("showLasso", null);
    call("showRegionPen", null);
    call("showGuides", []);
    call("showTempWire", null);
    call("connectHint", null);
    call("onHover", null);
    call("clearBlockTarget");
    call("showGhosts", null);
    call("cancelPreview");
    call("setGesturing", false, { moved });
  };

  const isPinned = (uid) => Boolean(board()?.items.get(uid)?.pinned);
  const isLocked = (uid) => isItemLocked(board()?.items.get(uid), board());
  // Pinned and locked items never move; a duplicate (dup) may still start from them.
  const movingSet = (dup = false) => {
    const b = board();
    if (!b) return [];
    const uids = dup ? [...state.selection] : [...state.selection].filter((u) => !isPinned(u) && !isLocked(u));
    return topLevelOf(b, uids);
  };
  const movingBounds = (uids) => {
    const r = rects();
    return boundsOf(uids.map((u) => r.get(u)).filter(Boolean));
  };
  const otherRects = (uids) => {
    const b = board();
    const r = rects();
    const skip = new Set(uids);
    for (const u of uids) for (const d of descendantsOf(b, u)) skip.add(d);
    const out = [];
    for (const uid of b.items.keys()) if (!skip.has(uid) && r.get(uid)) out.push(r.get(uid));
    return out;
  };

  const editingUid = () => call("editingUid") ?? null;
  const isEditing = () => Boolean(call("isEditing"));

  // BA-2: the page-card row (or title header) under the pointer lights up while an arrow end is dragged over it.
  // Returns the descriptor for the card the hit test chose, or null.
  const blockTargetFor = (ev, uid) => {
    const item = uid ? board()?.items.get(uid) : null;
    if (!item) { call("clearBlockTarget"); return null; }
    const text = String(item.string ?? "").trim();
    const refCard = /^\(\(([\w-]+)\)\)$/.test(text) || /^\{\{\s*(?:\[\[)?embed(?:\]\])?\s*:\s*\(\(([\w-]+)\)\)\s*\}\}$/i.test(text);
    // UX4 B2: a note card with children takes an arrow end on a child row (board-view checks the childDrop flag).
    const noteKids = item.kind === "note" && Array.isArray(item.content) && item.content.length > 0;
    const marked = item.kind === "page" || item.kind === "image" || item.kind === "pdf" || item.kind === "block"
      || refCard || noteKids || Boolean(tableUidOf(item)) || Boolean(call("focusedBlockOf", uid));
    if (!marked) { call("clearBlockTarget"); return null; }
    const bt = call("blockTarget", ev.client || null);
    return bt && bt.uid === uid ? bt : null;
  };
  // An arrow already ending on this row of this card, if any (a re-drop on the same spot selects it).
  const sameEdge = (b, from, to, fromBlock, toBlock, toQuote = "") => {
    for (const e of b.edges.values()) {
      if (e.from === from && e.to === to && (e.fromBlock ?? "") === (fromBlock ?? "") && (e.toBlock ?? "") === (toBlock ?? "") && (e.toQuote ?? "") === (toQuote ?? "")) return e;
    }
    return null;
  };

  const beginConnect = (uid, side, world, fromBlock, extra) => {
    begin({ kind: "connect", from: uid, fromSide: side, start: world, fromBlock: fromBlock || undefined, ...extra });
    const spec = { from: uid, fromSide: side, point: world };
    if (fromBlock) spec.fromBlock = fromBlock;
    call("showTempWire", spec);
  };

  // v3.50 "Connect from this block": the arrow follows the pointer from the row; the next click ends it, Esc cancels.
  const ROW_CONNECT_HINT = "Click a card or child block to connect \u00b7 Esc to cancel";
  const startRowConnect = (uid, rowUid, world, side = "right", screen = null) => {
    if (state.gesture) onPointerCancel();
    if (!uid || !rowUid || !board()?.items.has(uid)) return false;
    const at = world && Number.isFinite(world.x) && Number.isFinite(world.y) ? { x: world.x, y: world.y } : { x: 0, y: 0 };
    beginConnect(uid, side || "right", at, rowUid, { sticky: true, moved: true, hint: ROW_CONNECT_HINT });
    call("connectHint", ROW_CONNECT_HINT, screen || null);
    return true;
  };

  // ------------------------------------------------------------------ pointer
  // A click on a page card's title opens the page after a short wait, so a double-click (rename) cancels it.
  let openTimer = null;
  const cancelOpen = () => { if (openTimer) { clearTimeout(openTimer); openTimer = null; } };
  const OPEN_DELAY_MS = 300;

  // The press that continues a gesture whose button is already up: the box after an Option release on an
  // image, or the click that ends an arrow started from a new region. A press on chrome cancels it.
  const continuePress = (ev, t) => {
    const g = state.gesture;
    if (t.kind === "chrome" || (ev.button ?? 0) !== 0) { onPointerCancel(); return; }
    if (g.kind === "connect") { g.pressed = true; return; }
    if (!ev.world || !pointInside(ev.world, g.imageRect)) { onPointerCancel(); return; }
    g.phase = "box";
    g.boxStart = clampToBox(ev.world, g.imageRect);
    call("connectHint", null);
  };

  const onPointerDown = (ev) => {
    endWheelZoom();
    const t = ev.target || { kind: "empty" };
    const g0 = state.gesture;
    if (g0 && ((g0.kind === "connect" && g0.sticky) || (g0.kind === "region-end" && g0.phase === "wait"))) {
      continuePress(ev, t);
      return;
    }
    if (t.kind === "chrome") return;
    cancelOpen();
    if ((ev.button ?? 0) === 0) noteFinger(ev);
    const pair = pairNow();
    if (pair) {
      beginPinch(pair);
      return;
    }
    if (ev.button === 2) return;
    if (state.gesture) return;
    const editing = editingUid();
    if (editing) {
      if (t.kind === "item" && t.uid === editing && t.part !== "header") return; // editor owns the pointer
      // E3: the editing card's own header (move) and its resize grips keep the edit open; anything else ends it.
      if (!((t.kind === "item" || t.kind === "grip") && t.uid === editing)) call("exitEdit");
    }
    // RF-5: with the Hand tool a press on a resize grip resizes; Space and the middle button still pan over it.
    // U1: a press on a card or a section moves it. Empty space still pans, and Shift there draws the selection box.
    const movableKind = t.kind === "item" || t.kind === "section-title" || t.kind === "section-border";
    const handPrimary = state.tool === "hand" && !state.space && ev.button === 0;
    const handKeeps = handPrimary && (t.kind === "grip" || movableKind);
    const specificHit = t.kind === "port" || t.kind === "grip" || t.kind === "edge-marker" || t.kind === "edge-end"
      || t.kind === "edge" || t.kind === "label" || t.kind === "link" || t.kind === "out-arrow" || movableKind;
    const panRequested = ev.button === 1 || state.space || (state.tool === "hand" && !handKeeps);
    if (panRequested) {
      if (handPrimary && ev.shift && !specificHit) {
        begin({ kind: "marquee", start: ev.world, base: new Set(state.selection), shift: true });
        return;
      }
      begin({ kind: "pan", start: ev.screen, vp0: { ...vp() } });
      return;
    }
    if (ev.button !== 0) return;
    const b = board();
    const r = rects();
    switch (t.kind) {
      case "port":
        // DC: a drop chute takes no arrows.
        if (b?.items.get(t.uid)?.chute) return;
        // v3.50: a row dot connects from its block; a card zoomed in on a child connects from that child.
        if (t.uid) beginConnect(t.uid, t.side || "right", ev.world, t.row || call("focusedBlockOf", t.uid) || undefined);
        return;
      case "grip": {
        if (!t.uid || !r?.get(t.uid) || b?.items.get(t.uid)?.chute) return;
        if (isLocked(t.uid)) { call("toast", { message: LOCKED_TOAST }); return; }
        if (isPinned(t.uid)) return;
        if (!state.selection.has(t.uid)) selectItems([t.uid]);
        const imageAspect = call("imageAspectOf", t.uid) || null;
        begin({ kind: "resize", uid: t.uid, part: t.part || "corner", start: ev.world, rect0: { ...r.get(t.uid) }, imageAspect });
        return;
      }
      case "edge-marker":
        if (t.uid) { selectEdge(t.uid); call("revealBlockEnd", t.uid, t.end); }
        return;
      case "out-arrow":
        if (t.uid) call("openOutside", t.uid);
        return;
      case "edge-end": {
        const edge = t.uid ? b?.edges.get(t.uid) : null;
        if (!edge || (t.end !== "from" && t.end !== "to")) return;
        const other = t.end === "from" ? edge.to : edge.from;
        begin({ kind: "edge-end", edge: t.uid, end: t.end, other, start: ev.world });
        call("showTempWire", { from: other, fromSide: "auto", point: ev.world });
        return;
      }
      case "edge":
        if (t.uid) selectEdge(t.uid);
        // UX4 C1: Alt+click on an arrow to a child of a folded card unfolds the card at that child (no write).
        if (t.uid && ev.alt) {
          const end = call("childEndOf", t.uid);
          if (end) call("revealBlockEnd", t.uid, end);
        }
        return;
      case "label":
        if (t.uid) {
          selectEdge(t.uid);
          // Open on release, and only if the pointer stayed put. A drag keeps today's select-only behaviour.
          begin({ kind: "label", edge: t.uid, start: ev.screen });
        }
        return;
      case "link":
        if (t.key || t.uid) selectLink(t.key || t.uid);
        return;
      case "item":
      case "section-title":
      case "section-border": {
        if (!t.uid || !b?.items.has(t.uid)) return;
        if (state.tool === "connect") {
          if (b.items.get(t.uid)?.chute) return;
          const pic = ev.alt && !t.row ? call("regionDrop", { from: null, client: ev.client }) : null;
          if (pic?.image && pic.to === t.uid && pic.imageRect && pointInside(ev.world, pic.imageRect)) {
            begin({ kind: "region-start", uid: t.uid, imageRect: pic.imageRect, start: clampToBox(ev.world, pic.imageRect) });
            return;
          }
          beginConnect(t.uid, nearestSide(r.get(t.uid), ev.world), ev.world, t.row || undefined);
          return;
        }
        // Option-drag from a cell or a row starts an arrow. Option-drag on the card body still duplicates.
        if (state.tool === "select" && ev.alt && t.row) {
          beginConnect(t.uid, nearestSide(r.get(t.uid), ev.world), ev.world, t.row);
          return;
        }
        if (state.tool === "select" && t.region && t.row && !ev.alt) {
          if ((ev.detail || 0) >= 2) call("editRegionCaption", { card: t.uid, region: t.row });
          else selectRegion(t.uid, t.row);
          return;
        }
        if (state.tool !== "select" && state.tool !== "hand") break; // creation tools treat items as empty space
        let deferred = false;
        const dup = Boolean(ev.alt);
        // E2: was this card already the one selection before the press? A tap on its text then edits it.
        const wasOnly = state.selection.size === 1 && state.selection.has(t.uid) && !state.edge && !state.link;
        // Cmd/Ctrl-click adds (React Flow multiSelectionKey). Shift-click does the same.
        // Alt+Shift stays duplicate-as-reference.
        const pageItem = b.items.get(t.uid)?.kind === "page";
        const kidKind = b.items.get(t.uid)?.kind;
        const rowItem = pageItem || ((kidKind === "note" || kidKind === "block") && Boolean(b.items.get(t.uid)?.kids));
        const pageHeader = pageItem && t.part === "header";
        const multi = !dup && (ev.meta || ev.ctrl || (ev.shift && !pageHeader));
        if (multi) {
          const next = new Set(state.selection);
          if (next.has(t.uid)) next.delete(t.uid); else next.add(t.uid);
          selectItems(next);
        } else if (!state.selection.has(t.uid)) {
          selectItems([t.uid]);
        } else if (state.selection.size > 1) {
          deferred = true; // click (no drag) on a multi-selected item narrows to it on up
        } else if (state.edge || state.link) {
          selectItems([t.uid]);
        }
        if (!state.selection.has(t.uid)) return;
        const lockedBlocked = !dup && (isBoardLocked(b) || [...state.selection].some((u) => isLocked(u)));
        const uids = lockedBlocked ? [] : movingSet(dup);
        begin({ kind: "move", uids, dup, lockedBlocked, multi, asRef: dup && Boolean(ev.shift), start: ev.screen, target: t.uid, deferred, pageHeader, pageRow: rowItem && t.part === "body" ? (t.row || "") : "", text: Boolean(t.text) && t.part !== "header" && !t.row, wasOnly, chuteTap: Boolean(b.items.get(t.uid)?.chute) && !multi && !dup, chuteRemove: t.part === "chute-remove", bounds: movingBounds(uids), others: setting("snap-guides", true) ? otherRects(uids) : [] });
        return;
      }
      default:
        break;
    }
    // empty space (or an item under a creation tool)
    if (state.tool === "section") {
      call("showPlacementGhost", null);
      begin({ kind: "section-draw", start: ev.world });
      return;
    }
    if (state.tool === "board") {
      call("showPlacementGhost", null);
      begin({ kind: "board-draw", start: ev.world });
      return;
    }
    if (state.tool === "card" || state.tool === "task" || state.tool === "text" || state.tool === "sticky" || state.tool === "shape" || state.tool === "mindmap" || state.tool === "table") {
      call("showPlacementGhost", null);
      begin({ kind: "place", tool: state.tool, start: ev.world });
      return;
    }
    // Alt on an item is duplicate. Alt on empty space, in the select tool, is the freeform lasso.
    if (state.tool === "select" && ev.alt) {
      begin({
        kind: "lasso",
        start: ev.world,
        points: [{ x: ev.world.x, y: ev.world.y }],
        base: ev.shift ? new Set(state.selection) : new Set(),
        shift: Boolean(ev.shift),
      });
      return;
    }
    // U1: Select and Connect drag on empty space pans, and the tool stays put. Shift-drag keeps the box.
    // empty-drag "select" restores a box on every empty drag. A click with no movement still clears.
    const emptyPans = (state.tool === "select" || state.tool === "connect")
      && !ev.shift
      && setting("empty-drag", "pan") !== "select";
    if (emptyPans) {
      begin({ kind: "pan", start: ev.screen, vp0: { ...vp() }, clearOnClick: true, canvasUid: t.canvasUid || null, multi: Boolean(ev.meta || ev.ctrl) });
      return;
    }
    begin({ kind: "marquee", start: ev.world, base: ev.shift ? new Set(state.selection) : new Set(), shift: ev.shift, canvasUid: t.canvasUid || null, multi: Boolean(ev.meta || ev.ctrl) });
  };
  // C2: a click (no drag) on a card drawn on the overview canvas selects it on release; Cmd/Ctrl/Shift adds.
  const clickCanvasCard = (g) => {
    const uid = g.canvasUid;
    if (!uid || !board()?.items.has(uid)) return false;
    if (g.multi || g.shift) {
      const next = new Set(state.selection);
      if (next.has(uid)) next.delete(uid); else next.add(uid);
      selectItems(next);
    } else selectItems([uid]);
    return true;
  };

  const onPointerMove = (ev) => {
    if (ev.pointerId != null && fingers.has(ev.pointerId)) {
      fingers.set(ev.pointerId, { x: ev.screen?.x || 0, y: ev.screen?.y || 0 });
    }
    if (state.gesture?.kind === "pinch") {
      const pair = pairNow();
      if (pair) {
        const g = state.gesture;
        call("setViewport", pinchViewport(g.vp0, { dist0: g.dist0, mid0: g.mid0, dist: pair.dist, mid: pair.mid }));
      }
      return;
    }
    const g = state.gesture;
    if (!g) return;
    if (g.kind === "region-start" || g.kind === "region-end") {
      if (g.kind === "region-end" && g.phase !== "box") return;
      const from = g.kind === "region-start" ? g.start : g.boxStart;
      const to = clampToBox(ev.world, g.imageRect);
      g.hintAt = ev.screen;
      if (regionMode() === "pen") {
        if (!g.points) g.points = [from];
        const last = g.points[g.points.length - 1];
        if (!last || Math.hypot(to.x - last.x, to.y - last.y) >= 1) g.points.push(to);
        if (g.points.length > 2) g.moved = true;
        call("showRegionPen", g.points);
        call("showMarquee", null);
        return;
      }
      if (!g.moved && Math.hypot(to.x - from.x, to.y - from.y) * zoom() >= DRAG_THRESHOLD_PX) g.moved = true;
      call("showMarquee", normRect(from, to), "region");
      call("showRegionPen", null);
      return;
    }
    if (g.kind === "connect") {
      const b = board();
      const r = hitRects();
      const spec = { from: g.from, fromSide: g.fromSide, point: ev.world };
      if (g.fromBlock) spec.fromBlock = g.fromBlock;
      call("showTempWire", spec);
      const hit = b && r ? hitTest(b, ev.world, r, { sectionInterior: true }) : null;
      const hover = hit && hit.uid !== g.from ? hit.uid : null;
      if (hover !== state.hover) { state.hover = hover; call("onHover", hover); }
      if (!g.moved && Math.hypot(ev.world.x - g.start.x, ev.world.y - g.start.y) * zoom() >= DRAG_THRESHOLD_PX) g.moved = true;
      const bt = blockTargetFor(ev, hover);
      const over = hover && !bt?.row ? call("regionDrop", { from: g.from, client: ev.client }) : null;
      // A sticky arrow from the menu keeps its hint while it aims; a picture's region hint takes its place.
      call("connectHint", over?.image ? REGION_HINT : (g.sticky && g.hint) || null, ev.screen);
      return;
    }
    if (g.kind === "edge-end") {
      const b = board();
      const r = hitRects();
      call("showTempWire", { from: g.other, fromSide: "auto", point: ev.world });
      const hit = b && r ? hitTest(b, ev.world, r, { sectionInterior: true }) : null;
      const hover = hit && hit.uid !== g.other ? hit.uid : null;
      if (hover !== state.hover) { state.hover = hover; call("onHover", hover); }
      if (!g.moved && Math.hypot(ev.world.x - g.start.x, ev.world.y - g.start.y) * zoom() >= DRAG_THRESHOLD_PX) g.moved = true;
      blockTargetFor(ev, hover);
      return;
    }
    const sdx = ev.screen.x - (g.start.x ?? 0);
    const sdy = ev.screen.y - (g.start.y ?? 0);
    if (g.kind === "label") {
      if (!g.moved && Math.hypot(sdx, sdy) >= DRAG_THRESHOLD_PX) g.moved = true;
      return;
    }
    if (g.kind === "pan") {
      if (!g.moved && Math.hypot(sdx, sdy) < DRAG_THRESHOLD_PX) return;
      g.moved = true;
      call("setViewport", { x: g.vp0.x + sdx, y: g.vp0.y + sdy, zoom: g.vp0.zoom });
      return;
    }
    if (g.kind === "move") {
      if (!g.moved && Math.hypot(sdx, sdy) < DRAG_THRESHOLD_PX) return;
      g.moved = true;
      if (g.lockedBlocked) {
        if (!g.lockedToasted) {
          g.lockedToasted = true;
          call("toast", { message: LOCKED_TOAST });
        }
        return;
      }
      const z = zoom();
      let dx = sdx / z;
      let dy = sdy / z;
      let guides = [];
      // Alt while the drag is moving turns both snaps off. Alt at pointer-down is still duplicate.
      if (!ev.alt && g.bounds) {
        const threshold = SNAP_PX / z;
        if (g.others.length) {
          const moving = { x: g.bounds.x + dx, y: g.bounds.y + dy, w: g.bounds.w, h: g.bounds.h };
          const snap = snapMove(moving, g.others, threshold);
          dx += snap.dx;
          dy += snap.dy;
          guides = snap.guides;
        }
        if (setting("snap-grid", false)) {
          const moving = { x: g.bounds.x + dx, y: g.bounds.y + dy, w: g.bounds.w, h: g.bounds.h };
          const grid = snapToGrid(moving, GRID_PITCH, threshold);
          if (!guides.some((line) => line.x1 === line.x2)) dx += grid.dx;
          if (!guides.some((line) => line.y1 === line.y2)) dy += grid.dy;
        }
      }
      g.dx = dx;
      g.dy = dy;
      if (g.dup) {
        const out = call("outlineDragMove", { uids: g.uids, client: ev.client || null, shift: Boolean(ev.shift) });
        if (out?.outside) {
          g.outline = true;
          call("showGhosts", null);
          call("showGuides", []);
          return;
        }
        g.outline = false;
        const r0 = rects();
        call("showGhosts", g.uids.map((u) => r0?.get(u)).filter(Boolean).map((q) => ({ x: q.x + dx, y: q.y + dy, w: q.w, h: q.h })));
      } else if (g.uids.length) {
        call("previewMove", g.uids, dx, dy);
      }
      call("showGuides", guides);
      const b = board();
      const r = hitRects();
      if (b && r && !g.dup && g.uids.length) {
        if (!g.exclude) {
          g.exclude = new Set(g.uids);
          for (const u of g.uids) for (const d of descendantsOf(b, u)) g.exclude.add(d);
        }
        // DC: a drop chute under the pointer (on the board or in the dock) wins over every other drop. A board with
        // no chute does none of this.
        if (b.chutes?.length) {
          const chute = call("chuteAt", ev.world, ev.client || null, g.exclude) || null;
          if (chute !== (g.chute ?? null)) {
            g.chute = chute;
            call("chuteDragOver", chute);
          }
          if (chute) {
            if (g.drop || g.day) { g.drop = null; g.day = null; g.dayKey = null; call("onHover", null); }
            if (g.rowDrop) { g.rowDrop = null; call("rowDropGhost", null); }
            call("dropReveal", null);
            call("clearBlockTarget");
            if (g.hinted) { g.hinted = false; call("connectHint", null, ev.screen); }
            return;
          }
        }
        // An unfolded card is drawn taller than its rect; its drawn box keeps the hover on its lower rows.
        const open = call("revealedRects", r);
        const hr = open?.size ? { get: (u) => open.get(u) || r.get(u) } : r;
        const hit = hitTest(b, ev.world, hr, { exclude: g.exclude });
        const drop = hit?.part === "body" && (b.items.get(hit.uid)?.kind === "board" && b.items.get(hit.uid)?.enhanced) ? hit.uid : null;
        // A task dropped on a daily-page card or a section named for a day takes that day as its due date.
        const day = !drop && !ev.shift ? dayTargetOf(b, hit) : null;
        const dayKey = day ? `${day.uid}:${day.iso}` : null;
        if (dayKey !== (g.dayKey ?? null)) {
          g.dayKey = dayKey;
          g.day = day;
          if (!drop) call("onHover", day ? day.uid : null);
        }
        if (drop !== (g.drop ?? null)) { g.drop = drop; call("onHover", drop); }
        // PXD-5: over another card's child row the drop adds the held cards' refs under that row. Shift moves as
        // usual, and a task over a day card keeps the due-date drop.
        if (g.refs === undefined) {
          g.refs = g.uids.some((u) => rowDroppable(b.items.get(u)));
          g.tasks = g.uids.some((u) => { const it = b.items.get(u); return it?.kind === "note" && isTaskString(it.string); });
        }
        const rowCard = g.refs && !drop && !ev.shift && !(day && g.tasks) && showsRows(b.items.get(hit?.uid)) ? hit.uid : null;
        call("dropReveal", rowCard);
        let row = null;
        if (rowCard) {
          const bt = call("blockTarget", ev.client || null, { rowsOnly: true, exclude: g.exclude });
          row = bt && bt.uid === rowCard && bt.row ? bt.row : null;
          if (!row && bt) call("clearBlockTarget");
        } else call("clearBlockTarget");
        if (Boolean(row) !== Boolean(g.rowDrop)) call("rowDropGhost", row ? g.uids : null);
        g.rowDrop = row ? { card: rowCard, row } : null;
        if (row || g.hinted) call("connectHint", row ? ROW_DROP_HINT : null, ev.screen);
        g.hinted = Boolean(row);
      }
      return;
    }
    // world-space gestures
    const wdx = ev.world.x - g.start.x;
    const wdy = ev.world.y - g.start.y;
    if (!g.moved && Math.hypot(wdx, wdy) * zoom() < DRAG_THRESHOLD_PX) return;
    g.moved = true;
    if (g.kind === "lasso") {
      const last = g.points[g.points.length - 1];
      const dx = ev.world.x - last.x;
      const dy = ev.world.y - last.y;
      if (dx * dx + dy * dy >= 0.25) g.points.push({ x: ev.world.x, y: ev.world.y });
      call("showLasso", g.points);
      const b = board();
      const r = hitRects();
      if (b && r) {
        const hits = g.points.length >= 3 ? itemsInPolygon(b, g.points, r) : [];
        const next = new Set(g.base);
        hits.forEach((u) => next.add(u));
        state.selection = next;
        state.edge = null;
        state.link = null;
        emitSelection();
      }
      return;
    }
    if (g.kind === "marquee") {
      const rect = normRect(g.start, ev.world);
      g.rect = rect;
      call("showMarquee", rect, "select");
      const b = board();
      const r = hitRects();
      if (b && r) {
        const hits = itemsInRect(b, rect, r, { mode: "contain" });
        const next = new Set(g.base);
        hits.forEach((u) => next.add(u));
        state.selection = next;
        state.edge = null;
        state.link = null;
        emitSelection();
      }
      return;
    }
    if (g.kind === "section-draw" || g.kind === "board-draw") {
      g.rect = drawRect(g.start, ev.world, g.kind === "board-draw" ? MIN_SIZES.card : MIN_SIZES.section);
      call("showMarquee", g.rect, g.kind === "board-draw" ? "board" : "section");
      return;
    }
    // S1-a: the Shape tool drags out the shape's size; the outline follows the pointer.
    if (g.kind === "place" && g.tool === "shape") {
      g.rect = normRect(g.start, ev.world);
      call("showMarquee", g.rect, "shape");
      return;
    }
    if (g.kind === "resize") {
      const b = board();
      const item = b?.items.get(g.uid);
      if (!item) return;
      const min = MIN_SIZES[item.type] || MIN_SIZES.card;
      const r0 = g.rect0;
      const minW = item.type === "card"
        && (Boolean(g.imageAspect) || item.kind === "image" || (item.kind === "block" && !item.kids && r0.w < min.w))
        ? IMAGE_CARD_MIN_W
        : min.w;
      const next = { uid: g.uid, x: r0.x, y: r0.y, w: r0.w, h: r0.h };
      const fallbackAspect = !g.imageAspect && item.type === "card"
        && item.kind === "image"
        && (g.part === "corner" || g.part === "right" || (g.part === "bottom" && typeof actions?.imageAspectOf === "function"))
        && r0.w > IMAGE_CARD_CHROME_X && r0.h > IMAGE_CARD_CHROME_Y
        ? { ratio: (r0.w - IMAGE_CARD_CHROME_X) / (r0.h - IMAGE_CARD_CHROME_Y), chromeX: IMAGE_CARD_CHROME_X, chromeY: IMAGE_CARD_CHROME_Y }
        : null;
      const aspect = g.imageAspect || fallbackAspect;
      if (aspect) {
        const sized = resizeImageRect(r0, g.part, wdx, wdy, aspect, { minW, minH: min.h });
        next.w = sized.w;
        next.h = sized.h;
      } else {
        if (g.part === "corner" || g.part === "right") next.w = Math.max(minW, r0.w + wdx);
        if (g.part === "corner" || g.part === "bottom") next.h = Math.max(min.h, r0.h + wdy);
      }
      if (item.kind === "pdf") {
        const capped = clampPdfCard(next);
        if (g.part === "corner" || g.part === "right") next.w = Math.max(min.w, capped.w);
        if (g.part === "corner" || g.part === "bottom") next.h = Math.max(min.h, capped.h);
      }
      g.rect = next;
      call("previewRects", [next]);
    }
  };

  const onPointerUp = (ev) => {
    dropFinger(ev);
    if (state.gesture?.kind === "pinch") {
      if (fingers.size >= 2) return;
      end();
      return;
    }
    const g = state.gesture;
    if (!g) return;
    const b = board();
    const r = rects();
    switch (g.kind) {
      case "pan":
        if (!g.moved && g.clearOnClick && !clickCanvasCard(g)) clearSelection();
        break;
      case "label": {
        if (!g.moved && g.edge) {
          const edge = b?.edges.get(g.edge);
          const end = edge && edge.homeFrom?.cardUid && !b.items.has(edge.from) ? "from"
            : edge && edge.homeTo?.cardUid && !b.items.has(edge.to) ? "to"
            : null;
          // Fix L3 F-L3-2: wait out the double-click window. A second press or the dblclick (label edit) cancels it.
          if (end) {
            cancelOpen();
            const edgeUid = g.edge;
            openTimer = setTimeout(() => { openTimer = null; call("revealBlockEnd", edgeUid, end); }, OPEN_DELAY_MS);
          }
        }
        break;
      }
      case "marquee":
      case "lasso":
        if (!g.moved && g.canvasUid && clickCanvasCard(g)) break;
        if (!g.moved && !g.shift) clearSelection();
        break;
      case "section-draw": {
        const d = DEFAULT_SIZES.section;
        const rect = g.moved && g.rect
          ? g.rect
          : { x: g.start.x - d.w / 2, y: g.start.y - d.h / 2, w: d.w, h: d.h };
        end();
        Promise.resolve(call("createSection", { rect })).then((uid) => { if (uid) selectItems([uid]); }).catch(() => {});
        afterToolUse();
        return;
      }
      case "board-draw": {
        const d = DEFAULT_BOARD_CARD;
        const rect = g.moved && g.rect
          ? g.rect
          : { x: g.start.x - d.w / 2, y: g.start.y - d.h / 2, w: d.w, h: d.h };
        end();
        Promise.resolve(call("createBoard", { rect })).then((uid) => { if (uid) selectItems([uid]); }).catch(() => {});
        afterToolUse();
        return;
      }
      case "place": {
        if (g.moved && g.tool === "shape" && g.rect) {
          const r = { ...g.rect, w: Math.max(SHAPE_MIN.w, g.rect.w), h: Math.max(SHAPE_MIN.h, g.rect.h) };
          end();
          Promise.resolve(call("createText", { x: r.x, y: r.y, w: r.w, h: r.h, shape: "rectangle" }))
            .then((uid) => { if (uid) { selectItems([uid]); call("enterEdit", uid); } }).catch(() => {});
          afterToolUse();
          return;
        }
        if (!g.moved || g.tool === "shape" || g.tool === "mindmap") {
          let p;
          if (g.tool === "sticky") {
            p = call("createText", { x: g.start.x - STICKY_SIZE.w / 2, y: g.start.y - STICKY_SIZE.h / 2, w: STICKY_SIZE.w, h: STICKY_SIZE.h, look: "sticky" });
          } else if (g.tool === "shape") {
            const d = call("placeSize", "shape") || SHAPE_PLACE;
            p = call("createText", { x: g.start.x - d.w / 2, y: g.start.y - d.h / 2, w: d.w, h: d.h, shape: "rectangle" });
          } else if (g.tool === "mindmap") {
            // S1-b: the map's root lands centred on the click (a drag places it at the drag's centre).
            const at = g.rect ? { x: g.rect.x + g.rect.w / 2, y: g.rect.y + g.rect.h / 2 } : g.start;
            p = call("createMindMapAt", { point: at });
          } else if (g.tool === "table") {
            const d = TABLE_SIZE;
            p = call("createTable", { x: g.start.x - d.w / 2, y: g.start.y - d.h / 2, w: d.w, h: d.h });
          } else {
            const d = DEFAULT_SIZES[g.tool === "task" ? "card" : g.tool];
            const at = { x: g.start.x - d.w / 2, y: g.start.y - d.h / 2 };
            p = g.tool === "text" ? call("createText", at) : g.tool === "task" ? call("createTask", at) : call("createCard", at);
          }
          const placed = g.tool;
          end();
          Promise.resolve(p).then((uid) => { if (uid) { selectItems([uid]); if (placed !== "table") call("enterEdit", uid); } }).catch(() => {});
          afterToolUse();
          return;
        }
        break;
      }
      case "move":
        if (g.moved && g.lockedBlocked) break;
        if (g.moved && g.dup && g.outline) {
          g.outline = false;
          call("outlineDragDrop", { uids: g.uids, client: ev.client || null, shift: Boolean(ev.shift) });
        } else if (g.moved && g.dup) {
          call("duplicateItems", g.uids, { dx: g.dx || 0, dy: g.dy || 0, asRef: Boolean(g.asRef) });
        } else if (g.moved && g.chute) {
          // DC: the held cards go back where they started; the chute moves them into its section in one step.
          call("previewMove", g.uids, 0, 0);
          call("sendToChute", g.chute, g.uids);
        } else if (g.moved && g.drop) {
          call("moveIntoBoard", g.uids, g.drop, g.dx || 0, g.dy || 0);
        } else if (g.moved && g.rowDrop && !ev.shift) {
          // PXD-5: the held cards go back where they started; their refs land under the row.
          call("previewMove", g.uids, 0, 0);
          call("refIntoRow", g.uids, g.rowDrop.card, g.rowDrop.row);
        } else if (g.moved && g.day && !ev.shift) {
          call("rescheduleTasks", g.uids, g.day);
          if (g.uids.length) call("commitMove", g.uids, g.dx || 0, g.dy || 0);
        } else if (g.moved) {
          if (g.uids.length) call("commitMove", g.uids, g.dx || 0, g.dy || 0);
        } else if (g.deferred) {
          selectItems([g.target]);
        }
        if (!g.moved && g.chuteTap && !ev.shift && !ev.alt && !ev.meta && !ev.ctrl) {
          // DC: a click on a chute goes to its section (or removes a broken one); it never edits.
          call("chuteClick", g.target, { remove: Boolean(g.chuteRemove) });
        } else if (!g.moved && !g.dup && !ev.alt && g.pageHeader && !ev.meta && !ev.ctrl && g.target) {
          // PG-2: click opens the page in the main window, Shift-click in the right sidebar.
          const sidebar = Boolean(ev.shift);
          const target = g.target;
          cancelOpen();
          openTimer = setTimeout(() => { openTimer = null; call("openPage", target, { sidebar }); }, OPEN_DELAY_MS);
        } else if (!g.moved && !g.dup && g.pageRow && !ev.shift && !ev.alt && !ev.meta && !ev.ctrl && editingUid() !== g.target) {
          // PG-3: a click on a page card row edits that block.
          call("enterEdit", g.target, ev.client ? { row: g.pageRow, client: ev.client } : { row: g.pageRow });
        } else if (tapEditsCard({
          item: b?.items.get(g.target), text: g.text, wasOnly: g.wasOnly, oneClick: !g.wasOnly && call("oneClickEdit") === true,
          moved: g.moved, dup: g.dup, multi: g.multi, deferred: g.deferred, pageHeader: g.pageHeader, pageRow: g.pageRow,
          shift: ev.shift, alt: ev.alt, meta: ev.meta, ctrl: ev.ctrl, editing: editingUid() === g.target, tool: state.tool,
        })) {
          // E2: called inside the release, so the editor reads this event's point and puts the caret under it.
          call("enterEdit", g.target, ev.client ? { client: ev.client } : undefined);
        }
        break;
      case "resize":
        if (g.moved && g.rect) {
          const item = b?.items.get(g.uid);
          let commit = g.rect;
          if (item && g.part === "corner" && g.imageAspect) {
            const min = MIN_SIZES[item.type] || MIN_SIZES.card;
            const snapped = snapImageRect(g.rect, g.imageAspect, { minW: IMAGE_CARD_MIN_W, minH: min.h });
            if (snapped) commit = { ...g.rect, w: snapped.w, h: snapped.h };
          }
          if (item && g.part !== "bottom" && item.fixedH !== true) {
            const fitH = call("tableFitHeightOf", g.uid, commit.w) ?? call("highlightFitHeightOf", g.uid, commit.w);
            if (Number.isFinite(fitH) && fitH > 0) commit = { ...commit, h: fitH, keepAutoH: true };
          } else if (item && g.part === "bottom" && (call("tableFitHeightOf", g.uid, commit.w) != null || call("highlightFitHeightOf", g.uid, commit.w) != null)) {
            commit = { ...commit, pinH: true };
          }
          call("commitRects", [commit]);
        }
        break;
      case "edge-end": {
        const hr = hitRects();
        const dom = ev.target || {};
        const aimed = (dom.kind === "label" || dom.kind === "edge") && dom.uid && dom.uid !== g.edge ? b?.edges.get(dom.uid) : null;
        const aimedOk = Boolean(aimed && edgeMayTarget(aimed, b.edges));
        const hit = !aimedOk && b && hr ? hitTest(b, ev.world, hr, { sectionInterior: true }) : null;
        const bt = hit && hit.uid !== g.other ? blockTargetFor(ev, hit.uid) : null;
        end();
        const edge = b?.edges.get(g.edge);
        if (g.moved && edge && aimedOk) {
          const key = g.end === "from" ? "from" : "to";
          const blockKey = g.end === "from" ? "fromBlock" : "toBlock";
          call("updateEdge", g.edge, { [key]: aimed.uid, [blockKey]: undefined });
          afterToolUse();
          return;
        }
        if (g.moved && edge && hit && hit.uid !== g.other) {
          const key = g.end === "from" ? "from" : "to";
          const blockKey = g.end === "from" ? "fromBlock" : "toBlock";
          // Margin notes BE-4: a start dropped on words snaps to their row (or the card); an end keeps the words.
          const nextBlock = (bt?.span && key === "from" ? bt.spanRow : bt?.row) || undefined;
          const nextQuote = key === "to" && bt?.span ? bt.quote : "";
          const sameCard = hit.uid === edge[key];
          if (!sameCard || (edge[blockKey] ?? "") !== (nextBlock ?? "") || (key === "to" && (edge.toQuote ?? "") !== nextQuote)) {
            const next = { from: edge.from, to: edge.to, fromBlock: edge.fromBlock, toBlock: edge.toBlock, [key]: hit.uid, [blockKey]: nextBlock };
            if (!sameEdge(b, next.from, next.to, next.fromBlock, next.toBlock, key === "to" ? nextQuote : edge.toQuote)) {
              const patch = { [blockKey]: nextBlock };
              if (key === "to" && (nextQuote || edge.toQuote)) patch.toQuote = nextQuote;
              if (!sameCard) { patch[key] = hit.uid; patch[key === "from" ? "fromSide" : "toSide"] = nearestSide(hr.get(hit.uid), ev.world); }
              call("updateEdge", g.edge, patch);
            }
          }
        }
        afterToolUse();
        return;
      }
      case "region-start": {
        const made = g.moved
          ? (regionMode() === "pen"
            ? regionPolyFrac(g.imageRect, g.points || [])
            : boxRegion(g.imageRect, g.start, ev.world))
          : null;
        end();
        const regionUid = made ? call("addRegionOn", { uid: g.uid, frac: made.frac, poly: made.poly }) : null;
        if (!regionUid) return;
        // The arrow now follows the pointer from the new region; the next click ends it.
        beginConnect(g.uid, nearestSide(r.get(g.uid), ev.world), ev.world, regionUid, { sticky: true, moved: true });
        return;
      }
      case "region-end": {
        // A release with no press of ours: the press landed on chrome, which kept it. That cancels.
        if (g.phase !== "box") { onPointerCancel(); return; }
        const made = regionMode() === "pen"
          ? regionPolyFrac(g.imageRect, g.points || [])
          : boxRegion(g.imageRect, g.boxStart, ev.world);
        if (!made) {
          // Too small to be a region: keep the end pinned and wait for a real one.
          g.phase = "wait";
          g.points = null;
          call("showMarquee", null);
          call("showRegionPen", null);
          call("connectHint", regionHint(), ev.screen);
          return;
        }
        end();
        const spec = { from: g.from, to: g.to, frac: made.frac, poly: made.poly, fromSide: g.fromSide, toSide: g.toSide };
        Promise.resolve(call("addRegionEndpoint", g.fromBlock ? { ...spec, fromBlock: g.fromBlock } : spec))
          .then((uid) => { if (uid) selectEdge(uid); }).catch(() => {});
        afterToolUse();
        return;
      }
      case "connect": {
        if (g.sticky && !g.pressed) { onPointerCancel(); return; }
        const hr = hitRects();
        const hit = b && hr ? hitTest(b, ev.world, hr, { sectionInterior: true }) : null;
        const dom = ev.target || {};
        const aimed = (dom.kind === "label" || dom.kind === "edge") && dom.uid && dom.uid !== g.from ? b?.edges.get(dom.uid) : null;
        const aimedOk = Boolean(aimed && edgeMayTarget(aimed, b.edges));
        const bt = !aimedOk && hit && hit.uid !== g.from ? blockTargetFor(ev, hit.uid) : null;
        const drop = !aimedOk && !bt?.row
          ? call("regionDrop", { from: g.from, client: ev.client })
          : null;
        const fromBlock = g.fromBlock || undefined;
        const withFrom = (payload) => (fromBlock ? { ...payload, fromBlock } : payload);
        if (drop?.image && ev.alt && drop.imageRect && ev.world) {
          // Option on release: the end stays pinned here and the next drag on the picture boxes the region.
          const pin = { x: ev.world.x, y: ev.world.y };
          state.gesture = {
            kind: "region-end", phase: "wait", moved: true, from: g.from, fromSide: g.fromSide, fromBlock,
            to: drop.to, toSide: nearestSide(hr?.get(drop.to), pin), imageRect: drop.imageRect, pin,
          };
          call("clearBlockTarget");
          call("connectHint", regionHint(), ev.screen);
          const spec = { from: g.from, fromSide: g.fromSide, point: pin };
          if (fromBlock) spec.fromBlock = fromBlock;
          call("showTempWire", spec);
          return;
        }
        end();
        if (aimedOk) {
          const existing = sameEdge(b, g.from, aimed.uid, fromBlock, undefined);
          if (existing) selectEdge(existing.uid);
          else {
            Promise.resolve(call("addEdge", withFrom({ from: g.from, to: aimed.uid, fromSide: g.fromSide, toSide: "auto" })))
              .then((uid) => { if (uid) selectEdge(uid); }).catch(() => {});
          }
          afterToolUse();
          return;
        }
        const toUid = drop?.reuse ? drop.to : hit?.uid;
        const toBlock = drop?.reuse ? drop.toBlock : (bt?.row || undefined);
        const toQuote = !drop?.reuse && bt?.span ? bt.quote || "" : "";
        if (toUid && toUid === g.from) {
          selectItems([g.from]);
        } else if (toUid) {
          const existing = sameEdge(b, g.from, toUid, fromBlock, toBlock, toQuote);
          if (existing) {
            selectEdge(existing.uid);
          } else {
            const toSide = nearestSide(hr.get(toUid), ev.world);
            const payload = withFrom({ from: g.from, to: toUid, fromSide: g.fromSide, toSide });
            if (toBlock) payload.toBlock = toBlock;
            if (toBlock && toQuote) payload.toQuote = toQuote;
            Promise.resolve(call("addEdge", payload))
              .then((uid) => { if (uid) selectEdge(uid); }).catch(() => {});
          }
        } else if (g.moved) {
          const d = DEFAULT_SIZES.card;
          const at = { x: ev.world.x, y: ev.world.y - d.h / 2 };
          Promise.resolve(call("createCard", at)).then(async (uid) => {
            if (!uid) return;
            await call("addEdge", withFrom({ from: g.from, to: uid, fromSide: g.fromSide, toSide: "auto" }));
            selectItems([uid]);
            call("enterEdit", uid);
          }).catch(() => {});
        }
        afterToolUse();
        return;
      }
      default:
        break;
    }
    end();
  };

  const onPointerCancel = (ev) => {
    if (ev?.pointerId != null) fingers.delete(ev.pointerId);
    else fingers.clear();
    if (state.gesture?.kind === "pinch" && fingers.size >= 2) return;
    if (!state.gesture) return;
    const g = state.gesture;
    if (g.kind === "move" && !g.dup && g.uids.length) call("previewMove", g.uids, 0, 0);
    if (g.kind === "resize") call("previewRects", []);
    end();
  };

  const onDblClick = (ev) => {
    const t = ev.target || { kind: "empty" };
    if (t.kind === "chrome") return;
    cancelOpen();
    const b = board();
    if (t.kind === "item" && t.uid && t.region && t.row) {
      selectRegion(t.uid, t.row);
      call("editRegionCaption", { card: t.uid, region: t.row });
      return;
    }
    if (t.kind === "item" && t.uid) {
      const item = b?.items.get(t.uid);
      if (!item) return;
      if (item.kind === "page" && t.part === "header") { selectItems([t.uid]); call("renamePage", t.uid); return; }
      if (item.kind === "board" || call("isBoardCard", t.uid)) call("openBoard", t.uid);
      else if (editingUid() !== t.uid) { selectItems([t.uid]); call("enterEdit", t.uid); }
      return;
    }
    if (t.kind === "grip") {
      if (t.uid && b?.items.has(t.uid)) {
        if (isLocked(t.uid)) { call("toast", { message: LOCKED_TOAST }); return; }
        if (!isPinned(t.uid)) {
          if (t.part === "bottom") call(b.items.get(t.uid).type === "section" ? "fitSection" : "fitHeight", t.uid);
          else if (t.part === "corner" || !t.part) call("resetSize", [t.uid]);
        }
      }
      return;
    }
    // The bottom connection port sits on the middle of the bottom grip, so the natural double-click target
    // (the middle of the bottom edge) lands on it: it means the same as the grip beside it.
    if (t.kind === "port" && t.side === "bottom") {
      if (t.uid && b?.items.has(t.uid)) {
        if (isLocked(t.uid)) { call("toast", { message: LOCKED_TOAST }); return; }
        if (!isPinned(t.uid)) call(b.items.get(t.uid).type === "section" ? "fitSection" : "fitHeight", t.uid);
      }
      return;
    }
    if (t.kind === "section-title" && t.uid) { selectItems([t.uid]); call("renameSection", t.uid); return; }
    if ((t.kind === "label" || t.kind === "edge") && t.uid) {
      // Fix R4: an open card edit closes first, so the label pill never opens over a live editor.
      if (editingUid()) call("exitEdit");
      selectEdge(t.uid);
      call("editLabel", t.uid);
      return;
    }
    if (t.kind === "section-border" || t.kind === "port" || t.kind === "link") return;
    if (state.tool !== "select") return;
    const d = DEFAULT_SIZES.card;
    Promise.resolve(call("createCard", { x: ev.world.x - d.w / 2, y: ev.world.y - d.h / 2 }))
      .then((uid) => { if (uid) { selectItems([uid]); call("enterEdit", uid); } }).catch(() => {});
  };

  const onContextMenu = (ev) => {
    const t = ev.target || { kind: "empty" };
    if (t.kind === "chrome") return false;
    const b = board();
    const editing = editingUid();
    if (editing && t.kind === "item" && t.uid === editing && t.part !== "header") return false; // editor keeps its native menu
    let kind = "canvas";
    let uid = null;
    if ((t.kind === "item" || t.kind === "section-title" || t.kind === "section-border") && t.uid && b?.items.has(t.uid)) {
      const item = b.items.get(t.uid);
      uid = t.uid;
      if (editing && editing !== uid) call("exitEdit");
      if (state.selection.has(uid) && state.selection.size > 1) kind = "multi";
      else {
        if (!state.selection.has(uid) || state.edge || state.link) selectItems([uid]);
        kind = item.type === "section" ? "section" : item.type === "text" ? "text" : "card";
      }
    } else if ((t.kind === "edge" || t.kind === "label") && t.uid) {
      kind = "edge";
      uid = t.uid;
      if (state.edge !== uid) selectEdge(uid);
    } else if (t.kind === "link" && (t.key || t.uid)) {
      kind = "link";
      uid = t.key || t.uid;
      if (state.link !== uid) selectLink(uid);
    }
    call("openMenu", { kind, uid, screen: ev.screen, world: ev.world, selection: [...state.selection] });
    return true;
  };

  // A burst of zoom wheel ticks is one lightweight gesture: the board pauses content work and skips the
  // per-tick restyle, then resumes once the wheel goes quiet. moved:false keeps the next click alive.
  let wheelTimer = null;
  let wheelZooming = false;
  const endWheelZoom = () => {
    if (wheelTimer) { clearTimeout(wheelTimer); wheelTimer = null; }
    if (!wheelZooming) return;
    wheelZooming = false;
    call("setGesturing", false, { moved: false });
  };
  const armWheelZoom = () => {
    if (!wheelZooming) {
      if (state.gesture) return;
      wheelZooming = true;
      call("setGesturing", true, { wheelZoom: true });
    }
    if (wheelTimer) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelTimer = null; endWheelZoom(); }, WHEEL_ZOOM_IDLE_MS);
  };

  const onWheel = (ev) => {
    const t = ev.target || { kind: "empty" };
    if (t.kind === "chrome") return false;
    const editing = editingUid();
    if (editing && t.kind === "item" && t.uid === editing) return false; // editor scrolls itself
    const v = vp();
    const pinch = Boolean(ev.ctrl || ev.meta);
    const wheelMode = setting("wheel", "pan");
    if (pinch || wheelMode === "zoom") {
      const factor = Math.exp(-(ev.deltaY || 0) * (pinch ? 0.01 : 0.002));
      armWheelZoom();
      call("setViewport", zoomAt(v, ev.screen, factor));
    } else {
      call("setViewport", { x: v.x - (ev.deltaX || 0), y: v.y - (ev.deltaY || 0), zoom: v.zoom });
    }
    return true;
  };

  // ------------------------------------------------------------------ keyboard
  // N3: keyboard zoom keeps the selection's centre under the same screen point when it is in view; else the view
  // centre, as before. Wheel and pinch stay anchored on the pointer; the rail buttons on the view centre.
  const keyZoomAnchor = (v, s) => {
    if (state.selection.size) {
      const r = call("rects");
      const box = r?.get ? boundsOf([...state.selection].map((uid) => r.get(uid)).filter(Boolean)) : null;
      const at = selectionZoomAnchor(v, s, box);
      if (at) return at;
    }
    return { x: s.width / 2, y: s.height / 2 };
  };
  const zoomBy = (factor) => {
    const s = call("size") || { width: 0, height: 0 };
    const v = vp();
    call("animateViewport", zoomAt(v, keyZoomAnchor(v, s), factor));
  };
  const zoomTo = (z) => {
    const s = call("size") || { width: 0, height: 0 };
    const v = vp();
    call("animateViewport", zoomAt(v, keyZoomAnchor(v, s), z / (v.zoom || 1)));
  };

  // PXD-21: the toast's Undo reverts this delete only (the view's changeUndo); a plain Cmd+Z without a view.
  // `after` is the undo seq taken before a delete that is still queued when its toast shows.
  const undoAction = (after) => call("changeUndo", after) || { label: "Undo", run: () => call("undo") };

  const deleteSelection = (withContents) => {
    if (state.region?.uid) {
      if (isBoardLocked(board())) { call("toast", { message: LOCKED_TOAST }); return true; }
      const uid = state.region.uid;
      selectItems([]);
      const after = call("undoSeq");
      call("deleteRegion", uid);
      call("toast", { message: "Region deleted", action: undoAction(after) });
      return true;
    }
    if (state.edge) {
      if (isBoardLocked(board())) { call("toast", { message: LOCKED_TOAST }); return true; }
      const uid = state.edge;
      selectItems([]);
      const after = call("undoSeq");
      call("deleteEdges", [uid]);
      call("toast", { message: "Connection deleted", action: undoAction(after) });
      return true;
    }
    if (!state.selection.size) return false;
    const b = board();
    const all = [...state.selection];
    const hasLocked = isBoardLocked(b) || all.some((u) => isLocked(u) || (Boolean(withContents) && Boolean(b) && [...descendantsOf(b, u)].some(isLocked)));
    if (hasLocked) {
      call("toast", { message: LOCKED_TOAST });
      return true;
    }
    const blocked = (u) => isPinned(u) || (Boolean(withContents) && Boolean(b) && [...descendantsOf(b, u)].some(isPinned));
    const uids = all.filter((u) => !blocked(u));
    const kept = all.filter(blocked);
    if (kept.length) call("toast", { message: "Pinned items were not deleted. Unpin first." });
    if (!uids.length) return true;
    selectItems(kept);
    // The region-count dialog can cancel the delete (null): the toast follows the delete, not the keypress.
    const after = call("undoSeq");
    Promise.resolve(call("deleteItems", uids, { withContents: Boolean(withContents) })).then((done) => {
      if (done === null) return;
      call("toast", { message: "Deleted", action: undoAction(after) });
    }, () => {});
    return true;
  };

  const lastSelected = () => {
    let last = null;
    for (const u of state.selection) last = u;
    return last;
  };
  const selectNearest = (dir, add) => {
    const b = board();
    const r = hitRects();
    const from = lastSelected();
    if (!b || !r || !from || !b.items.has(from)) return;
    const parent = b.items.get(from).parentUid;
    const candidates = [];
    for (const [uid, item] of b.items) {
      if (uid !== from && !r.get(uid)) continue;
      if (item.parentUid === parent && (uid === from || !state.selection.has(uid))) candidates.push(uid);
    }
    const next = nearestInDirection(r, from, dir, { candidates });
    if (!next) return;
    selectItems(add ? [...state.selection, next] : [next]);
  };
  const selectOutline = (back) => {
    const b = board();
    if (!b) return false;
    const order = outlineOrder(b);
    if (!order.length) return false;
    const from = lastSelected();
    const i = from ? order.indexOf(from) : -1;
    let next;
    if (i < 0) next = back ? order[order.length - 1] : order[0];
    else next = order[(i + (back ? order.length - 1 : 1)) % order.length];
    selectItems([next]);
    return true;
  };

  const escape = () => {
    if (state.gesture) {
      const making = ["place", "section-draw", "board-draw"].includes(state.gesture.kind);
      onPointerCancel();
      if (making) setTool("select");
      return true;
    }
    if (call("closeQuickLook")) return true;
    if (call("closeOverlay")) return true;
    if (call("exitPresent")) return true;
    if (isEditing()) { call("exitEdit"); return true; }
    if (call("exitFocus")) return true;
    // A one-shot create tool goes first: its ghost is the thing on screen. A locked tool waits behind the selection.
    // Q3: Connect and Hand count too; before, Escape with one armed fell through to leaving the board or fullscreen.
    if (!state.locked && state.tool !== "select") { setTool("select", false); return true; }
    if (clearSelection()) return true;
    if (state.locked) { setTool("select", false); return true; }
    if (call("popBoard")) return true;
    // BUG-6: the Escape that just closed Search, a popover or an overlay never also leaves fullscreen.
    if (call("overlayEscapeRecent")) return true;
    if (call("isFullscreen")) { call("setFullscreen", false); return true; }
    return false;
  };

  const runShortcut = (row, ev) => {
    const key = ev.key || "";
    const b = board();
    switch (row.action) {
      case "tool": setTool(row.tool); return true;
      case "space":
        if (!state.space) { state.space = true; call("setSpace", true); }
        return true;
      case "escape": return escape();
      case "presentNext": call("presentNext"); return true;
      case "presentPrev": call("presentPrev"); return true;
      case "selectAll": if (b) selectItems([...b.items.keys()]); return true;
      case "wrap": if (state.selection.size) call("wrapInSection", [...state.selection]); return true;
      case "duplicate":
        if (!state.selection.size) return false;
        call("duplicateItems", [...state.selection], { dx: 24, dy: 24, asRef: false });
        return true;
      case "fold": call("foldSelection"); return true;
      case "undo": call("undo"); return true;
      case "redo": call("redo"); return true;
      case "search": call("openSearch"); return true;
      case "zoomIn": zoomBy(1.2); return true;
      case "zoomOut": zoomBy(1 / 1.2); return true;
      case "back": call("historyBack"); return true;
      case "forward": call("historyForward"); return true;
      case "fitAll": call("fitAll"); return true;
      case "fitSelection": if (state.selection.size) call("fitSelection", [...state.selection]); return true;
      case "zoomReset": zoomTo(1); return true;
      case "delete": return deleteSelection(ev.shift);
      case "renamePage": {
        if (state.selection.size !== 1) return false;
        const uid = [...state.selection][0];
        const item = b?.items.get(uid);
        if (item?.kind !== "page") return false;
        call("renamePage", uid);
        return true;
      }
      case "enter": {
        if (state.selection.size !== 1) return false;
        const uid = [...state.selection][0];
        const item = b?.items.get(uid);
        if (item?.kind === "board" || (item && call("isBoardCard", uid))) call("openBoard", uid);
        else if (item?.type === "section") call("renameSection", uid);
        else call("enterEdit", uid);
        return true;
      }
      case "nearest": {
        if (!state.selection.size) return false;
        const dir = key === "ArrowLeft" ? "left" : key === "ArrowRight" ? "right" : key === "ArrowUp" ? "up" : key === "ArrowDown" ? "down" : null;
        if (dir) selectNearest(dir, ev.shift);
        return true;
      }
      case "nudge": {
        if (!state.selection.size) return false;
        if (isBoardLocked(b) || [...state.selection].some((u) => isLocked(u))) {
          call("toast", { message: LOCKED_TOAST });
          return true;
        }
        const step = ev.shift ? 10 : 1;
        const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
        const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
        const uids = movingSet();
        if (!uids.length) return true;
        if (ev.repeat !== true) {
          flushNudge();
          call("commitMove", uids, dx, dy);
          return true;
        }
        // A repeat: keep the sum, show it, and write it once.
        const same = state.nudge && state.nudge.uids.length === uids.length && state.nudge.uids.every((u, i) => u === uids[i]);
        if (!same) flushNudge();
        if (!state.nudge) state.nudge = { uids, dx: 0, dy: 0, timer: null };
        state.nudge.dx += dx;
        state.nudge.dy += dy;
        call("previewMove", uids, state.nudge.dx, state.nudge.dy);
        if (state.nudge.timer != null) clearTimeout(state.nudge.timer);
        state.nudge.timer = setTimeout(flushNudge, NUDGE_IDLE_MS);
        return true;
      }
      case "outline": return ev.tabOwned === false ? false : selectOutline(ev.shift);
      case "links": call("cycleLinks"); return true;
      case "info": call("openInfo"); return true;
      case "focus": call("toggleFocus"); return true;
      case "quickLook": call("quickLook"); return true;
      case "present": call("present"); return true;
      case "saveView": call("saveView"); return true;
      case "memoryLane": call("memoryLane"); return true;
      case "help": call("toggleShortcuts"); return true;
      case "boardTab":
        // Out of range is a no-op inside selectBoardTab. The key is still taken so it does not change boards.
        call("selectBoardTab", row.tab);
        return true;
      case "expand": {
        if (state.selection.size !== 1) return false;
        const uid = lastSelected();
        const item = b?.items.get(uid);
        if (!item || item.type !== "card" || item.kind === "board") return false;
        call("expandOutline", uid);
        return true;
      }
      default: return false;
    }
  };

  const onKeyDown = (ev) => {
    const key = ev.key || "";
    const mod = Boolean(ev.meta || ev.ctrl);
    if (!ev.inputFocused && (key === "p" || key === "P") && !mod && !ev.alt && !ev.shift && regionDrawing()) {
      toggleRegionDraw();
      return true;
    }
    if (ev.inputFocused) {
      // Roam editor / input owns the keyboard. Only Esc leaves edit mode, and only when
      // Roam's autocomplete is closed.
      if (key === "Escape" && isEditing() && !call("autocompleteOpen")) { call("exitEdit"); return true; }
      return false;
    }
    if (call("presentActive") && !mod && !ev.alt) {
      const present = findShortcut(ev, "present");
      if (present) return runShortcut(present, ev);
    }
    const always = findShortcut(ev, "always");
    if (always) return runShortcut(always, ev);
    if (setting("enable-shortcuts", true) === false) return false;
    const row = findShortcut(ev, "normal", settings);
    if (!row) return false;
    return runShortcut(row, ev);
  };

  const onKeyUp = (ev) => {
    if (ARROW_KEYS.has(ev.key)) flushNudge();
    if (ev.code === "Space" || ev.key === " ") {
      if (state.space) { state.space = false; call("setSpace", false); }
      return true;
    }
    return false;
  };

  const handle = (ev) => {
    // Anything but the arrows that keep a nudge going writes it first, so undo, selection and drags see it.
    if (state.nudge && ev?.type !== "keyup" && ev?.type !== "pointermove" && !(ev?.type === "keydown" && ARROW_KEYS.has(ev.key))) flushNudge();
    switch (ev?.type) {
      case "pointerdown": return onPointerDown(ev);
      case "pointermove": return onPointerMove(ev);
      case "pointerup": return onPointerUp(ev);
      case "pointercancel": return onPointerCancel(ev);
      case "dblclick": return onDblClick(ev);
      case "contextmenu": return onContextMenu(ev);
      case "wheel": return onWheel(ev);
      case "keydown": return onKeyDown(ev);
      case "keyup": return onKeyUp(ev);
      default: return undefined;
    }
  };

  return {
    handle,
    setTool,
    getTool: () => state.tool,
    isLocked: () => state.locked,
    select: selectItems,
    selectEdge,
    selectLink,
    selectRegion,
    clearSelection,
    getSelection: () => ({ items: [...state.selection], edge: state.edge, link: state.link, region: state.region || null }),
    deleteSelection,
    escape,
    startRowConnect,
    isGesturing: () => Boolean(state.gesture),
    gestureKind: () => state.gesture?.kind ?? null,
    gestureMoved: () => Boolean(state.gesture?.moved),
    // E1: the items the running gesture moves or resizes (a late settle must not snap them).
    gestureUids: () => {
      const g = state.gesture;
      if (!g) return [];
      if (Array.isArray(g.uids)) return [...g.uids];
      if (g.uids instanceof Set) return [...g.uids];
      return g.uid ? [g.uid] : [];
    },
    // Writes a held-arrow nudge now: undo, redo and commands that do not come through handle() call it first.
    flush: flushNudge,
    cancel: () => { flushNudge(); cancelOpen(); endWheelZoom(); onPointerCancel(); },
    // Model changed under us: drop selection entries that no longer exist.
    reconcile() {
      const b = board();
      if (!b) return;
      let changed = false;
      for (const u of [...state.selection]) if (!b.items.has(u)) { state.selection.delete(u); changed = true; }
      if (state.edge && !b.edges.has(state.edge)) { state.edge = null; changed = true; }
      if (changed) emitSelection();
    },
  };
}
