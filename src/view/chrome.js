// Screen-space chrome: toolbar (spec 3.5), context bar (spec 3.4), toast, board search,
// minimap, version badge, sync dot. Everything lives inside .pxd-root; no portals.

import { PALETTE, FONT_SIZES, BOARD_PATTERNS, DOCK_POSITIONS } from "../model/schema.js";
import { createShapeGallery } from "./shape-gallery.js";
import { changelogEntry } from "../model/changelog.js";
import { changelogText } from "../changelog-text.js";
import { buildColorPicker } from "./color-picker.js";
import { chooseBesideRoom, leftDockClearance, placeNearAnchor } from "./avoid.js";
import { EDGE_BAR_MAX, avoidDock, avoidObstacles, dockOverflow, placeBarClear, placeOptionsFlyout, readerLimit } from "../model/card-face.js";
import { tipIdForClass } from "./tooltip-text.js";
import { CANVAS_GEN } from "../model/boardsnap.js";
import { notedSpeedFlags } from "../settings.js";
import { renderEndpointPicker } from "./edge-endpoints.js";
import { buildCrumbModel, crumbColorVar } from "../model/crumbs.js";
import { drawBoardPreview, previewTheme } from "./board-preview-canvas.js";
import { liftClearOfCovers } from "./toast-clear.js";

const CTX_GAP = 12;
// A card's connect port reaches 6 px past its edge and the bar's hover bridge 14 px past the bar, so a bar above a
// card leaves this much more room: pressing the top port never lands on the bar.
const CTX_PORT_CLEAR = 12;
// Bottom ports sit 11px (standard/table) or 13px (page) past the card bottom (+6px radius = 17/19px), so a bar
// placed below leaves enough room for the port plus the 4px ::before hover bridge without overlapping the port.
const CTX_BOTTOM_PORT_CLEAR = 16;
// What a card covers for the arrow bar: its ports (6 px) and the bar's bridges (14 px above and below, 8 px aside).
const PORT_REACH = { x: 14, y: 20 };
const CTX_EDGE_CLEARANCE = 28;
const CTX_MARGIN = 8;
const TOAST_MS = 6000;
const MINIMAP_W = 180;
const MINIMAP_H = 120;
const LINK_MODES = ["off", "attributes", "all"];
const LINK_LABELS = { off: "Links: Off", attributes: "Links: Attributes", all: "Links: All" };
const LINK_ICONS = { off: "disable", attributes: "inheritance", all: "graph" };

const TOOL_LIST = [
  ["select", "Select", "V", "select"],
  ["hand", "Hand", "H", "hand"],
  ["card", "Card", "N", "new-object"],
  ["text", "Text", "T", "new-text-box"],
  ["section", "Section", "G", "widget"],
  ["board", "Board", "W", "grid-view"],
  ["connect", "Connect", "C", "flows"],
];

const PALETTE_LIST = [
  ["select", "Select", "V", "select"],
  ["hand", "Hand", "H", "hand"],
  ["card", "Card", "N", "new-object"],
  ["text", "Text", "T", "new-text-box"],
  ["task", "Task", "K", "tick-circle"],
  ["sticky", "Sticky", "S", "annotation"],
  ["shape", "Shape", "R", "square"],
  ["mindmap", "Mind map", "O", "diagram-tree"],
  ["section", "Section", "G", "widget"],
  ["board", "Board", "W", "grid-view"],
  ["table", "Table", "B", "th-list"],
  ["connect", "Connect", "C", "flows"],
  ["pen", "Pen", "D", "draw"],
];

const PALETTE_META = new Map(PALETTE_LIST.map(([id, label, key, icon]) => [id, { label, key, icon }]));
const LAYOUTS = ["split", "classic", "dock-only"];
const DOCK_STYLES = ["pill", "strip"];
const DOCK_GROUPS = [["select", "hand"], ["card", "task", "text", "sticky", "shape", "mindmap", "section", "board", "table"], ["connect", "pen"]];
const SWATCH_TOOLS = new Set(["card", "sticky", "section"]);
const REVEAL_PX = 48;
const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1);

const MAX_CRUMBS = 4;
const POPOVER_GAP = 6;
const PATTERN_LABELS = { dots: "Dots", lines: "Lines", cross: "Cross", grid: "Grid", plain: "Plain" };
const NOTE_KINDS = ["note", "block", "page"];

export function createChrome({ doc = globalThis.document, root, version = "", settings, timers, on = {}, crumbs = [], hostPage = null, board = null } = {}) {
  const setting = (k) => (typeof settings?.get === "function" ? settings.get(k) : settings?.[k]);
  const listeners = [];
  let listenCap = 256;
  // The context bar and the crumbs rebuild their buttons on every selection change. Once the list is long, the
  // listeners of elements that left the chrome are released; elements of a parked (detached) root stay. An element
  // that was never seen connected may still be under construction (the color picker is built detached and appended
  // after it returns), so it is released only after it has missed two passes.
  const listen = (el, type, fn, opts) => {
    el.addEventListener(type, fn, opts);
    const off = () => el.removeEventListener(type, fn, opts);
    off.el = el;
    off.seen = el.isConnected !== false;
    off.misses = 0;
    listeners.push(off);
    if (listeners.length <= listenCap) return;
    const keep = [];
    for (const entry of listeners) {
      if (!entry.el) { keep.push(entry); continue; }
      if (entry.el.isConnected !== false || root?.contains?.(entry.el)) { entry.seen = true; entry.misses = 0; keep.push(entry); continue; }
      if (entry.seen || (entry.misses += 1) >= 2) entry();
      else keep.push(entry);
    }
    listeners.length = 0;
    listeners.push(...keep);
    listenCap = Math.max(256, listeners.length * 2);
  };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };
  // PL-3: no native title. The hover text lives in tooltip-text.js, found through data-tip (and data-tip-state).
  const tip = (node, id, state) => {
    if (id) node.setAttribute("data-tip", id);
    if (state !== undefined) node.setAttribute("data-tip-state", state);
    return node;
  };
  const button = (parent, cls, label, title, onClick) => {
    const b = el("button", `pxd-btn ${cls}`, parent, label);
    b.type = "button";
    tip(b, tipIdForClass(cls));
    const name = String(label || "").trim() || title || "";
    if (name) b.setAttribute("aria-label", name);
    listen(b, "click", (event) => { event.preventDefault(); event.stopPropagation(); onClick?.(event); });
    listen(b, "pointerdown", (event) => event.stopPropagation());
    listen(b, "dblclick", (event) => {
      event.stopPropagation();
      if (typeof b.__pxdLock !== "function") return;
      event.preventDefault();
      b.__pxdLock();
    });
    return b;
  };
  const iconButton = (parent, cls, icon, label, title, onClick) => {
    const b = button(parent, `pxd-iconbtn ${cls}`, "", title || label, onClick);
    b.setAttribute("aria-label", label);
    const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
    i.setAttribute("aria-hidden", "true");
    return b;
  };
  const setIcon = (node, icon, label, state) => {
    if (label) node.setAttribute("aria-label", label);
    if (state !== undefined) node.setAttribute("data-tip-state", state);
    const i = node.querySelector(".bp3-icon");
    if (i && icon) i.className = `bp3-icon bp3-icon-${icon}`;
  };
  const swatches = (parent, onPick, { key = "color", paper = false } = {}) => {
    const wrap = el("div", "pxd-swatches", parent);
    const add = (cls, aria, tipId, val) => {
      const b = el("button", `pxd-btn ${cls}`, wrap, "");
      b.type = "button";
      b.setAttribute("aria-label", aria);
      tip(b, tipId);
      b.dataset[key] = val;
      b.setAttribute(`data-${key}`, val);
      return b;
    };
    add("pxd-swatch pxd-swatch--none", key === "tone" ? "Default" : "No color", "swatch.none", "");
    if (paper) add("pxd-swatch pxd-swatch--paper", "Paper", "swatch.paper", "paper");
    for (const c of PALETTE) add(`pxd-swatch pxd-c-${c}`, c, `swatch.${c}`, c);
    listen(wrap, "pointerdown", (event) => { if (event.target?.closest?.(".pxd-swatch")) event.stopPropagation(); });
    listen(wrap, "dblclick", (event) => { if (event.target?.closest?.(".pxd-swatch")) event.stopPropagation(); });
    listen(wrap, "click", (event) => {
      const b = event.target?.closest?.(".pxd-swatch");
      if (!b || !wrap.contains(b)) return;
      event.preventDefault();
      event.stopPropagation();
      const raw = b.getAttribute(`data-${key}`) ?? b.dataset[key] ?? "";
      onPick(raw || null);
    });
    return wrap;
  };
  const stopAll = (node, onClick = null, onDblClick = null) => {
    for (const type of ["pointerdown", "pointerup", "click", "dblclick", "wheel", "keydown", "keyup", "contextmenu"]) {
      const handler = type === "click" ? onClick : type === "dblclick" ? onDblClick : null;
      listen(node, type, handler
        ? (event) => { event.stopPropagation(); handler(event); }
        : (event) => event.stopPropagation());
    }
  };

  // ---------------------------------------------------------------- toolbar
  const toolbar = el("div", "pxd-toolbar pxd-chrome", root);
  stopAll(toolbar, (event) => {
    if (event.target?.closest?.(".pxd-toolbar__back")) {
      event.preventDefault?.();
      on.back?.();
      return;
    }
    const plus = event.target?.closest?.(".pxd-toolbar__new");
    if (plus) {
      event.preventDefault?.();
      const r = plus.getBoundingClientRect?.() || { left: 0, bottom: 0, width: 0, height: 0 };
      on.openAddMenu?.({ x: r.left, y: r.bottom, w: r.width, h: r.height });
      return;
    }
    if (!event.target?.closest?.(".pxd-toolbar__diagrams")) return;
    event.preventDefault?.();
    on.allDiagrams?.();
  }, (event) => {
    // N5: a double-click on the current crumb renames the board (the bar's own dblclick listener, none added).
    if (event.target?.closest?.(".pxd-crumb--current") && !event.target?.closest?.(".pxd-crumb__field")) {
      event.preventDefault?.();
      beginCrumbRename();
    }
  });
  // R6 N1-a: Back, the first control of the header. It goes to the place before this one (the board's own Back stack,
  // the map level or board it was opened from, else out of full screen to the page). `on.backInfo()` names the
  // destination ({ label } or null: hidden). Its click runs through the bar's delegated listener: no listener added.
  const backBtn = el("button", "pxd-btn pxd-iconbtn pxd-toolbar__back", toolbar);
  backBtn.type = "button";
  tip(backBtn, "toolbar.back");
  backBtn.setAttribute("aria-label", "Back");
  backBtn.style.display = "none";
  el("span", "bp3-icon bp3-icon-arrow-left", backBtn).setAttribute("aria-hidden", "true");
  let backLabel = null;
  const refreshBack = () => {
    let info = null;
    try { info = typeof on.backInfo === "function" ? on.backInfo() : null; } catch { info = null; }
    const label = info && typeof info.label === "string" && info.label ? info.label : null;
    if (label === backLabel) return;
    backLabel = label;
    backBtn.style.display = label ? "" : "none";
    backBtn.setAttribute("aria-label", label || "Back");
  };
  // Atlas section 5 step 11: opens every diagram's map over this board. First in the bar; not a crumb. Its click is
  // taken by one delegated listener on the bar, so the button adds no listener to the board's budget.
  const diagramsBtn = el("button", "pxd-btn pxd-iconbtn pxd-toolbar__diagrams", toolbar);
  diagramsBtn.type = "button";
  tip(diagramsBtn, "toolbar.diagrams");
  diagramsBtn.setAttribute("aria-label", "All diagrams");
  el("span", "bp3-icon bp3-icon-applications", diagramsBtn).setAttribute("aria-hidden", "true");
  const crumbsEl = el("div", "pxd-toolbar__group pxd-crumbs", toolbar);
  let overflow = [];
  let crumbMenu = null;
  let crumbPreview = null;
  let crumbPreviewTimer = null;
  let crumbPreviewUid = null;
  let switcherOpen = false;
  // Built once so re-rendering the crumb row preserves the trigger's DOM identity (the finder anchors to it) and adds
  // zero listeners; its click runs through the single delegated listener on crumbsEl.
  let switchBtn = null;
  if (typeof on.switchBoard === "function") {
    switchBtn = el("button", "pxd-crumb__switch", null);
    switchBtn.type = "button";
    tip(switchBtn, "crumb.switch");
    switchBtn.setAttribute("aria-label", "Switch board");
    switchBtn.setAttribute("aria-haspopup", "dialog");
    switchBtn.setAttribute("aria-expanded", "false");
    el("span", "bp3-icon bp3-icon-chevron-down", switchBtn).setAttribute("aria-hidden", "true");
  }
  const closeCrumbPreview = () => {
    crumbPreviewTimer?.();
    crumbPreviewTimer = null;
    crumbPreviewUid = null;
    crumbPreview?.remove();
    crumbPreview = null;
  };
  const showCrumbPreview = (uid, anchor) => {
    if (switcherOpen || !uid || typeof on.previewBoard !== "function") return;
    let info = null;
    try { info = on.previewBoard(uid); } catch { info = null; }
    if (!info) return;
    closeCrumbPreview();
    crumbPreviewUid = uid;
    crumbPreview = el("div", "pxd-crumb-preview", crumbsEl);
    crumbPreview.setAttribute("role", "tooltip");
    const head = el("div", "pxd-crumb-preview__head", crumbPreview);
    el("div", "pxd-crumb-preview__title", head, info.title || "Board");
    const parts = [];
    if (Number.isFinite(info.cards)) parts.push(`${info.cards} ${info.cards === 1 ? "card" : "cards"}`);
    if (Number(info.boards) > 0) parts.push(`${info.boards} ${info.boards === 1 ? "board" : "boards"}`);
    if (parts.length) el("div", "pxd-crumb-preview__meta", head, parts.join(" · "));
    if (info.mini && !info.mini.empty && info.mini.rects?.length) {
      const frame = el("div", "pxd-crumb-preview__frame", crumbPreview);
      try {
        const c = doc.createElement("canvas");
        c.className = "pxd-crumb-preview__canvas";
        const ctx2 = c.getContext?.("2d");
        if (ctx2 && ctx2.canvas === c) {
          const dpr = Math.min(2, Number(doc.defaultView?.devicePixelRatio ?? globalThis.devicePixelRatio) || 1);
          c.width = Math.round(180 * dpr);
          c.height = Math.round(104 * dpr);
          c.style.width = "180px";
          c.style.height = "104px";
          ctx2.setTransform?.(dpr, 0, 0, dpr, 0, 0);
          drawBoardPreview(ctx2, info.mini, { x: 4, y: 4, w: 172, h: 96 }, previewTheme(doc, root), { titles: true, edges: true });
          frame.append(c);
        }
      } catch { /* stub canvas */ }
    }
    try {
      const ar = anchor?.getBoundingClientRect?.();
      const cr = crumbsEl.getBoundingClientRect?.();
      if (ar && cr && ar.width) crumbPreview.style.left = `${Math.max(0, Math.round(ar.left - cr.left))}px`;
    } catch { /* no layout */ }
  };
  const closeCrumbMenu = () => {
    crumbMenu?.remove();
    crumbMenu = null;
    crumbsEl.querySelector?.(".pxd-crumb__more")?.setAttribute("aria-expanded", "false");
  };
  const addCrumbGlyph = (parent, entry) => {
    if (entry.kind === "daily") {
      el("span", "pxd-crumb__icon pxd-crumb__icon--daily bp3-icon bp3-icon-calendar", parent).setAttribute("aria-hidden", "true");
    } else if (entry.kind === "page") {
      el("span", "pxd-crumb__icon pxd-crumb__icon--page bp3-icon bp3-icon-document", parent).setAttribute("aria-hidden", "true");
    } else if (entry.color) {
      const dot = el("span", "pxd-crumb__dot", parent);
      dot.setAttribute("aria-hidden", "true");
      const cssCol = crumbColorVar(entry.color);
      if (cssCol) dot.style.background = cssCol;
    } else if (entry.host === false && (crumbHostPage || entry.current)) {
      el("span", "pxd-crumb__icon pxd-crumb__icon--board bp3-icon bp3-icon-grid-view", parent).setAttribute("aria-hidden", "true");
    }
  };
  const openCrumbMenu = () => {
    closeCrumbMenu();
    closeCrumbPreview();
    if (!overflow.length) return;
    crumbMenu = el("div", "pxd-crumb-menu", crumbsEl);
    crumbsEl.querySelector?.(".pxd-crumb__more")?.setAttribute("aria-expanded", "true");
    on.chromeRebuilt?.();
    for (const entry of overflow) {
      const b = el("button", "pxd-btn pxd-crumb", crumbMenu);
      b.type = "button";
      tip(b, "crumb");
      b.setAttribute("aria-label", entry.title);
      b.dataset.index = String(entry.boardIndex);
      b.setAttribute("data-index", String(entry.boardIndex));
      if (typeof entry.uid === "string" && entry.uid) {
        b.dataset.board = entry.uid;
        b.setAttribute("data-board", entry.uid);
      }
      addCrumbGlyph(b, entry);
      el("span", "pxd-crumb__label", b, entry.title);
    }
  };
  // Clicking the switcher chevron must not bubble mousedown/pointerdown out of the crumb bar or blur an active rename field.
  const guardSwitchRename = (event) => {
    if (!event.target?.closest?.(".pxd-crumb__switch")) return;
    event.stopPropagation?.();
    if (renaming) event.preventDefault?.();
  };
  listen(crumbsEl, "pointerdown", guardSwitchRename);
  listen(crumbsEl, "mousedown", guardSwitchRename);
  // One delegated listener; re-rendering the row never adds listeners.
  listen(crumbsEl, "click", (event) => {
    closeCrumbPreview();
    const swHit = event.target?.closest?.(".pxd-crumb__switch");
    if (swHit) {
      event.preventDefault?.();
      event.stopPropagation();
      closeCrumbMenu();
      if (renaming) endCrumbRename(false);
      on.switchBoard?.(swHit);
      return;
    }
    if (event.target?.closest?.(".pxd-crumb__edit")) {
      event.preventDefault?.();
      event.stopPropagation();
      beginCrumbRename();
      return;
    }
    if (event.target?.closest?.(".pxd-crumb--current") && !event.target?.closest?.(".pxd-crumb__field")) {
      if (typeof on.renameCurrent === "function") {
        event.preventDefault?.();
        event.stopPropagation();
        beginCrumbRename();
      }
      return;
    }
    if (event.target?.closest?.(".pxd-crumb__more")) {
      event.preventDefault?.();
      event.stopPropagation();
      if (crumbMenu) closeCrumbMenu();
      else openCrumbMenu();
      return;
    }
    // R6 N1-a: the page crumb goes up to the page's level in the map; Cmd/Ctrl-click and the small open icon open the
    // page in Roam's main window, Shift-click in the right sidebar, as Roam's page links do.
    const openHit = event.target?.closest?.(".pxd-crumb__open");
    const hostHit = openHit || event.target?.closest?.(".pxd-crumb--host");
    if (hostHit) {
      event.preventDefault?.();
      event.stopPropagation();
      closeCrumbMenu();
      const how = openHit || event.metaKey || event.ctrlKey ? "main" : event.shiftKey ? "sidebar" : "up";
      if (crumbHostPage) on.hostPage?.(crumbHostPage, { how });
      return;
    }
    const hit = event.target?.closest?.(".pxd-crumb");
    const raw = hit && !hit.classList?.contains?.("pxd-crumb--current") ? (hit.dataset?.index ?? hit.getAttribute?.("data-index")) : null;
    if (raw == null) return;
    const index = Number(raw);
    if (!Number.isFinite(index)) return;
    event.preventDefault?.();
    event.stopPropagation();
    closeCrumbMenu();
    on.crumb?.(index);
  });
  const onCrumbHoverIn = (event) => {
    if (renaming || crumbMenu || switcherOpen || typeof on.previewBoard !== "function") return;
    const btn = event.target?.closest?.(".pxd-crumb");
    if (!btn || btn.classList?.contains?.("pxd-crumb--current") || btn.classList?.contains?.("pxd-crumb--host") || !crumbsEl.contains(btn)) return;
    const uid = btn.getAttribute("data-board") || "";
    if (!uid || uid === crumbPreviewUid) return;
    crumbPreviewTimer?.();
    crumbPreviewTimer = timers.later(() => {
      crumbPreviewTimer = null;
      showCrumbPreview(uid, btn);
    }, 160);
  };
  const onCrumbHoverOut = (event) => {
    const btn = event.target?.closest?.(".pxd-crumb");
    if (!btn || btn.classList?.contains?.("pxd-crumb--current") || btn.classList?.contains?.("pxd-crumb--host")) return;
    if (btn.contains?.(event.relatedTarget)) return;
    closeCrumbPreview();
  };
  let previewHoverOff = null;
  const setPreviewHoverBound = (want) => {
    if (want && !previewHoverOff) {
      crumbsEl.addEventListener("pointerover", onCrumbHoverIn);
      crumbsEl.addEventListener("pointerout", onCrumbHoverOut);
      previewHoverOff = () => {
        crumbsEl.removeEventListener("pointerover", onCrumbHoverIn);
        crumbsEl.removeEventListener("pointerout", onCrumbHoverOut);
        previewHoverOff = null;
      };
    } else if (!want && previewHoverOff) {
      previewHoverOff();
    }
  };
  listen(root, "pointerdown", (event) => {
    closeCrumbPreview();
    if (!crumbMenu) return;
    if (crumbMenu.contains(event.target)) return;
    if (event.target?.closest?.(".pxd-crumb__more")) return;
    closeCrumbMenu();
  });
  // N5 + N2: rename the board you are in from its crumb. Clicking the current name (or the pencil) turns it into an
  // inline field sized to the text (never tiny); keys go to a focus-scoped window capture handler so nothing reaches
  // Roam or the board. Enter or blur keeps the name, Escape puts the old one back; an empty name on Enter is
  // refused with one short shake and keeps focus (blur on empty cancels quietly).
  let crumbItems = [];
  let crumbHostPage = hostPage || null;
  let crumbBoard = board || null;
  let currentModel = null;
  let renaming = null; // { cur, field, seed, placeholder, minCh, width, onKey, offBlur, uid }
  let pendingCrumbs = null;
  const reducedMotion = () => {
    try { return Boolean(doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches); } catch { return false; }
  };
  const fieldWidth = (field, minCh = 8) => {
    const len = String(field.value || "").length;
    const target = Math.max(minCh, Math.min(38, len + 2));
    field.style.width = `${target}ch`;
  };
  const endCrumbRename = (commit) => {
    const r = renaming;
    if (!r) return;
    const next = String(r.field.value || "").replace(/\s+/g, " ").trim();
    if (commit && !next) {
      // Refused: one shake, the field keeps focus (3.54.0 N5 behaviour on both named and unnamed boards).
      r.field.setAttribute("aria-invalid", "true");
      if (!reducedMotion()) {
        try {
          r.field.animate?.([
            { transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" },
            { transform: "translateX(-2px)" }, { transform: "translateX(0)" },
          ], { duration: 180, easing: "ease-out" });
        } catch { /* no animation API */ }
      }
      try { r.field.focus({ preventScroll: true }); } catch { r.field.focus?.(); }
      return;
    }
    renaming = null;
    doc.defaultView?.removeEventListener?.("keydown", r.onKey, true);
    r.offBlur();
    const changed = commit && Boolean(next) && next !== r.seed;
    const pending = pendingCrumbs;
    pendingCrumbs = null;
    const list = pending ? pending.list : crumbItems;
    const nextOpts = pending ? pending.opts : undefined;
    const tail = list[list.length - 1];
    const last = tail && tail.uid === r.uid ? tail : null;
    const prev = last ? last.title : r.seed;
    const prevRaw = last ? last.rawTitle : undefined;
    const prevBoardTitle = crumbBoard && crumbBoard.uid === r.uid ? crumbBoard.title : undefined;
    if (changed && last) {
      last.title = next;
      last.rawTitle = next;
      if (crumbBoard && crumbBoard.uid === r.uid) crumbBoard = { ...crumbBoard, title: next };
    }
    const hadFocus = doc.activeElement === r.field;
    renderCrumbs(list, nextOpts);
    if (hadFocus) { try { root?.focus?.({ preventScroll: true }); } catch { /* root */ } }
    if (!changed) return;
    // The crumb eases from its old width to the new text's.
    const cur = crumbsEl.querySelector(".pxd-crumb--current");
    if (cur && !reducedMotion() && typeof cur.animate === "function") {
      try {
        const w1 = cur.getBoundingClientRect().width;
        if (r.width > 0 && w1 > 0 && Math.abs(w1 - r.width) > 1) {
          cur.animate([{ width: `${r.width}px` }, { width: `${w1}px` }], { duration: 160, easing: "ease-out" });
        }
      } catch { /* no layout */ }
    }
    const revert = () => {
      if (last && last.title === next) {
        last.title = prev;
        if (prevRaw === undefined) delete last.rawTitle;
        else last.rawTitle = prevRaw;
        if (crumbBoard && crumbBoard.uid === r.uid && prevBoardTitle !== undefined) crumbBoard = { ...crumbBoard, title: prevBoardTitle };
        if (!renaming) renderCrumbs(crumbItems);
      }
    };
    try {
      void Promise.resolve(on.renameCurrent?.(next)).then((ok) => { if (ok === false) revert(); }, revert);
    } catch {
      // The board keeps its name: so does the crumb.
      revert();
    }
  };
  const beginCrumbRename = () => {
    if (renaming || typeof on.renameCurrent !== "function") return false;
    const cur = crumbsEl.querySelector(".pxd-crumb--current");
    const last = crumbItems[crumbItems.length - 1];
    if (!cur || !last) return false;
    closeCrumbPreview();
    closeCrumbMenu();
    if (switcherOpen) on.closeSwitchBoard?.(switchBtn);
    const isPlaceholder = Boolean(currentModel?.placeholder);
    const seed = isPlaceholder ? "" : String(currentModel?.rawTitle || last.title || "");
    const minCh = isPlaceholder ? 14 : 8;
    let width = 0;
    try { width = cur.getBoundingClientRect().width; } catch { width = 0; }
    const field = doc.createElement("input");
    field.className = "pxd-crumb__field pxd-input";
    field.type = "text";
    field.value = seed;
    if (isPlaceholder) {
      field.placeholder = "Name this board…";
      field.setAttribute("placeholder", "Name this board…");
    }
    field.setAttribute("aria-label", "Board name");
    field.setAttribute("spellcheck", "false");
    fieldWidth(field, minCh);
    cur.replaceChildren(field);
    cur.classList.add("pxd-crumb--editing");
    const onKey = (event) => {
      if (event.target !== field) return;
      event.stopPropagation?.();
      // An IME candidate's Enter or Escape is the input method's, not a commit or a cancel.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault?.(); endCrumbRename(true); }
      else if (event.key === "Escape") { event.preventDefault?.(); endCrumbRename(false); }
      else if (event.key === "Tab") { event.preventDefault?.(); }
    };
    const onInput = () => { field.removeAttribute("aria-invalid"); fieldWidth(field, minCh); };
    const onBlur = () => {
      // Blur keeps a name; an empty field on blur puts the old name back instead of holding focus hostage.
      if (!renaming) return;
      if (!String(field.value || "").trim()) endCrumbRename(false);
      else endCrumbRename(true);
    };
    const stop = (event) => event.stopPropagation?.();
    field.addEventListener("input", onInput);
    field.addEventListener("blur", onBlur);
    field.addEventListener("pointerdown", stop);
    field.addEventListener("click", stop);
    field.addEventListener("dblclick", stop);
    const offBlur = () => {
      field.removeEventListener("input", onInput);
      field.removeEventListener("blur", onBlur);
      field.removeEventListener("pointerdown", stop);
      field.removeEventListener("click", stop);
      field.removeEventListener("dblclick", stop);
    };
    renaming = { cur, field, seed, placeholder: isPlaceholder, minCh, width, onKey, offBlur, uid: last.uid };
    doc.defaultView?.addEventListener?.("keydown", onKey, true);
    try { field.focus({ preventScroll: true }); } catch { field.focus?.(); }
    try { field.select?.(); } catch { /* no selection */ }
    return true;
  };

  const renderCrumbs = (list, opts = undefined) => {
    refreshBack();
    if (renaming) { pendingCrumbs = { list, opts }; return; }
    if (opts && "hostPage" in opts) crumbHostPage = opts.hostPage || null;
    if (opts && "board" in opts) crumbBoard = opts.board || null;
    crumbItems = Array.isArray(list) ? list : [];
    closeCrumbMenu();
    closeCrumbPreview();
    crumbsEl.replaceChildren();
    on.chromeRebuilt?.();
    overflow = [];
    const model = buildCrumbModel({
      hostPage: crumbHostPage,
      crumbs: crumbItems,
      board: crumbBoard,
      maxVisible: MAX_CRUMBS,
    });
    currentModel = model.current;
    overflow = model.overflow;
    crumbsEl.style.display = model.segments.length < 1 ? "none" : "";
    const hasBoardAncestor = model.visible.some((c) => !c.current && !c.host && c.uid) || overflow.length > 0;
    setPreviewHoverBound(Boolean(typeof on.previewBoard === "function" && hasBoardAncestor));
    if (model.segments.length < 1) {
      if (switcherOpen) {
        on.closeSwitchBoard?.(switchBtn);
        setSwitcherOpen(false);
      }
      return;
    }
    model.visible.forEach((c, n) => {
      if (n === 1 && overflow.length) {
        const more = el("button", "pxd-crumb__more", crumbsEl, "…");
        more.type = "button";
        tip(more, "crumb.more");
        more.setAttribute("data-tip-extra", overflow.map((e) => e.title).join(" › "));
        more.setAttribute("aria-label", "Hidden boards");
        more.setAttribute("aria-haspopup", "menu");
        more.setAttribute("aria-expanded", "false");
        el("span", "pxd-crumb__sep", crumbsEl, "›");
      }
      if (c.current) {
        const curCls = c.placeholder ? "pxd-crumb pxd-crumb--current pxd-crumb--placeholder" : "pxd-crumb pxd-crumb--current";
        const cur = el("span", curCls, crumbsEl);
        tip(cur, "crumb.current");
        cur.setAttribute("aria-label", c.title);
        addCrumbGlyph(cur, c);
        el("span", "pxd-crumb__label", cur, c.title);
        if (c.via === "shortcut") {
          const via = el("span", "pxd-crumb__via", cur);
          via.setAttribute("title", "Opened through a shortcut");
          el("span", "bp3-icon bp3-icon-share", via).setAttribute("aria-hidden", "true");
          el("span", "pxd-crumb__via-text", via, "via shortcut");
        }
        if (typeof on.renameCurrent === "function") {
          // Faint pencil on hover (always gently visible on unnamed placeholders so naming is obvious).
          const pen = el("button", c.placeholder ? "pxd-crumb__edit pxd-crumb__edit--visible" : "pxd-crumb__edit", crumbsEl);
          pen.type = "button";
          tip(pen, "crumb.rename");
          pen.setAttribute("aria-label", "Rename board");
          el("span", "bp3-icon bp3-icon-edit", pen).setAttribute("aria-hidden", "true");
        }
        return;
      }
      if (c.host) {
        const cls = c.kind === "daily" ? "pxd-btn pxd-crumb pxd-crumb--host pxd-crumb--daily" : "pxd-btn pxd-crumb pxd-crumb--host pxd-crumb--page";
        // The chip and its open-in-Roam icon share one wrapper so the icon shows on hover and on keyboard focus.
        const wrap = el("span", "pxd-crumb-host", crumbsEl);
        const b = el("button", cls, wrap);
        b.type = "button";
        tip(b, c.kind === "daily" ? "crumb.daily" : "crumb.page");
        b.setAttribute("aria-label", c.title);
        b.setAttribute("data-host-page", "true");
        b.setAttribute("data-page-title", c.title);
        if (c.uid) b.setAttribute("data-page-uid", c.uid);
        addCrumbGlyph(b, c);
        el("span", "pxd-crumb__label", b, c.title);
        const open = el("button", "pxd-crumb__open", wrap);
        open.type = "button";
        tip(open, "crumb.openPage");
        open.setAttribute("aria-label", "Open the page in Roam");
        el("span", "bp3-icon bp3-icon-share", open).setAttribute("aria-hidden", "true");
        el("span", "pxd-crumb__sep", crumbsEl, "›");
        return;
      }
      const b = el("button", "pxd-btn pxd-crumb", crumbsEl);
      b.type = "button";
      tip(b, "crumb");
      b.setAttribute("aria-label", c.title);
      b.dataset.index = String(c.boardIndex);
      b.setAttribute("data-index", String(c.boardIndex));
      if (typeof c.uid === "string" && c.uid) {
        b.dataset.board = c.uid;
        b.setAttribute("data-board", c.uid);
      }
      addCrumbGlyph(b, c);
      el("span", "pxd-crumb__label", b, c.title);
      el("span", "pxd-crumb__sep", crumbsEl, "›");
    });
    if (switchBtn) crumbsEl.append(switchBtn);
  };
  renderCrumbs(crumbs);
  // R7 L1-a: the Library, first after the board name, tinted so a new user finds it; the word folds away on a narrow
  // header, the icon stays. It keeps the old Add button's pxd-toolbar__add class: it opens the same panel. A dot marks it
  // until it has been pressed once on this device. Right after it, a plain + opens the grouped Add menu.
  const libGroup = el("div", "pxd-toolbar__group pxd-toolbar__lib", toolbar);
  const addBtn = button(libGroup, "pxd-toolbar__add pxd-toolbar__library", "", "Library", () => on.toggleLibrary ? on.toggleLibrary() : on.togglePanel?.());
  addBtn.setAttribute("aria-label", "Library");
  addBtn.setAttribute("aria-pressed", "false");
  el("span", "bp3-icon bp3-icon-book", addBtn).setAttribute("aria-hidden", "true");
  el("span", "pxd-toolbar__library-label", addBtn, "Library");
  let libraryDot = null;
  try { if (on.libraryNew?.() === true) libraryDot = el("span", "pxd-toolbar__library-dot", addBtn); } catch { libraryDot = null; }
  if (libraryDot) libraryDot.setAttribute("aria-hidden", "true");
  // Its click runs through the bar's delegated listener: the board's listener count does not grow.
  const newBtn = el("button", "pxd-btn pxd-iconbtn pxd-toolbar__new", libGroup);
  newBtn.type = "button";
  tip(newBtn, "toolbar.new");
  newBtn.setAttribute("aria-label", "Add");
  el("span", "bp3-icon bp3-icon-plus", newBtn).setAttribute("aria-hidden", "true");
  newBtn.setAttribute("aria-haspopup", "menu");
  newBtn.setAttribute("aria-expanded", "false");
  const toolGroup = el("div", "pxd-toolbar__group pxd-toolbar__tools", toolbar);
  const toolButtons = new Map();
  for (const [id, label, key, icon] of TOOL_LIST) {
    const b = iconButton(toolGroup, "pxd-tool", icon, label, `${label} (${key}). Double-click to lock`, () => on.setTool?.(id, false));
    b.dataset.tool = id;
    b.setAttribute("data-tool", id);
    tip(b, `tool.${id}`);
    b.__pxdLock = () => on.setTool?.(id, true);
    toolButtons.set(id, b);
  }
  const group2 = el("div", "pxd-toolbar__group", toolbar);
  iconButton(group2, "pxd-toolbar__info", "info-sign", "Info", "Card info (I)", () => on.openInfo?.());
  const linksBtn = iconButton(group2, "pxd-toolbar__links", LINK_ICONS.all, LINK_LABELS.all, "Graph links (L)", () => (on.openLinksMenu ? on.openLinksMenu(linksBtn) : on.cycleLinks?.()));
  linksBtn.setAttribute("aria-haspopup", "menu");
  linksBtn.setAttribute("aria-expanded", "false");
  const groupView = el("div", "pxd-toolbar__group", toolbar);
  const tableBtn = iconButton(groupView, "pxd-toolbar__table", "th", "Table", "Table view", () => on.toggleTable?.());
  tableBtn.setAttribute("aria-pressed", "false");
  const kanbanBtn = iconButton(groupView, "pxd-toolbar__kanban", "layout-auto", "Kanban", "Kanban view", () => on.toggleKanban?.());
  kanbanBtn.setAttribute("aria-pressed", "false");
  const galleryBtn = iconButton(groupView, "pxd-toolbar__gallery", "media", "Gallery", "Gallery view", () => on.toggleGallery?.());
  galleryBtn.setAttribute("aria-pressed", "false");
  const bgBtn = iconButton(groupView, "pxd-toolbar__bg", "style", "Background", "Background pattern and tone", () => (popover.isOpen() ? popover.close() : popover.open()));
  bgBtn.setAttribute("aria-haspopup", "dialog");
  bgBtn.setAttribute("aria-expanded", "false");
  const lensBtn = iconButton(groupView, "pxd-toolbar__lens", "tag", "Tags", "Tag lens: keep cards with one tag bright", () => on.toggleLens?.());
  lensBtn.setAttribute("aria-haspopup", "dialog");
  lensBtn.setAttribute("aria-expanded", "false");
  const focusBtn = iconButton(groupView, "pxd-toolbar__focus", "eye-open", "Focus", "Focus mode: fade everything but the selection", () => on.toggleFocus?.());
  iconButton(groupView, "pxd-toolbar__present", "presentation", "Present", "Present this board", () => on.present?.());
  const pictureBtn = iconButton(groupView, "pxd-toolbar__picture", "camera", "Picture", "Refresh the static picture", () => on.refreshPicture?.());
  pictureBtn.style.display = "none";
  const moreBtn = iconButton(groupView, "pxd-toolbar__more", "more", "More", "More board actions", () => {
    const r = moreBtn.getBoundingClientRect();
    on.openMore?.({ x: r.left, y: r.bottom, w: r.width, h: r.height });
  });
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.setAttribute("aria-expanded", "false");
  const group3 = el("div", "pxd-toolbar__group pxd-toolbar__zoom", toolbar);
  iconButton(group3, "pxd-toolbar__zoom-out", "minus", "Zoom out", "Zoom out (Cmd −)", () => on.zoomOut?.());
  const zoomLabel = button(group3, "pxd-toolbar__zoom", "100%", "Zoom to 100% (Shift 0)", () => on.zoomReset?.());
  iconButton(group3, "pxd-toolbar__zoom-in", "plus", "Zoom in", "Zoom in (Cmd =)", () => on.zoomIn?.());
  iconButton(group3, "pxd-toolbar__fit", "zoom-to-fit", "Fit", "Fit all (Shift 1)", () => on.fit?.());
  const minimapBtn = iconButton(group3, "pxd-toolbar__minimap", "map", "Minimap", "Toggle minimap", () => on.toggleMinimap?.());
  const editBtn = iconButton(group3, "pxd-toolbar__edit", "edit", "Edit Block", "Edit the diagram block", () => on.editBlock?.());
  const fullBtn = iconButton(group3, "pxd-toolbar__fullscreen", "fullscreen", "Fullscreen", "Fullscreen this board", () => on.toggleFullscreen?.());
  let logEl = null;
  const closeLog = () => { logEl?.remove(); logEl = null; };
  const toggleLog = () => {
    if (logEl) { closeLog(); return; }
    const ver = String(version || "").replace(/^v/, "");
    const entry = changelogEntry(changelogText(), ver);
    logEl = el("div", "pxd-changelog pxd-chrome", root);
    logEl.setAttribute("role", "dialog");
    logEl.setAttribute("aria-label", "Changelog");
    el("div", "pxd-changelog__title", logEl, ver ? `v${ver}` : "Changelog");
    el("pre", "pxd-changelog__body", logEl, entry || "No changelog entry for this version.");
    listen(logEl, "pointerdown", (event) => event.stopPropagation());
  };
  const badge = button(toolbar, "pxd-badge", version ? `v${version}` : "", "Show changelog", toggleLog);
  if (version) badge.setAttribute("data-tip-extra", `v${version}`);
  // HEP-5: crisp board lock badge on the header bar; visible when the board is locked, clickable to unlock.
  const lockBadge = button(toolbar, "pxd-toolbar__lock-badge", "", "Board locked — click to unlock", () => on.unlockBoard?.());
  lockBadge.setAttribute("aria-label", "Board locked — click to unlock");
  lockBadge.hidden = true;
  lockBadge.style.display = "none";
  const lockBadgeIcon = el("span", "bp3-icon bp3-icon-lock pxd-lock-badge__icon", lockBadge);
  lockBadgeIcon.setAttribute("aria-hidden", "true");
  el("span", "pxd-lock-badge__text", lockBadge, "Locked");
  const sync = el("span", "pxd-sync", toolbar);
  tip(sync, "sync", "idle");
  sync.setAttribute("aria-label", "Synced");

  // Native order and title text, measured on an unenhanced diagram 2026-09-30.
  const railEl = el("div", "pxd-rail pxd-chrome", root);
  stopAll(railEl);
  railEl.setAttribute("role", "toolbar");
  railEl.setAttribute("aria-label", "Diagram controls");
  const railBtn = (cls, icon, title, fn) => {
    const b = button(railEl, `pxd-rail__btn ${cls}`, "", title, fn);
    b.setAttribute("aria-label", title);
    const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
    i.setAttribute("aria-hidden", "true");
    return b;
  };
  const railZoomIn = railBtn("pxd-rail__zoom-in", "plus", "zoom in", () => on.zoomIn?.());
  const railZoomOut = railBtn("pxd-rail__zoom-out", "minus", "zoom out", () => on.zoomOut?.());
  const railFit = railBtn("pxd-rail__fit", "zoom-to-fit", "fit view", () => on.fit?.());
  const railMinimap = railBtn("pxd-rail__minimap", "eye-open", "Toggle Minimap", () => on.toggleMinimap?.());
  const railPng = railBtn("pxd-rail__png", "media", "Save PNG", () => on.savePng?.());
  const railOutline = railBtn("pxd-rail__outline", "list", "Open outline in sidebar", () => on.openOutline?.());
  const railEdit = railBtn("pxd-rail__edit", "edit", "Edit Block", () => on.editBlock?.());
  const railFull = railBtn("pxd-rail__fullscreen", "maximize", "Maximize", () => on.toggleFullscreen?.());
  const railExtra = el("div", "pxd-rail__extra", railEl);
  const railZoom = button(railExtra, "pxd-rail__zoom", "100%", "Zoom to 100% (Shift 0)", () => on.zoomReset?.());
  const railBadge = button(railExtra, "pxd-badge pxd-rail__badge", version ? `v${version}` : "", "Show changelog", toggleLog);
  if (version) railBadge.setAttribute("data-tip-extra", `v${version}`);
  // Overflow priority on short boards: hide railExtra first, then move lower-priority buttons (edit -> outline -> png -> minimap) into More.
  const railItems = [
    { id: "zoom-in", btn: railZoomIn, icon: "plus", label: "Zoom in", fn: () => on.zoomIn?.(), overflow: false },
    { id: "zoom-out", btn: railZoomOut, icon: "minus", label: "Zoom out", fn: () => on.zoomOut?.(), overflow: false },
    { id: "fit", btn: railFit, icon: "zoom-to-fit", label: "Fit view", fn: () => on.fit?.(), overflow: false },
    { id: "minimap", btn: railMinimap, icon: "eye-open", label: "Toggle Minimap", fn: () => on.toggleMinimap?.(), overflow: true, prio: 4 },
    { id: "png", btn: railPng, icon: "media", label: "Save PNG", fn: () => on.savePng?.(), overflow: true, prio: 3 },
    { id: "outline", btn: railOutline, icon: "list", label: "Open outline in sidebar", fn: () => on.openOutline?.(), overflow: true, prio: 2 },
    { id: "edit", btn: railEdit, icon: "edit", label: "Edit Block", fn: () => on.editBlock?.(), overflow: true, prio: 1 },
    { id: "fullscreen", btn: railFull, icon: "maximize", label: "Maximize", fn: () => on.toggleFullscreen?.(), overflow: false },
  ];
  const palette = el("div", "pxd-palette pxd-dock pxd-chrome", root);
  const paletteBar = el("div", "pxd-palette__bar pxd-dock__bar", palette);
  const dockIndicator = el("span", "pxd-dock__indicator", paletteBar);
  dockIndicator.setAttribute("aria-hidden", "true");
  el("span", "bp3-icon bp3-icon-lock pxd-dock__lock", dockIndicator);
  const paletteButtons = new Map();
  DOCK_GROUPS.forEach((ids, n) => {
    if (n) el("span", "pxd-dock__sep", paletteBar);
    const group = el("div", "pxd-dock__group", paletteBar);
    for (const id of ids) {
      const [, label, key, icon] = PALETTE_LIST.find((entry) => entry[0] === id);
      const b = iconButton(group, "pxd-palette__btn pxd-dock__btn", icon, label, `${label} (${key})`, () => on.setTool?.(id, false));
      b.dataset.tool = id;
      b.setAttribute("data-tool", id);
      tip(b, `tool.${id}`);
      const tag = el("span", "pxd-dock__label", b);
      tag.setAttribute("data-label", label);
      tag.setAttribute("aria-hidden", "true");
      b.__pxdLock = () => on.setTool?.(id, true);
      paletteButtons.set(id, b);
    }
  });
  // Inline tool options: built once, shown per tool, so a tool switch never adds listeners.
  const dockOptions = el("div", "pxd-dock__options", paletteBar);
  dockOptions.style.display = "none";
  el("span", "pxd-dock__sep", dockOptions);
  const optionSets = new Map();
  const optionSet = (cls) => { const node = el("div", `pxd-dock__optset ${cls}`, dockOptions); node.style.display = "none"; return node; };
  const colorOpts = optionSet("pxd-dock__colors");
  swatches(colorOpts, (c) => on.setColor?.(c));
  const lookOpts = optionSet("pxd-dock__looks");
  for (const look of ["block", "card"]) {
    const b = button(lookOpts, "pxd-dock__opt", cap(look), `Show selected as ${look}`, () => on.setLook?.(look));
    b.dataset.look = look;
    b.setAttribute("data-look", look);
    tip(b, `dock.look.${look}`);
  }
  const shapeOpts = optionSet("pxd-dock__shapes");
  // S1-a: the shape gallery, built the first time the Shape tool's options show (a board that never draws a shape
  // never builds its 27 icons). Its cells keep the .pxd-dock__opt class the pending marks use.
  let shapeGallery = null;
  const ensureShapeGallery = () => {
    if (shapeGallery) return shapeGallery;
    shapeGallery = createShapeGallery({
      doc,
      cellClass: "pxd-dock__opt",
      listen: false,
      current: pendingMap.shape?.shape || "",
      onPick: (shape) => on.setShape?.(shape),
      onClose: () => { try { doc.activeElement?.blur?.(); } catch { /* gone */ } root.focus?.({ preventScroll: true }); },
    });
    shapeOpts.append(shapeGallery.el);
    listeners.push(() => shapeGallery?.dispose());
    return shapeGallery;
  };
  for (const type of ["pointerdown", "mousedown", "click", "keydown"]) listen(shapeOpts, type, (ev) => shapeGallery?.handleEvent(ev));
  // R11 HEP-10: the Pen's colour, width, eraser and Done. Built lazily on first Pen open so every board pays 0 mount listeners.
  const penOpts = optionSet("pxd-dock__pen");
  let penBuilt = false;
  let penState = { color: "", width: 4, eraser: false };
  const paintPen = () => {
    if (!penBuilt) return;
    const mark = (node, onOff) => {
      node.classList.toggle("pxd-dock__chosen", onOff);
      node.setAttribute("aria-pressed", onOff ? "true" : "false");
    };
    for (const sw of penOpts.querySelectorAll(".pxd-swatch")) mark(sw, (sw.getAttribute("data-color") || "") === (penState.color || ""));
    for (const b of penOpts.querySelectorAll(".pxd-dock__pen-width")) mark(b, Number(b.getAttribute("data-width")) === penState.width);
    for (const b of penOpts.querySelectorAll(".pxd-dock__pen-eraser")) mark(b, penState.eraser === true);
  };
  const ensurePenOpts = () => {
    if (penBuilt) return;
    penBuilt = true;
    swatches(penOpts, (c) => on.setPenColor?.(c));
    for (const [word, w] of [["thin", 2], ["medium", 4], ["thick", 8]]) {
      const b = button(penOpts, "pxd-dock__opt pxd-dock__pen-width", "", `${cap(word)} pen`, () => on.setPenWidth?.(w));
      b.setAttribute("data-width", String(w));
      el("span", "", b);
      tip(b, `dock.pen.${word}`);
    }
    tip(button(penOpts, "pxd-dock__opt pxd-dock__pen-eraser", "Eraser", "Eraser", () => on.togglePenEraser?.()), "dock.pen.eraser");
    tip(button(penOpts, "pxd-dock__opt pxd-dock__pen-done", "Done", "Done drawing", () => on.penDone?.()), "dock.pen.done");
    paintPen();
  };
  optionSets.set("pen", [penOpts]);
  optionSets.set("card", [colorOpts, lookOpts]);
  optionSets.set("sticky", [colorOpts]);
  optionSets.set("section", [colorOpts]);
  optionSets.set("shape", [shapeOpts]);
  let activeTool = "select";
  let activeLocked = false;
  const px = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  // WS3: the last measured indicator box and what it was measured under. A scheduled pass (tool switch, tier flip,
  // resize) reuses it while nothing that moves the dock changed: its own ResizeObserver marks the dock dirty when the
  // board, the dock or its bar change size, and dockSig() covers the classes, tool set and options. Reading
  // clientWidth/offset boxes in a frame callback right after the board's writes was a forced layout (151 ms on a
  // click on empty board, 69 ms in a wheel zoom). An explicit layoutDock() (hover, tests) always measures.
  let dockDirty = true;
  let dockRoLive = false;
  let dockSigLast = "";
  let dockBoxLast = null;
  let indLast = "";
  const dockSig = () => {
    let sig = `${activeTool}|${palette.style.display}|${dockOptions.style.display}|${String(palette.className).replace("pxd-palette--tight", "")}|`;
    for (const name of String(root.className || "").split(" ")) {
      if (name.startsWith("pxd-root--dock") || name === "pxd-root--dense" || name === "pxd-root--read" || name === "pxd-root--read-stack") sig += `${name},`;
    }
    for (const [id, b] of paletteButtons) if (b.style.display === "none") sig += `-${id}`;
    return `${sig}|${root.getAttribute?.("data-pxd-lod") || ""}`;
  };
  const paintIndicator = (box) => {
    const visible = Boolean(box) && box.w > 0;
    dockIndicator.classList.toggle("pxd-dock__indicator--locked", activeLocked);
    dockIndicator.classList.toggle("pxd-dock__indicator--idle", !visible);
    if (!visible) return;
    const key = `${box.x},${box.y},${box.w},${box.h}`;
    if (key === indLast && dockIndicator.style.getPropertyValue?.("--pxd-ind-x")) return;
    indLast = key;
    dockIndicator.style.setProperty("--pxd-ind-x", `${box.x}px`);
    dockIndicator.style.setProperty("--pxd-ind-y", `${box.y}px`);
    dockIndicator.style.setProperty("--pxd-ind-w", `${box.w}px`);
    dockIndicator.style.setProperty("--pxd-ind-h", `${box.h}px`);
  };
  const positionOptionsFlyout = () => {
    if (!dockOptions.classList.contains("pxd-dock__options--flyout") || dockOptions.style.display === "none") return;
    const b = paletteButtons.get(activeTool);
    if (!b || b.style.display === "none") return;
    const rr = root.getBoundingClientRect?.();
    const br = paletteBar.getBoundingClientRect?.();
    if (!rr || !br || !(rr.width > 0 && rr.height > 0) || !(br.width > 0 && br.height > 0)) return;
    const anchor = b.classList.contains("pxd-dock__btn--overflow") && dockMore ? dockMore : b;
    let btnR = anchor.getBoundingClientRect?.();
    if ((!btnR || !(btnR.width > 0 && btnR.height > 0)) && anchor !== dockMore && dockMore) {
      btnR = dockMore.getBoundingClientRect?.();
    }
    if (!btnR || !(btnR.width > 0 && btnR.height > 0)) return;
    const tb = toolbar.getBoundingClientRect?.();
    const topBound = Math.max(rr.top || 0, tb?.height ? tb.bottom : (rr.top || 0));
    const readEl = root.classList?.contains?.("pxd-root--read") ? root.querySelector?.(".pxd-read") : null;
    const readEdge = readEl ? readerLimit(rr, readEl.getBoundingClientRect?.()) : null;
    const rightBound = readEdge?.right != null ? (rr.left || 0) + readEdge.right : (rr.right || (rr.left || 0) + (rr.width || 0));
    const bottomBound = readEdge?.bottom != null ? (rr.top || 0) + readEdge.bottom : (rr.bottom || (rr.top || 0) + (rr.height || 0));
    const fw = px(dockOptions.offsetWidth) || 180;
    const fh = px(dockOptions.offsetHeight) || 96;
    const at = placeOptionsFlyout({
      bar: br,
      button: btnR,
      flyout: { w: fw, h: fh },
      bounds: { left: rr.left || 0, top: topBound, right: rightBound, bottom: bottomBound },
      gap: 8,
      margin: 8,
    });
    dockOptions.style.setProperty("--pxd-opt-x", `${at.relLeft}px`);
    dockOptions.style.setProperty("--pxd-opt-y", `${at.relTop}px`);
  };
  const layoutDock = ({ reuse = false } = {}) => {
    const sig = dockSig();
    fitRail({ reuse });
    if (reuse && dockRoLive && !dockDirty && dockBoxLast && sig === dockSigLast) { paintIndicator(dockBoxLast); return; }
    if (!reuse) dockNatural.clear();
    fitDock();
    // A folded tool is marked on the More button, so the indicator sits there.
    const own = paletteButtons.get(activeTool);
    const b = own && dockMore && own.classList.contains("pxd-dock__btn--overflow") ? dockMore : own;
    // Read the box before any indicator write. Interleaving offset reads with setProperty forced a layout
    // per property (the go-live frame that was entirely style and layout).
    const box = b ? { x: px(b.offsetLeft), y: px(b.offsetTop), w: px(b.offsetWidth), h: px(b.offsetHeight) } : null;
    const visible = Boolean(box) && box.w > 0;
    dockSigLast = sig;
    dockBoxLast = visible ? box : null;
    dockDirty = !visible;
    paintIndicator(box);
    positionOptionsFlyout();
  };
  // One row (or column) inside the board. When the tools do not fit: labels, separators and tool options go first,
  // then the trailing tools fold into one "More tools" button. The order never changes: a folded tool that is armed
  // shows on that button. Pad and gap follow the bar's CSS (chrome.css: the column's are tighter than the row's).
  const DOCK_PAD = 14;
  const DOCK_GAP = 4;
  const DOCK_VERT_PAD = 12;
  const DOCK_VERT_GAP = 3;
  const DOCK_VERT_RESERVE = 104;
  const DOCK_STACK_RESERVE = 64;
  let dockMore = null;
  let dockMoreOffs = [];
  let dockMenu = null;
  let dockMenuOffs = [];
  let dockFitKey = "";
  let railMore = null;
  let railMoreOffs = [];
  let railMenu = null;
  let railMenuOffs = [];
  let railFitKey = "";
  let railDirty = true;
  let railShape = "";
  let railSkips = 0;
  let railExtraNaturalH = 0;
  let railExtraNaturalBadge = null;
  let clearDismissTail = null;
  const swallowDismissTail = (dismissTarget = null) => {
    clearDismissTail?.();
    const tailOffs = [];
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      if (clearDismissTail === cleanup) clearDismissTail = null;
      tailOffs.splice(0).forEach((off) => off());
    };
    const sameGesture = (target) => !dismissTarget || target === dismissTarget || Boolean(dismissTarget.contains?.(target) || target?.contains?.(dismissTarget));
    const eat = (ev) => {
      if (ev.type === "pointerdown") { cleanup(); return; }
      if (!root.contains?.(ev.target)) { cleanup(); return; }
      if (ev.type === "click" && !sameGesture(ev.target)) { cleanup(); return; }
      ev.preventDefault?.();
      ev.stopPropagation?.();
      ev.stopImmediatePropagation?.();
      if (ev.type === "click") cleanup();
    };
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
      doc.addEventListener(type, eat, true);
      tailOffs.push(() => doc.removeEventListener(type, eat, true));
    }
    const cancel = timers.later(cleanup, 400);
    tailOffs.push(() => cancel?.());
    clearDismissTail = cleanup;
  };
  // WS3: natural (not overflowed, not tight) size of each tool and of the options strip, per orientation and look.
  // A refit with them known reads nothing after its writes: the board's size (one read) and the cached sizes decide.
  const dockNatural = new Map();
  let dockNaturalSig = "";
  const addLocal = (offs, node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };
  const localButton = (offs, parent, cls, label, title, onClick) => {
    const b = el("button", `pxd-btn ${cls}`, parent, label || undefined);
    b.type = "button";
    tip(b, tipIdForClass(cls));
    const name = String(label || "").trim() || title || "";
    if (name) b.setAttribute("aria-label", name);
    addLocal(offs, b, "click", (event) => { event.preventDefault(); event.stopPropagation(); onClick?.(event); });
    addLocal(offs, b, "pointerdown", (event) => event.stopPropagation());
    addLocal(offs, b, "dblclick", (event) => {
      event.stopPropagation();
      if (typeof b.__pxdLock !== "function") return;
      event.preventDefault();
      b.__pxdLock();
    });
    return b;
  };
  const localIconButton = (offs, parent, cls, icon, label, title, onClick) => {
    const b = localButton(offs, parent, `pxd-iconbtn ${cls}`, "", title || label, onClick);
    b.setAttribute("aria-label", label);
    const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
    i.setAttribute("aria-hidden", "true");
    return b;
  };
  const clearDockMore = () => {
    dockMoreOffs.splice(0).forEach((off) => off());
    dockMore?.remove();
    dockMore = null;
  };
  const dockMenuOwnsEscape = (event) => {
    if (!dockMenu) return false;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) {
      return Boolean(root.contains?.(active) || dockMenu.contains?.(active));
    }
    return Boolean(root.contains?.(event.target) || dockMenu.contains?.(event.target));
  };
  const closeDockMenu = ({ restoreFocus = false } = {}) => {
    const refocus = restoreFocus && dockMore && dockMore.isConnected !== false;
    dockMenuOffs.splice(0).forEach((off) => off());
    dockMenu?.remove();
    dockMenu = null;
    paletteBar.classList.remove("pxd-dock__bar--more-open");
    if (dockOptions.hidden) {
      dockOptions.hidden = false;
      dockOptions.removeAttribute("aria-hidden");
    }
    dockMore?.setAttribute("aria-expanded", "false");
    if (refocus) {
      try { dockMore.focus?.({ preventScroll: true }); } catch { dockMore.focus?.(); }
    }
  };
  const clearRailMore = () => {
    railMoreOffs.splice(0).forEach((off) => off());
    railMore?.remove();
    railMore = null;
    railEl.classList.remove("pxd-rail--has-more");
  };
  const closeRailMenu = ({ restoreFocus = false } = {}) => {
    const refocus = restoreFocus && railMore && railMore.isConnected !== false;
    railMenuOffs.splice(0).forEach((off) => off());
    railMenu?.remove();
    railMenu = null;
    railMore?.setAttribute("aria-expanded", "false");
    if (refocus) {
      try { railMore.focus?.({ preventScroll: true }); } catch { railMore.focus?.(); }
    }
  };
  const railMenuOwnsEscape = (event) => {
    if (!railMenu) return false;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) {
      return Boolean(root.contains?.(active) || railMenu.contains?.(active));
    }
    return Boolean(root.contains?.(event.target) || railMenu.contains?.(event.target));
  };
  const handleRailMenuEscape = (event) => {
    if (event.key !== "Escape" || !railMenuOwnsEscape(event)) return false;
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    closeRailMenu({ restoreFocus: true });
    return true;
  };
  // SW5-A: a scheduled pass (reuse) with the observer live, no resize since the last fit and the same buttons and badge
  // shown reads nothing: root.clientHeight in a frame right after the board's writes was a forced layout (34 ms on
  // fullscreen-in). Inline display reads are not layout. Every read below still comes before the first write.
  const fitRail = ({ reuse = false } = {}) => {
    if (railEl.style.display === "none") return;
    let mask = "";
    for (const it of railItems) mask += it.btn.style.display !== "none" ? "1" : "0";
    const showBadge = railBadge.style.display !== "none";
    const shape = `${mask}|${showBadge}`;
    if (reuse && dockRoLive && !railDirty && railFitKey && shape === railShape) { railSkips += 1; return; }
    const rootH = px(root.clientHeight) || Math.floor(px(root.getBoundingClientRect?.()?.height));
    const avail = Math.max(0, Math.floor(rootH) - 16);
    if (!(avail > 0)) return;
    railDirty = false;
    railShape = shape;
    const activeItems = railItems.filter((it) => it.btn.style.display !== "none");
    const pad = 10;
    const gap = 2;
    const measuredBtn = Math.max(px(railZoomIn.offsetHeight), px(railZoomIn.scrollHeight));
    const btnH = Math.max(28, measuredBtn);
    if (railExtraNaturalBadge !== showBadge) {
      railExtraNaturalBadge = showBadge;
      railExtraNaturalH = 0;
    }
    if (!railExtra.classList.contains("pxd-rail__extra--overflow")) {
      const boxH = Math.max(px(railExtra.offsetHeight), px(railExtra.scrollHeight));
      const kidsH = (px(railZoom.offsetHeight) || 26) + (showBadge ? gap + (px(railBadge.offsetHeight) || 26) : 0);
      const measuredExtra = Math.max(boxH, kidsH);
      if (measuredExtra > 0) railExtraNaturalH = measuredExtra;
    }
    const extraH = railExtraNaturalH || (showBadge ? 54 : 26);
    const key = `${avail}|${activeItems.length}|${showBadge}|${btnH}|${extraH}`;
    if (key === railFitKey) return;
    railFitKey = key;
    closeRailMenu();
    const heightOf = (n) => (n > 0 ? n * btnH + (n - 1) * gap + pad : pad);
    const fullBtnsH = heightOf(activeItems.length);
    const hideExtra = fullBtnsH + gap + extraH > avail;
    railExtra.classList.toggle("pxd-rail__extra--overflow", hideExtra);
    const gone = [];
    if (fullBtnsH > avail) {
      const candidates = activeItems.filter((it) => it.overflow).sort((a, b) => a.prio - b.prio);
      let visibleCount = activeItems.length;
      for (const it of candidates) {
        if (heightOf(visibleCount + (gone.length ? 1 : 0)) <= avail) break;
        gone.push(it);
        visibleCount -= 1;
      }
    }
    const goneSet = new Set(gone);
    for (const it of railItems) it.btn.classList.toggle("pxd-rail__btn--overflow", goneSet.has(it));
    clearRailMore();
    if (!gone.length) return;
    railEl.classList.add("pxd-rail--has-more");
    railMore = localIconButton(railMoreOffs, railEl, "pxd-rail__btn pxd-rail__more", "more", "More controls", "More controls", () => {
      if (railMenu) { closeRailMenu(); return; }
      railMenu = el("div", "pxd-rail__more-menu", railEl);
      railMenu.setAttribute("role", "menu");
      railMenu.tabIndex = -1;
      for (const it of gone) {
        const item = localButton(railMenuOffs, railMenu, "pxd-rail__more-item", "", it.label, () => { closeRailMenu(); it.fn(); });
        item.setAttribute("aria-label", it.label);
        item.setAttribute("role", "menuitem");
        const ic = el("span", `bp3-icon bp3-icon-${it.icon}`, item);
        ic.setAttribute("aria-hidden", "true");
        el("span", "pxd-rail__more-label", item, it.label);
      }
      railMore.setAttribute("aria-expanded", "true");
      on.chromeRebuilt?.();
      try { railMenu.focus?.({ preventScroll: true }); } catch { railMenu.focus?.(); }
      const onOut = (event) => {
        if (!railMenu) return;
        if (railMenu.contains(event.target) || railMore?.contains?.(event.target)) return;
        if (root.contains?.(event.target)) {
          event.preventDefault?.();
          event.stopPropagation?.();
          event.stopImmediatePropagation?.();
          swallowDismissTail(event.target);
        }
        closeRailMenu();
      };
      addLocal(railMenuOffs, doc, "pointerdown", onOut, true);
      const winTarget = doc.defaultView || doc;
      addLocal(railMenuOffs, winTarget, "keydown", handleRailMenuEscape, true);
    });
    railMore.setAttribute("aria-haspopup", "menu");
    railMore.setAttribute("aria-expanded", "false");
  };
  const handleDockMenuEscape = (event) => {
    if (event.key !== "Escape" || !dockMenuOwnsEscape(event)) return false;
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    closeDockMenu({ restoreFocus: true });
    return true;
  };
  const positionDockMenu = (itemCount = 0) => {
    if (!dockMenu) return;
    const rr = root.getBoundingClientRect?.();
    const br = paletteBar.getBoundingClientRect?.();
    if (!rr || !br || !(rr.height > 0) || !(br.height > 0)) return;
    const tb = toolbar.getBoundingClientRect?.();
    const topEdge = Math.max(rr.top || 0, tb?.height ? tb.bottom : (rr.top || 0));
    const readEl = root.classList?.contains?.("pxd-root--read-stack") ? root.querySelector?.(".pxd-read") : null;
    const readEdge = readEl ? readerLimit(rr, readEl.getBoundingClientRect?.()) : null;
    const rawBottom = readEdge?.bottom != null ? (rr.top || 0) + readEdge.bottom : (rr.bottom || (rr.top || 0) + (rr.height || 0));
    const margin = 8;
    const topBound = topEdge + margin;
    const bottomBound = rawBottom - margin;
    const vertical = root.classList.contains("pxd-root--dock-left") || root.classList.contains("pxd-root--dock-right");
    if (vertical) {
      const maxH = Math.max(32, Math.floor(bottomBound - topBound));
      const rawH = px(dockMenu.offsetHeight) || px(dockMenu.scrollHeight) || (Math.max(1, itemCount) * 30 + 10);
      const clampedH = Math.min(rawH, maxH);
      const idealTop = (br.bottom || (br.top || 0) + (br.height || 0)) - clampedH;
      const top = Math.round(Math.max(topBound, Math.min(idealTop, Math.max(topBound, bottomBound - clampedH))));
      dockMenu.style.top = `${Math.round(top - (br.top || 0))}px`;
      dockMenu.style.bottom = "auto";
      dockMenu.style.maxHeight = `${maxH}px`;
      dockMenu.style.overflowY = "auto";
    } else {
      const dockTop = root.classList.contains("pxd-root--dock-top");
      const avail = dockTop
        ? bottomBound - ((br.bottom || (br.top || 0) + (br.height || 0)) + 6)
        : (br.top || 0) - 6 - topBound;
      const maxH = Math.max(32, Math.floor(avail));
      dockMenu.style.maxHeight = `${maxH}px`;
      dockMenu.style.overflowY = "auto";
    }
  };
  const fitDock = () => {
    // A left/right dock is a column: tools stack, so measure heights against the board height.
    const vertical = root.classList.contains("pxd-root--dock-left") || root.classList.contains("pxd-root--dock-right");
    const flyout = dockOptions.classList.contains("pxd-dock__options--flyout");
    const read = root.classList.contains("pxd-root--read");
    const readStack = vertical && root.classList.contains("pxd-root--read-stack");
    // A column on a very short board still folds (down to one tool and More) instead of running off the board.
    const rootH = vertical ? px(root.clientHeight) : 0;
    const avail = vertical
      ? (rootH > 0 ? Math.max(1, readStack ? Math.floor(rootH * 0.54) - DOCK_STACK_RESERVE : rootH - DOCK_VERT_RESERVE) : 0)
      : px(palette.clientWidth) || px(palette.offsetWidth);
    if (!(avail > 0) || palette.style.display === "none") return;
    // Overview shows Select, Hand and Board only (chrome.css), so nothing folds there.
    if (root.getAttribute?.("data-pxd-lod") === "overview") {
      dockFitKey = "";
      closeDockMenu();
      clearDockMore();
      palette.classList.remove("pxd-palette--tight");
      for (const [, b] of paletteButtons) b.classList.remove("pxd-dock__btn--overflow");
      return;
    }
    const tools = [...paletteButtons].filter(([, b]) => b.style.display !== "none");
    const labels = root.classList.contains("pxd-root--dock-labels");
    const dense = root.classList.contains("pxd-root--dense");
    const key = `${vertical}|${flyout}|${read}|${readStack}|${avail}|${activeTool}|${tools.length}|${labels}|${dense}`;
    if (key === dockFitKey) return;
    dockFitKey = key;
    closeDockMenu();
    let look = `${vertical}|${labels}|${dense}|${read}`;
    for (const name of String(root.className || "").split(" ")) if (name.startsWith("pxd-root--dock-")) look += `|${name}`;
    if (look !== dockNaturalSig) { dockNatural.clear(); dockNaturalSig = look; }
    const optKey = `opt:${activeTool}|${dockOptions.style.display}`;
    let btnW = tools.map(([id]) => dockNatural.get(id));
    let optW = flyout ? 0 : dockNatural.get(optKey);
    const size = (node) => px(vertical ? node.offsetHeight : node.offsetWidth);
    let guessed = false;
    if (!(btnW.every((n) => n > 0) && optW !== undefined)) {
      // Unknown sizes: back to the natural row, then measure (one layout, after these writes).
      palette.classList.remove("pxd-palette--tight");
      for (const [, b] of paletteButtons) b.classList.remove("pxd-dock__btn--overflow");
      clearDockMore();
      btnW = tools.map(([id, b]) => {
        const n = size(b);
        if (n > 0) dockNatural.set(id, n);
        else guessed = true;
        return n || 36;
      });
      optW = flyout ? 0 : size(dockOptions);
      if (btnW.length && tools.every(([id]) => dockNatural.has(id))) dockNatural.set(optKey, optW);
    }
    const gap = vertical ? DOCK_VERT_GAP : DOCK_GAP;
    const pad = vertical ? DOCK_VERT_PAD : DOCK_PAD;
    // A separator's own thickness (a column's also has a 1px margin on each side) plus one gap.
    const sepSize = (vertical ? 3 : 1) + gap;
    const natural = btnW.reduce((sum, n) => sum + n, 0) + gap * Math.max(0, tools.length - 1) + pad;
    const sepCount = [...paletteBar.querySelectorAll(".pxd-dock__sep")]
      .filter((s) => !(dockOptions.contains(s) && (flyout || dockOptions.style.display === "none")))
      .length;
    const full = natural + (optW ? optW + gap : 0) + sepCount * sepSize;
    const tight = tools.length > 0 && full > avail;
    const hidden = tight ? dockOverflow(btnW, avail, { gap, pad, more: btnW[0] || 36 }) : [];
    const gone = hidden.map((i) => tools[i]);
    const goneIds = new Set(gone.map(([id]) => id));
    // A fold decided on a guessed size (a button not laid out yet) is not remembered: the next pass measures again.
    if (guessed) dockFitKey = "";
    // Writes only from here.
    palette.classList.toggle("pxd-palette--tight", tight);
    for (const [id, b] of paletteButtons) b.classList.toggle("pxd-dock__btn--overflow", goneIds.has(id));
    clearDockMore();
    if (!gone.length) return;
    dockMore = localIconButton(dockMoreOffs, paletteBar, "pxd-palette__btn pxd-dock__btn pxd-dock__more", "more", "More tools", "More tools", () => {
      if (dockMenu) { closeDockMenu(); return; }
      dockMenu = el("div", "pxd-dock__more-menu", paletteBar);
      dockMenu.setAttribute("role", "menu");
      dockMenu.tabIndex = -1;
      for (const [id, b] of gone) {
        const meta = PALETTE_META.get(id);
        const label = meta?.label || b.getAttribute("aria-label") || id;
        const item = localButton(dockMenuOffs, dockMenu, "pxd-dock__more-item", "", label, () => { closeDockMenu(); on.setTool?.(id, false); });
        item.setAttribute("aria-label", label);
        item.setAttribute("role", "menuitem");
        item.setAttribute("data-tool", id);
        if (id === activeTool) {
          item.classList.add("pxd-dock__more-item--on");
          item.setAttribute("aria-current", "true");
        }
        item.__pxdLock = () => { closeDockMenu(); on.setTool?.(id, true); };
        if (meta?.icon) {
          const ic = el("span", `bp3-icon bp3-icon-${meta.icon}`, item);
          ic.setAttribute("aria-hidden", "true");
        }
        el("span", "pxd-dock__more-label", item, label);
        if (meta?.key) el("kbd", "pxd-dock__more-key", item, meta.key);
      }
      paletteBar.classList.add("pxd-dock__bar--more-open");
      if (dockOptions.classList.contains("pxd-dock__options--flyout")) {
        dockOptions.hidden = true;
        dockOptions.setAttribute("aria-hidden", "true");
      }
      positionDockMenu(gone.length);
      dockMore.setAttribute("aria-expanded", "true");
      on.chromeRebuilt?.();
      try { dockMenu.focus?.({ preventScroll: true }); } catch { dockMenu.focus?.(); }
      const onOut = (event) => {
        if (!dockMenu) return;
        if (dockMenu.contains(event.target) || dockMore?.contains?.(event.target)) return;
        if (root.contains?.(event.target)) {
          event.preventDefault?.();
          event.stopPropagation?.();
          event.stopImmediatePropagation?.();
          swallowDismissTail(event.target);
        }
        closeDockMenu();
      };
      addLocal(dockMenuOffs, doc, "pointerdown", onOut, true);
      const winTarget = doc.defaultView || doc;
      addLocal(dockMenuOffs, winTarget, "keydown", handleDockMenuEscape, true);
    });
    dockMore.setAttribute("aria-haspopup", "menu");
    dockMore.setAttribute("aria-expanded", "false");
    dockMore.setAttribute("data-tip", "dock.more");
    paintMore();
  };
  // The More button wears the armed tool's icon, mark and lock while that tool is folded into it.
  const paintMore = () => {
    if (!dockMore) return;
    const folded = paletteButtons.get(activeTool)?.classList.contains("pxd-dock__btn--overflow") === true;
    const meta = folded ? PALETTE_META.get(activeTool) : null;
    for (const name of ["pxd-dock__btn--on", "pxd-palette__btn--on", "pxd-dock__more--holds"]) dockMore.classList.toggle(name, folded);
    for (const name of ["pxd-tool--locked", "pxd-dock__btn--locked"]) dockMore.classList.toggle(name, folded && activeLocked);
    const icon = dockMore.querySelector(".bp3-icon");
    if (icon) icon.className = `bp3-icon bp3-icon-${meta?.icon || "more"}`;
    dockMore.setAttribute("aria-label", meta ? `More tools (${meta.label} is on)` : "More tools");
    if (folded) dockMore.setAttribute("data-active-tool", activeTool);
    else dockMore.removeAttribute("data-active-tool");
  };
  let dockFrame = null;
  const scheduleDock = () => {
    if (dockFrame) return;
    // A frame callback that runs immediately (tests) clears dockFrame before this assignment returns.
    let ran = false;
    const handle = timers.frame(() => { ran = true; dockFrame = null; layoutDock({ reuse: true }); });
    dockFrame = ran ? null : handle;
  };
  listen(palette, "pointerenter", () => layoutDock());
  {
    const RO = doc.defaultView?.ResizeObserver || globalThis.ResizeObserver;
    if (typeof RO === "function") {
      try {
        const ro = new RO(() => { dockRoLive = true; dockDirty = true; railDirty = true; scheduleDock(); });
        ro.observe(root);
        ro.observe(palette);
        ro.observe(paletteBar);
        ro.observe(railEl);
        listeners.push(() => ro.disconnect());
      } catch { /* no observer: every scheduled pass measures */ }
    }
  }
  let pendingMap = {};
  const paintPending = () => {
    const mine = pendingMap[activeTool] || {};
    const mark = (node, on) => {
      node.classList.toggle("pxd-dock__chosen", on);
      node.setAttribute("aria-pressed", on ? "true" : "false");
    };
    for (const s of colorOpts.querySelectorAll(".pxd-swatch")) mark(s, Boolean(mine.color) && s.getAttribute("data-color") === mine.color);
    for (const b of lookOpts.querySelectorAll(".pxd-dock__opt")) mark(b, Boolean(mine.look) && b.getAttribute("data-look") === mine.look);
    if (shapeGallery) {
      shapeGallery.setCurrent(mine.shape || "");
      for (const b of shapeOpts.querySelectorAll(".pxd-dock__opt")) mark(b, Boolean(mine.shape) && b.getAttribute("data-shape") === mine.shape);
    }
  };
  const applyDockOptions = () => {
    paintPending();
    const flyout = root.classList.contains("pxd-root--docked") && root.classList.contains("pxd-root--dock-left");
    dockOptions.classList.toggle("pxd-dock__options--flyout", flyout);
    const sets = optionSets.get(activeTool) || [];
    const show = sets.length > 0 && (setting("dock-options") !== false || activeTool === "pen");
    if (show && sets.includes(shapeOpts) && !shapeGallery) { ensureShapeGallery(); paintPending(); }
    if (show && sets.includes(penOpts) && !penBuilt) ensurePenOpts();
    dockOptions.style.display = show ? "" : "none";
    for (const node of new Set([colorOpts, lookOpts, shapeOpts, penOpts])) node.style.display = show && sets.includes(node) ? "" : "none";
    if (!show || !flyout) {
      dockOptions.style.removeProperty?.("--pxd-opt-x");
      dockOptions.style.removeProperty?.("--pxd-opt-y");
      if (dockOptions.hidden) {
        dockOptions.hidden = false;
        dockOptions.removeAttribute("aria-hidden");
      }
    }
  };

  // Board bar visibility for the dock-only layout: near the top edge, or focus inside, or a popover/menu from it is open.
  let boardDock = null;
  let barNear = false;
  let barFocus = false;
  let revealOff = null;
  const barHeld = () => {
    if (popover.isOpen() || crumbMenu || switcherOpen) return true;
    return Boolean(root.querySelector?.(".pxd-menu"));
  };
  const paintBar = () => {
    const dockOnly = root.classList.contains("pxd-root--layout-dock-only");
    toolbar.classList.toggle("pxd-toolbar--hidden", dockOnly && !(barNear || barFocus || barHeld()));
  };
  const setSwitcherOpen = (open) => {
    const next = Boolean(open);
    if (next) closeCrumbPreview();
    if (switcherOpen === next) return;
    switcherOpen = next;
    if (switchBtn) {
      switchBtn.classList.toggle("pxd-crumb__switch--open", next);
      switchBtn.setAttribute("aria-expanded", next ? "true" : "false");
    }
    if (next) on.chromeRebuilt?.();
    paintBar();
  };
  const onRootMove = (event) => {
    const r = root.getBoundingClientRect();
    const near = event.clientY - (r.top || 0) <= REVEAL_PX || Boolean(toolbar.contains?.(event.target));
    if (near === barNear) {
      if (!near && !toolbar.classList.contains("pxd-toolbar--hidden")) paintBar();
      return;
    }
    barNear = near;
    paintBar();
  };
  const onRootLeave = () => { if (!barNear) return; barNear = false; paintBar(); };
  const onBarFocus = () => { barFocus = true; paintBar(); };
  const onBarBlur = () => { barFocus = false; paintBar(); };
  const watchReveal = (on) => {
    if (on && !revealOff) {
      const offs = [];
      for (const [node, type, fn] of [[root, "pointermove", onRootMove], [root, "pointerleave", onRootLeave], [toolbar, "focusin", onBarFocus], [toolbar, "focusout", onBarBlur]]) {
        node.addEventListener(type, fn);
        offs.push(() => node.removeEventListener(type, fn));
      }
      revealOff = () => offs.splice(0).forEach((off) => off());
    } else if (!on && revealOff) {
      revealOff();
      revealOff = null;
      barNear = false;
      barFocus = false;
    }
  };
  const applyControls = () => {
    const rail = setting("controls-position") !== "bar";
    root.classList.toggle("pxd-root--rail", rail);
    railEl.style.display = rail ? "" : "none";
    group3.style.display = rail ? "none" : "";
    const showBadge = setting("show-version-badge") !== false;
    badge.style.display = !rail && showBadge ? "" : "none";
    railBadge.style.display = rail && showBadge ? "" : "none";
    palette.style.display = setting("show-palette") === false ? "none" : "";
    const taskBtn = paletteButtons.get("task");
    if (taskBtn) taskBtn.style.display = setting("task-tool") === false ? "none" : "";
    const layoutSetting = setting("toolbar-layout");
    const layout = LAYOUTS.includes(layoutSetting) ? layoutSetting : "split";
    const docked = layout !== "classic";
    for (const name of LAYOUTS) root.classList.toggle(`pxd-root--layout-${name}`, name === layout);
    root.classList.toggle("pxd-root--docked", docked);
    toolGroup.style.display = docked ? "none" : "";
    const dockSetting = setting("dock-position");
    const own = DOCK_POSITIONS.includes(boardDock) ? boardDock : null;
    const side = own ?? (DOCK_POSITIONS.includes(dockSetting) ? dockSetting : "left");
    for (const name of DOCK_POSITIONS) root.classList.toggle(`pxd-root--dock-${name}`, docked && name === side);
    const styleSetting = setting("dock-style");
    const shape = DOCK_STYLES.includes(styleSetting) ? styleSetting : "pill";
    for (const name of DOCK_STYLES) root.classList.toggle(`pxd-root--dock-${name}`, docked && name === shape);
    root.classList.toggle("pxd-root--dock-labels", docked && setting("dock-labels") === true);
    root.classList.toggle("pxd-root--dense", docked && setting("chrome-density") === "compact");
    watchReveal(layout === "dock-only");
    paintBar();
    applyDockOptions();
    // layoutDock reads offset boxes. Doing it here, inside mount, was the long MessagePort task.
    scheduleDock();
  };

  const toolbarApi = {
    el: toolbar,
    setCrumbs: renderCrumbs,
    refreshBack,
    backButton: backBtn,
    renameCrumb: () => beginCrumbRename(),
    isRenamingCrumb: () => Boolean(renaming),
    setSwitcherOpen,
    switchButton: switchBtn,
    setTool(tool, locked) {
      const isLocked = Boolean(locked);
      for (const [id, b] of toolButtons) {
        b.classList.toggle("pxd-tool--active", id === tool);
        b.classList.toggle("pxd-tool--locked", id === tool && isLocked);
        if (id === tool && isLocked) b.setAttribute("data-tip-state", "locked");
        else b.removeAttribute("data-tip-state");
      }
      activeTool = tool;
      activeLocked = isLocked;
      for (const [id, b] of paletteButtons) {
        b.classList.toggle("pxd-palette__btn--on", id === tool);
        b.classList.toggle("pxd-dock__btn--on", id === tool);
        b.classList.toggle("pxd-tool--locked", id === tool && isLocked);
        b.classList.toggle("pxd-dock__btn--locked", id === tool && isLocked);
        if (id === tool && isLocked) b.setAttribute("data-tip-state", "locked");
        else b.removeAttribute("data-tip-state");
      }
      applyDockOptions();
      paintMore();
      scheduleDock();
    },
    setPending(map) {
      pendingMap = map || {};
      paintPending();
    },
    setPenState(next) {
      penState = { ...penState, ...(next || {}) };
      paintPen();
    },
    layoutDock,
    scheduleDock,
    // SW5-A probe: rail fits skipped on a scheduled pass, context-bar reads and max-width writes.
    layoutStats: () => ({ railSkips, ctxPlacements, ctxMaxWidthWrites }),
    isMoreOpen: () => Boolean(dockMenu || railMenu),
    closeMore: () => { closeDockMenu(); closeRailMenu(); },
    closeMoreOnEscape: (event) => handleDockMenuEscape(event) || handleRailMenuEscape(event),
    setBoardDock(value) {
      const next = DOCK_POSITIONS.includes(value) ? value : null;
      if (next === boardDock) return;
      boardDock = next;
      applyControls();
    },
    setPicture({ on: shown = false, at = "" } = {}) {
      pictureBtn.style.display = shown ? "" : "none";
      if (!shown) return;
      const when = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toLocaleString() : "";
      const text = when ? `Refresh the static picture (last ${when})` : "Refresh the static picture";
      pictureBtn.title = text;
      pictureBtn.setAttribute("aria-label", text);
    },
    setBoardColor(value) {
      let line = null;
      if (PALETTE.includes(value)) line = `var(--pxd-${value}-line)`;
      else if (/^#[0-9a-f]{6}$/i.test(String(value || ""))) line = String(value).toLowerCase();
      if (line) toolbar.style.setProperty("--pxd-board-line", line);
      else toolbar.style.removeProperty("--pxd-board-line");
    },
    // Every camera frame calls this. A text write even of the same label is a DOM mutation, and each one re-ran the
    // board root's :has() invalidation (PhD main board: ~110 ms style recalc per wheel frame).
    setZoom(z) {
      const label = `${Math.round((z || 1) * 100)}%`;
      if (zoomLabel.textContent !== label) zoomLabel.textContent = label;
      if (railZoom.textContent !== label) railZoom.textContent = label;
    },
    setLinkMode(mode) {
      const key = LINK_ICONS[mode] ? mode : "all";
      setIcon(linksBtn, LINK_ICONS[key], LINK_LABELS[key], key);
    },
    setSync(pending) {
      const name = pending === true ? "writing" : pending === false || pending == null ? "idle" : pending;
      const titles = { idle: "Synced", writing: "Saving…", held: "Waiting for Roam…", retrying: "Retrying…", failed: "Couldn't save" };
      const state = titles[name] ? name : "idle";
      sync.classList.remove("pxd-sync--pending", "pxd-sync--writing", "pxd-sync--held", "pxd-sync--retrying", "pxd-sync--failed");
      if (state === "writing") sync.classList.add("pxd-sync--pending", "pxd-sync--writing");
      else if (state !== "idle") sync.classList.add(`pxd-sync--${state}`);
      sync.setAttribute("data-tip-state", state);
      sync.setAttribute("aria-label", titles[state]);
    },
    setFullscreen(on) {
      refreshBack();
      editBtn.style.display = on ? "none" : "";
      railEdit.style.display = on ? "none" : "";
      setIcon(fullBtn, on ? "minimize" : "fullscreen", on ? "Exit fullscreen" : "Fullscreen", on ? "on" : "off");
      fullBtn.classList.toggle("pxd-btn--active", Boolean(on));
      const title = on ? "Minimize" : "Maximize";
      railFull.setAttribute("data-tip-state", on ? "on" : "off");
      railFull.setAttribute("aria-label", title);
      const icon = railFull.querySelector(".bp3-icon");
      if (icon) icon.className = `bp3-icon bp3-icon-${on ? "minimize" : "maximize"}`;
      scheduleDock();
    },
    applyControls,
    // Called on every panel open/close: a floating context bar re-clears the panel now, not at the next pan.
    setPanel(open) {
      addBtn.classList.toggle("pxd-btn--active", Boolean(open));
      addBtn.setAttribute("aria-pressed", open ? "true" : "false");
      if (open && libraryDot) { libraryDot.remove(); libraryDot = null; }
      positionCtx();
    },
    newButton: newBtn,
    setMinimap(open) {
      minimapBtn.classList.toggle("pxd-btn--active", Boolean(open));
      railMinimap.classList.toggle("pxd-btn--active", Boolean(open));
    },
    setFocus(active) { focusBtn.classList.toggle("pxd-btn--active", Boolean(active)); },
    setLens(active) { lensBtn.classList.toggle("pxd-btn--active", Boolean(active)); },
    lensButton: lensBtn,
    setTable(on) {
      const active = Boolean(on);
      tableBtn.classList.toggle("pxd-btn--active", active);
      setIcon(tableBtn, active ? "grid-view" : "th", active ? "Board" : "Table", active ? "on" : "off");
      tableBtn.setAttribute("aria-pressed", active ? "true" : "false");
    },
    setKanban(on) {
      const active = Boolean(on);
      kanbanBtn.classList.toggle("pxd-btn--active", active);
      setIcon(kanbanBtn, active ? "grid-view" : "layout-auto", active ? "Board" : "Kanban", active ? "on" : "off");
      kanbanBtn.setAttribute("aria-pressed", active ? "true" : "false");
    },
    setGallery(on) {
      const active = Boolean(on);
      galleryBtn.classList.toggle("pxd-btn--active", active);
      setIcon(galleryBtn, active ? "grid-view" : "media", active ? "Board" : "Gallery", active ? "on" : "off");
      galleryBtn.setAttribute("aria-pressed", active ? "true" : "false");
    },
    setBackground(state) { popover.setState(state); },
    setLocked(on) {
      const locked = Boolean(on);
      lockBadge.hidden = !locked;
      lockBadge.style.display = locked ? "" : "none";
      root.classList.toggle("pxd-root--locked", locked);
    },
    lockBadge,
    bgButton: bgBtn,
    moreButton: moreBtn,
    linksButton: linksBtn,
  };

  // ---------------------------------------------------------------- background popover
  const popEl = el("div", "pxd-popover pxd-popover--bg pxd-chrome", root);
  popEl.style.display = "none";
  popEl.setAttribute("role", "dialog");
  popEl.setAttribute("aria-label", "Background");
  stopAll(popEl);
  el("div", "pxd-popover__title", popEl, "Background");
  el("div", "pxd-popover__label", popEl, "Pattern");
  const patternSeg = el("div", "pxd-seg pxd-bg__pattern", popEl);
  const patternButtons = new Map();
  for (const pattern of BOARD_PATTERNS) {
    const b = button(patternSeg, "pxd-seg__btn", PATTERN_LABELS[pattern] || pattern, PATTERN_LABELS[pattern] || pattern, () => on.setBackground?.({ bg: pattern }));
    b.dataset.value = pattern;
    b.setAttribute("data-value", pattern);
    tip(b, `bg.pattern.${pattern}`);
    patternButtons.set(pattern, b);
  }
  el("div", "pxd-popover__label", popEl, "Tone");
  const toneWrap = swatches(popEl, (tone) => on.setBackground?.({ bgColor: tone }), { key: "tone", paper: true });
  toneWrap.classList.add("pxd-bg__tones");
  const popFoot = el("div", "pxd-popover__foot", popEl);
  button(popFoot, "pxd-bg__default", "Use as default", "Use this pattern and tone for every board", () => on.useBackgroundAsDefault?.());
  const resetBtn = button(popFoot, "pxd-bg__reset", "Reset", "Clear this board's override", () => on.setBackground?.({ bg: null, bgColor: null }));
  let bgOffs = [];
  const popover = {
    el: popEl,
    isOpen: () => popEl.style.display !== "none",
    open() {
      if (popover.isOpen()) return;
      popEl.style.display = "";
      placeNearAnchor(popEl, bgBtn.getBoundingClientRect(), root, { gap: POPOVER_GAP, skip: bgBtn.closest?.(".pxd-toolbar, .pxd-dock") || null });
      bgBtn.classList.add("pxd-btn--active");
      bgBtn.setAttribute("aria-expanded", "true");
      on.chromeRebuilt?.();
      const onDown = (event) => {
        if (popEl.contains(event.target) || bgBtn.contains(event.target)) return;
        popover.close();
      };
      const onKey = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault?.();
        event.stopPropagation?.();
        popover.close();
      };
      doc.addEventListener("pointerdown", onDown, true);
      doc.addEventListener("keydown", onKey, true);
      bgOffs = [() => doc.removeEventListener("pointerdown", onDown, true), () => doc.removeEventListener("keydown", onKey, true)];
    },
    close() {
      bgOffs.splice(0).forEach((off) => off());
      popEl.style.display = "none";
      bgBtn.classList.remove("pxd-btn--active");
      bgBtn.setAttribute("aria-expanded", "false");
    },
    setState({ pattern, tone, override } = {}) {
      bgState = { pattern: pattern ?? null, tone: tone ?? null, override: Boolean(override) };
      for (const [id, b] of patternButtons) b.classList.toggle("pxd-seg__btn--on", id === bgState.pattern);
      for (const s of toneWrap.querySelectorAll(".pxd-swatch")) {
        const value = s.dataset.tone ?? s.getAttribute("data-tone") ?? "";
        s.classList.toggle("pxd-swatch--on", value === (bgState.tone || ""));
      }
      resetBtn.classList.toggle("pxd-bg__reset--idle", !bgState.override);
      popEl.classList.toggle("pxd-popover--override", bgState.override);
    },
  };
  let bgState = { pattern: null, tone: null, override: false };
  popover.setState(bgState);
  applyControls();

  // ---------------------------------------------------------------- back to content
  const backEl = button(root, "pxd-backtocontent pxd-chrome", "Back to content", "Fit the view back to your cards", () => on.backToContent?.());
  tip(backEl, "backtocontent");
  backEl.style.display = "none";
  for (const type of ["pointerup", "wheel", "keydown", "keyup", "contextmenu"]) listen(backEl, type, (event) => event.stopPropagation());
  const backToContent = {
    el: backEl,
    setVisible(visible) { backEl.style.display = visible ? "" : "none"; },
    isVisible: () => backEl.style.display !== "none",
  };

  // N3: after Fit all on a board too big to fit, "Showing the busiest area" with a Fit all that shows everything at
  // the minimum zoom. Built on first use; the next camera move takes it down (board-view).
  let busyEl = null;
  const busyArea = {
    setVisible(visible) {
      if (!visible && !busyEl) return;
      if (!busyEl) {
        busyEl = el("div", "pxd-busyarea pxd-chrome", root);
        busyEl.setAttribute("role", "status");
        el("span", "pxd-busyarea__text", busyEl, "Showing the busiest area");
        button(busyEl, "pxd-busyarea__all", "Fit all", "Show every card, at the smallest zoom", () => on.fitEverything?.());
        for (const type of ["pointerdown", "pointerup", "wheel", "keydown", "keyup", "contextmenu", "dblclick"]) listen(busyEl, type, (event) => event.stopPropagation());
      }
      busyEl.classList.toggle("pxd-busyarea--on", Boolean(visible));
      busyEl.setAttribute("aria-hidden", visible ? "false" : "true");
    },
    isVisible: () => Boolean(busyEl?.classList.contains("pxd-busyarea--on")),
    el: () => busyEl,
  };

  // ---------------------------------------------------------------- context bar
  const ctx = el("div", "pxd-ctx pxd-chrome", root);
  ctx.style.display = "none";
  stopAll(ctx);
  let ctxAnchor = null; // () => { rect, kind }
  let ctxPopOff = [];
  const closeEdgePops = () => {
    ctxPopOff.splice(0).forEach((off) => off());
    for (const p of ctx.querySelectorAll(".pxd-ctx__pop")) p.remove();
    for (const b of ctx.querySelectorAll(".pxd-ctx__pop-btn")) {
      b.setAttribute("aria-expanded", "false");
      b.classList.remove("pxd-btn--active");
    }
  };
  // One popover at a time, placed like the color picker: clear of the dock, board bar, rail and panels.
  const openEdgePop = (btn, fill) => {
    const wasOpen = btn.getAttribute("aria-expanded") === "true";
    closeCrumbPreview();
    closeDockMenu();
    closeEdgePops();
    if (wasOpen) return;
    const pop = el("div", "pxd-ctx__pop", ctx);
    fill(pop);
    btn.setAttribute("aria-expanded", "true");
    btn.classList.add("pxd-btn--active");
    placeNearAnchor(pop, btn.getBoundingClientRect(), root, { gap: 4, origin: ctx });
    const onDown = (event) => {
      if (pop.contains(event.target) || btn.contains(event.target)) return;
      closeCrumbPreview();
      closeDockMenu();
      closeEdgePops();
    };
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      closeCrumbPreview();
      closeDockMenu();
      closeEdgePops();
    };
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("keydown", onKey, true);
    ctxPopOff = [
      () => doc.removeEventListener("pointerdown", onDown, true),
      () => doc.removeEventListener("keydown", onKey, true),
    ];
  };

  const buildCtx = (kind, model) => {
    closeCrumbPreview();
    closeDockMenu();
    closeEdgePops();
    ctx.replaceChildren();
    on.chromeRebuilt?.();
    ctx.dataset.kind = kind;
    ctx.setAttribute("data-kind", kind);
    const row = el("div", "pxd-ctx__row", ctx);
    const btn = (cls, icon, label, title, fn) => iconButton(row, `pxd-ctx__btn ${cls}`, icon, label, title, fn);
    const seg = (cls, options, current, fn, parent = row) => {
      const wrap = el("div", `pxd-seg ${cls}`, parent);
      for (const [value, label, title, icon] of options) {
        const b = button(wrap, `pxd-seg__btn${value === current ? " pxd-seg__btn--on" : ""}${icon ? " pxd-iconbtn" : ""}`, icon ? "" : label, title || label, () => fn(value));
        if (icon) {
          b.setAttribute("aria-label", title || label);
          const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
          i.setAttribute("aria-hidden", "true");
        }
        b.dataset.value = String(value);
        tip(b, `${cls.replace(/^pxd-ctx__/, "ctx.")}.${value}`);
      }
      return wrap;
    };
    // Optional 1.2 buttons: each is skipped when its callback is missing.
    const opt = (name, cls, icon, label, title, fn) => { if (typeof on[name] === "function") btn(cls, icon, label, title, fn); };
    const optSeg = (name, cls, options, fn) => { if (typeof on[name] === "function") seg(cls, options, null, fn); };
    const pinButton = (pinned) => opt("pin", "pxd-ctx__pin-toggle", pinned ? "unpin" : "pin", pinned ? "Unpin" : "Pin", pinned ? "Unpin: allow moving and resizing again" : "Pin: lock position and size", () => on.pin(!pinned));
    const TIDY = [["grid", "Grid", "Tidy into a grid", "grid"], ["row", "Row", "Tidy into a row", "drag-handle-horizontal"], ["column", "Column", "Tidy into a column", "drag-handle-vertical"]];
    const iconBtn = (cls, icon, label, title, fn) => btn(cls, icon, label, title, fn);
    switch (kind) {
      case "card":
      case "cards": {
        if (kind === "card") {
          const picker = el("div", "pxd-ctx__picker", ctx);
          picker.style.display = "none";
          let pickerBuilt = false;
          const colorBtn = iconBtn("pxd-ctx__color", "tint", "Color", "Color", () => {
            if (!pickerBuilt) {
              const tagOpts = {};
              if (typeof on.onTag === "function") {
                tagOpts.onTag = (name) => { on.onTag(name); picker.style.display = "none"; };
                if (typeof on.onGear === "function") tagOpts.onGear = (flag) => { on.onGear(flag); };
                tagOpts.tagMode = typeof on.tagMode === "function" ? on.tagMode() === true : false;
              }
              if (model?.kind === "highlight" && typeof on.setHighlightColor === "function") {
                tagOpts.onHighlight = (name) => { on.setHighlightColor(name); picker.style.display = "none"; };
              }
              const pickerOpts = tagOpts.onTag || tagOpts.onHighlight ? tagOpts : undefined;
              picker.append(buildColorPicker(doc, (c) => { on.setColor?.(c); picker.style.display = "none"; }, listen, pickerOpts));
              pickerBuilt = true;
            }
            picker.style.display = picker.style.display === "none" ? "" : "none";
            // The bar is nearly as wide as the board. Anchoring on it drops the picker past the right edge.
            if (picker.style.display !== "none") placeNearAnchor(picker, colorBtn.getBoundingClientRect(), root, { gap: 4, origin: ctx });
          });
          const closed = model?.kind === "note" || model?.kind === "block" ? !model?.kids : model?.open === false;
          iconBtn(
            "pxd-ctx__expand",
            closed ? "expand-all" : "collapse-all",
            closed ? "Expand children" : "Collapse children",
            closed ? "Show children" : "Hide children",
            () => on.toggleOpen?.(),
          );
          const n = Number(model?.refs) || 0;
          const refs = iconBtn("pxd-ctx__refs", "link", "References", `${n} ${n === 1 ? "reference" : "references"}`, () => on.showRefs?.());
          el("span", "pxd-ctx__refs-count", refs, String(n));
        }
        swatches(row, (c) => on.setColor?.(c));
        if (kind === "card") {
          btn("pxd-ctx__edit", "edit", "Edit", "Edit (Enter)", () => on.edit?.());
          btn("pxd-ctx__sidebar", "panel-stats", "Open in sidebar", "Open in the right sidebar", () => on.openSidebar?.());
          btn("pxd-ctx__collapse", model?.collapsed ? "expand-all" : "collapse-all", model?.collapsed ? "Expand" : "Collapse", "Collapse to title", () => on.collapse?.());
          btn("pxd-ctx__related", "diagram-tree", "Related…", "Show related pages and blocks", () => on.related?.());
          pinButton(Boolean(model?.pinned));
          opt("fitHeight", "pxd-ctx__fit-height", "arrows-vertical", "Fit height", "Grow or shrink the card to its text", () => on.fitHeight());
          opt("copyRef", "pxd-ctx__copy-ref", "clipboard", "Copy ref", "Copy a block or page reference", () => on.copyRef());
          opt("duplicate", "pxd-ctx__duplicate", "duplicate", "Duplicate", "Duplicate (Cmd D)", () => on.duplicate());
          opt("sendTo", "pxd-ctx__send-to", "send-to", "Send to board…", "Move into another board", () => on.sendTo());
          if (NOTE_KINDS.includes(model?.kind)) opt("expandOutline", "pxd-ctx__mindmap", "layout-hierarchy", "Mind map", "Expand the children as a mind map", () => on.expandOutline());
          if (model?.kind === "image" || (model?.kind === "highlight" && model?.highlight?.image === true)) btn("pxd-ctx__mark-region", "highlight", "Mark region", "Drag a rectangle on this image", () => on.markRegion?.());
          if (model?.kind === "highlight") btn("pxd-ctx__open-reader", "document-open", "Open in reader", "Open this highlight in the PDF reader", () => on.openInReader?.());
          opt("selectSameColor", "pxd-ctx__same-color", "full-circle", "Select same color", "Select every item of this color", () => on.selectSameColor());
          opt("selectConnected", "pxd-ctx__connected", "flows", "Select connected", "Select items linked to this one", () => on.selectConnected());
        } else {
          seg("pxd-ctx__align", [["left", "L", "Align left", "alignment-left"], ["center", "C", "Align centers", "alignment-horizontal-center"], ["right", "R", "Align right", "alignment-right"], ["top", "T", "Align top", "alignment-top"], ["middle", "M", "Align middles", "alignment-vertical-center"], ["bottom", "B", "Align bottom", "alignment-bottom"]], null, (v) => on.align?.(v));
          seg("pxd-ctx__distribute", [["h", "H", "Distribute horizontally", "horizontal-distribution"], ["v", "V", "Distribute vertically", "vertical-distribution"]], null, (v) => on.distribute?.(v));
          btn("pxd-ctx__wrap", "group-objects", "Wrap in section", "Wrap in a new section (Cmd G)", () => on.wrap?.());
          btn("pxd-ctx__wrap-board", "folder-new", "Move into new board", "Move the selection into a new nested board", () => on.wrapBoard?.());
          optSeg("tidy", "pxd-ctx__tidy", TIDY, (v) => on.tidy(v));
          optSeg("sameSize", "pxd-ctx__same-size", [["width", "W", "Same width"], ["height", "H", "Same height"], ["both", "WH", "Same width and height"]], (v) => on.sameSize(v));
          if (model?.canFitHeight) opt("fitHeight", "pxd-ctx__fit-height", "arrows-vertical", "Fit height", "Grow or shrink the cards to their content", () => on.fitHeight());
          opt("fold", "pxd-ctx__fold", model?.anyCollapsed ? "expand-all" : "collapse-all", model?.anyCollapsed ? "Unfold" : "Fold", model?.anyCollapsed ? "Expand the collapsed cards" : "Collapse the cards to titles", () => on.fold(!model?.anyCollapsed));
          pinButton(Boolean(model?.allPinned));
          opt("duplicate", "pxd-ctx__duplicate", "duplicate", "Duplicate", "Duplicate (Cmd D)", () => on.duplicate());
          opt("saveViewSelection", "pxd-ctx__save-view", "camera", "Save view", "Save a view of the selection", () => on.saveViewSelection());
        }
        if (kind === "card" && model?.refLinks > 0) opt("pinRefs", "pxd-ctx__pin-refs", "new-link", "Pin ref arrows", "Turn the faint ref arrows on this card into connections", () => on.pinRefs());
        btn("pxd-ctx__delete pxd-btn--danger", "trash", "Delete", "Delete (Del)", () => on.delete?.());
        break;
      }
      case "board":
        swatches(row, (c) => on.setColor?.(c));
        btn("pxd-ctx__open-board", "document-open", "Open", "Open this board (Enter)", () => on.openBoard?.());
        opt("openOwnPage", "pxd-ctx__own-page", "document", "Own page", "Open nested board in its own page", () => on.openOwnPage());
        if (model?.enhanced) btn("pxd-ctx__rename-board", "edit", "Rename board", "Rename the board", () => on.renameBoard?.());
        btn("pxd-ctx__sidebar", "panel-stats", "Open in sidebar", "Open in the right sidebar", () => on.openSidebar?.());
        btn("pxd-ctx__delete pxd-btn--danger", "trash", "Delete", "Delete (Del)", () => on.delete?.());
        break;
      case "section":
        swatches(row, (c) => on.setColor?.(c));
        btn("pxd-ctx__rename", "edit", "Rename", "Rename (Enter)", () => on.rename?.());
        btn("pxd-ctx__contents", "multi-select", "Select contents", "Select the section's members", () => on.selectContents?.());
        opt("selectAllInSection", "pxd-ctx__all-in-section", "select", "Select all in section", "Select everything inside the section", () => on.selectAllInSection());
        opt("selectSameColor", "pxd-ctx__same-color", "full-circle", "Select same color", "Select every item of this color", () => on.selectSameColor());
        opt("selectConnected", "pxd-ctx__connected", "flows", "Select connected", "Select items linked to this one", () => on.selectConnected());
        opt("collapseSection", "pxd-ctx__collapse-section", model?.collapsed ? "expand-all" : "collapse-all", model?.collapsed ? "Expand" : "Collapse", model?.collapsed ? "Expand the section" : "Collapse to the title", () => on.collapseSection?.());
        opt("sectionNote", "pxd-ctx__section-note", model?.hasNote ? "cross" : "annotation", model?.hasNote ? "Remove note" : "Description", model?.hasNote ? "Remove the section description" : "Add a description line", () => on.sectionNote?.());
        opt("lockSection", "pxd-ctx__lock", model?.locked ? "unlock" : "lock", model?.locked ? "Unlock" : "Lock", model?.locked ? "Unpin everything inside" : "Pin the section and everything inside", () => on.lockSection?.(!model?.locked));
        opt("presentSection", "pxd-ctx__present-section", "presentation", "Present", "Present this section", () => on.presentSection?.());
        opt("fitSection", "pxd-ctx__fit-section", "zoom-to-fit", "Fit to contents", "Resize the section around its cards", () => on.fitSection());
        opt("toggleFit", "pxd-ctx__auto-fit", "automatic-updates", model?.autofit ? "Auto-fit: on" : "Auto-fit: off", "Keep the section sized to its cards", () => on.toggleFit());
        optSeg("tidy", "pxd-ctx__tidy", TIDY, (v) => on.tidy(v));
        opt("foldAll", "pxd-ctx__fold-all", "collapse-all", "Fold all", "Collapse every card in the section", () => on.foldAll(true));
        pinButton(Boolean(model?.pinned));
        btn("pxd-ctx__delete pxd-btn--danger", "trash", "Delete frame", "Delete the frame, keep the cards (Del). Shift+Del deletes contents too", () => on.delete?.());
        break;
      case "text":
        swatches(row, (c) => on.setColor?.(c));
        seg("pxd-ctx__size", FONT_SIZES.map((s, i) => [s, ["S", "M", "L", "XL"][i], `${s}px`]), model?.fontSize || 24, (v) => on.setFontSize?.(v));
        btn("pxd-ctx__delete pxd-btn--danger", "trash", "Delete", "Delete (Del)", () => on.delete?.());
        break;
      case "edge": {
        // Direction, label, color, delete stay on the row. Style, width and the palette open from one button each.
        seg("pxd-ctx__dir", [["one", "→", "One way"], ["two", "↔", "Two way"], ["none", "—", "No arrow"]], model?.dir, (v) => on.edgeDir?.(v));
        const popBtn = (cls, icon, label, title, fill) => {
          const b = iconBtn(`pxd-ctx__pop-btn ${cls}`, icon, label, title, () => openEdgePop(b, fill));
          b.setAttribute("aria-haspopup", "menu");
          b.setAttribute("aria-expanded", "false");
          return b;
        };
        popBtn("pxd-ctx__style", "style", "Style", "Line and route", (pop) => {
          seg("pxd-ctx__dash", [["solid", "Solid", "Solid", "minus"], ["dashed", "Dashed", "Dashed", "slash"], ["animated", "Animated", "Animated", "pulse"]], model?.dash, (v) => { closeEdgePops(); on.dash?.(v); }, pop);
          seg("pxd-ctx__route", [["curve", "Curve", "Curve", "path"], ["straight", "Straight", "Straight", "flow-linear"], ["elbow", "Elbow", "Elbow", "step-chart"]], model?.route, (v) => { closeEdgePops(); on.route?.(v); }, pop);
        });
        popBtn("pxd-ctx__width", "minus", "Width", "Line width", (pop) => {
          seg("pxd-ctx__weight", [[1, "1"], [2, "2"], [3, "3"], [4, "4"]], model?.weight, (v) => { closeEdgePops(); on.weight?.(v); }, pop);
        });
        const colorBtn = button(row, "pxd-iconbtn pxd-ctx__btn pxd-ctx__pop-btn pxd-ctx__color", "", "Color", () => openEdgePop(colorBtn, (pop) => {
          swatches(pop, (c) => { closeEdgePops(); on.setColor?.(c); });
        }));
        colorBtn.setAttribute("aria-haspopup", "menu");
        colorBtn.setAttribute("aria-expanded", "false");
        tip(colorBtn, "ctx.edge-color");
        const named = typeof model?.color === "string" && PALETTE.includes(model.color);
        el("span", `pxd-ctx__dot${named ? ` pxd-c-${model.color}` : " pxd-ctx__dot--none"}`, colorBtn);
        btn("pxd-ctx__label", "tag", "Label", "Edit the label", () => on.label?.());
        btn("pxd-ctx__delete pxd-btn--danger", "trash", "Delete", "Delete (Del)", () => on.delete?.());
        popBtn("pxd-ctx__edge-more", "more", "More", "More arrow actions", (pop) => {
          const item = (cls, icon, label, title, fn) => {
            const b = button(pop, `pxd-ctx__more-item ${cls}`, "", title, () => { closeEdgePops(); fn(); });
            const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
            i.setAttribute("aria-hidden", "true");
            el("span", "pxd-ctx__more-label", b, label);
          };
          item("pxd-ctx__flip", "swap-horizontal", "Flip", "Swap endpoints", () => on.flip?.());
          if (model?.fromBlock || model?.toBlock) item("pxd-ctx__unblock", "document", "Page", "Connect to the page instead of a block", () => on.unblock?.());
          item("pxd-ctx__notes", "annotation", "Notes", "Open the connection block in the sidebar", () => on.notes?.());
          item("pxd-ctx__write", "inheritance", "Write to graph", "Create an attribute on the source", () => on.writeToGraph?.());
        });
        // v3.50: a slim second row names each end and opens an outline to anchor it on a child block.
        const ends = model?.endpoints;
        if (ends && (ends.from || ends.to)) {
          const wrap = el("div", "pxd-ctx__ends", ctx);
          const pill = (end, desc) => {
            const cls = `pxd-ctx__end-btn pxd-ctx__end-${end}${desc.isBlock ? " pxd-ctx__end-btn--block" : ""}`;
            const title = `${end === "from" ? "Start" : "End"}: ${desc.fullTitle || desc.blockLabel || ""}`;
            if (!desc.canPick) {
              const s = el("span", `${cls} pxd-ctx__end-btn--static`, wrap);
              s.setAttribute("title", title);
              el("span", "pxd-ctx__end-label", s, desc.blockLabel || "");
              return s;
            }
            const b = el("button", `${cls} pxd-ctx__pop-btn`, wrap);
            b.type = "button";
            tip(b, end === "from" ? "ctx.edge-from" : "ctx.edge-to");
            b.setAttribute("aria-label", title);
            b.setAttribute("aria-haspopup", "menu");
            b.setAttribute("aria-expanded", "false");
            el("span", "pxd-ctx__end-label", b, desc.blockLabel || "");
            el("span", "pxd-ctx__end-caret", b, "▾").setAttribute("aria-hidden", "true");
            listen(b, "pointerdown", (event) => event.stopPropagation());
            listen(b, "click", (event) => {
              event.preventDefault();
              event.stopPropagation();
              openEdgePop(b, (pop) => {
                pop.classList.add("pxd-ctx__pop--ep");
                renderEndpointPicker(pop, {
                  doc,
                  desc,
                  listen,
                  loadTree: () => on.loadEdgeEndTree?.(end),
                  onPick: (blockUid) => { closeEdgePops(); on.setEdgeEnd?.(end, blockUid); },
                  onLayout: () => { if (pop.isConnected !== false) placeNearAnchor(pop, b.getBoundingClientRect(), root, { gap: 4, origin: ctx }); },
                });
              });
            });
            return b;
          };
          if (ends.from) pill("from", ends.from);
          const arrow = el("span", "pxd-ctx__end-arrow", wrap, model?.dir === "two" ? "↔" : model?.dir === "none" ? "—" : "→");
          arrow.setAttribute("aria-hidden", "true");
          if (ends.to) pill("to", ends.to);
        }
        break;
      }
      case "link": {
        const list = el("div", "pxd-ctx__sources", row);
        for (const s of model?.sources || []) {
          const b = button(list, "pxd-ctx__source", (s.string || s.uid || "").slice(0, 60), "Open in the sidebar", () => on.openSource?.(s.uid));
          b.dataset.uid = s.uid;
        }
        btn("pxd-ctx__pin", "new-link", "Pin as connection", "Create a board connection from this link", () => on.pinLink?.());
        if (model?.kind === "attr") btn("pxd-ctx__unlink-graph pxd-btn--danger", "cross", "Remove link from graph", "Take this link's attribute off the source block", () => on.removeGraphLink?.());
        break;
      }
      default:
        break;
    }
    // Buttons whose meaning flips carry the state the tooltip table keys on (`id:on`).
    const flip = (cls, active) => row.querySelector(`.${cls}`)?.setAttribute("data-tip-state", active ? "on" : "off");
    const closedKids = model?.kind === "note" || model?.kind === "block" ? !model?.kids : model?.open === false;
    flip("pxd-ctx__expand", !closedKids);
    flip("pxd-ctx__collapse", Boolean(model?.collapsed));
    flip("pxd-ctx__pin-toggle", Boolean(model?.pinned ?? model?.allPinned));
    flip("pxd-ctx__fold", Boolean(model?.anyCollapsed));
    flip("pxd-ctx__lock", Boolean(model?.locked));
    flip("pxd-ctx__section-note", Boolean(model?.hasNote));
    flip("pxd-ctx__collapse-section", Boolean(model?.collapsed));
    flip("pxd-ctx__auto-fit", Boolean(model?.autofit));
  };

  // The bar is one row. Tools that do not fit the visible board width move behind a "…" button that opens them as a menu.
  const CTX_MORE_W = 28;
  const CTX_BAR_PAD = 14;
  const closeCtxMore = () => {
    for (const m of ctx.querySelectorAll(".pxd-ctx__more-menu")) m.remove();
    ctx.querySelector(".pxd-ctx__more")?.setAttribute("aria-expanded", "false");
  };
  const openCtxMore = (hidden) => {
    closeCtxMore();
    const menu = el("div", "pxd-ctx__more-menu", ctx);
    for (const node of hidden) {
      const buttons = node.tagName === "BUTTON" ? [node] : [...node.querySelectorAll("button")];
      for (const src of buttons) {
        const label = src.getAttribute("aria-label") || src.getAttribute("title") || src.textContent || "";
        const item = button(menu, "pxd-ctx__more-item", label, label, () => { closeCtxMore(); src.click(); });
        if (src.classList.contains("pxd-btn--danger")) item.classList.add("pxd-btn--danger");
      }
    }
    ctx.querySelector(".pxd-ctx__more")?.setAttribute("aria-expanded", "true");
  };
  const fitCtxRow = (limit) => {
    const row = ctx.querySelector(".pxd-ctx__row");
    if (!row) return;
    const more = row.querySelector(".pxd-ctx__more");
    const kids = [...row.children].filter((k) => k !== more);
    // Hidden tools keep the width they had, so a repeat pass changes nothing when the fit is the same.
    const widths = kids.map((k) => (k.getAttribute("data-ctx-overflow") ? Number(k.getAttribute("data-ctx-w")) || 0 : k.offsetWidth || 0));
    if (!widths.some((w) => w > 0)) return;
    const avail = limit - CTX_BAR_PAD;
    const total = widths.reduce((sum, w) => sum + w, 0) + 4 * (kids.length - 1);
    let keep = kids.length;
    if (total > avail) {
      let used = CTX_MORE_W;
      keep = 0;
      while (keep < kids.length - 1 && used + 4 + widths[keep] <= avail) { used += 4 + widths[keep]; keep++; }
    }
    const now = kids.findIndex((k) => k.getAttribute("data-ctx-overflow"));
    if ((now < 0 ? kids.length : now) === keep) return;
    // Same estimate as last time, already trimmed further to the drawn width: nothing to redo.
    if (now >= 0 && now < keep && Number(row.getAttribute("data-ctx-est")) === keep) return;
    closeCtxMore();
    more?.remove();
    kids.forEach((k, idx) => {
      if (idx < keep) { if (k.getAttribute("data-ctx-overflow")) { k.style.display = ""; k.removeAttribute("data-ctx-overflow"); k.removeAttribute("data-ctx-w"); } return; }
      k.style.display = "none";
      k.setAttribute("data-ctx-overflow", "1");
      k.setAttribute("data-ctx-w", String(widths[idx]));
    });
    if (keep >= kids.length) return;
    const hidden = kids.slice(keep);
    const btn = iconButton(row, "pxd-ctx__btn pxd-ctx__more", "more", "More tools", "More tools", () => {
      if (ctx.querySelector(".pxd-ctx__more-menu")) closeCtxMore(); else openCtxMore(hidden);
    });
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    // The estimate above uses a 4 px gap; the real bar can come out wider (gaps, padding). Hide one more tool
    // while the drawn bar still runs past the limit (onto the rail), never below one tool.
    // One read of the drawn width; each hidden tool frees its width plus a gap (no layout read per step).
    row.setAttribute("data-ctx-est", String(keep));
    let excess = (ctx.offsetWidth || 0) - limit;
    let guard = keep;
    while (guard > 1 && excess > 0) {
      guard -= 1;
      const k = kids[guard];
      k.style.display = "none";
      k.setAttribute("data-ctx-overflow", "1");
      k.setAttribute("data-ctx-w", String(widths[guard]));
      hidden.unshift(k);
      excess -= widths[guard] + 6;
    }
  };

  let bridgeX = "";
  let bridgeW = "";
  let ctxMaxWidth = null;
  let ctxPlacements = 0;
  let ctxMaxWidthWrites = 0;
  // SW5-A: every box the placement needs is read in one batch before the first style write (max-width, the row fit):
  // the obstacle boxes (minimap, rail, dock, its options) used to be read after fitCtxRow's writes, a second forced
  // layout (142 ms on fullscreen-in). Absent or hidden chrome (properties, panel, reader) is not read at all.
  const positionCtx = () => {
    if (ctx.style.display === "none" || !ctxAnchor) return;
    const a = ctxAnchor();
    if (!a) { ctx.style.display = "none"; return; }
    const rootRect = root.getBoundingClientRect();
    const W = rootRect.width || 0;
    const Hroot = rootRect.height || 0;
    const gap = a.kind === "edge" ? CTX_EDGE_CLEARANCE : CTX_GAP + CTX_PORT_CLEAR;
    const gapBelow = a.kind === "edge" ? CTX_EDGE_CLEARANCE : CTX_GAP + CTX_BOTTOM_PORT_CLEAR;
    // The bar never covers the toolbar (two rows tall) or an open side panel: it flips below / stays left of them.
    ctxPlacements += 1;
    const tb = toolbar.getBoundingClientRect();
    const rawProps = root.querySelector?.(".pxd-props");
    const propsEl = rawProps && !rawProps.classList?.contains?.("pxd-props--embedded") && rawProps.style?.display !== "none" && !rawProps.hidden ? rawProps : null;
    const propsBox = propsEl ? propsEl.getBoundingClientRect() : null;
    const propsRight = propsBox?.width ? propsBox.right - (rootRect.left || 0) : 0;
    const propsBot = propsBox?.height ? propsBox.bottom - (rootRect.top || 0) : 0;
    const topLimit = tb.height ? Math.max(CTX_MARGIN, tb.bottom - (rootRect.top || 0) + CTX_MARGIN) : CTX_MARGIN;
    const railBox = railEl.style.display !== "none" ? railEl.getBoundingClientRect() : null;
    const railClear = railBox?.width ? Math.max(0, rootRect.right - railBox.left) : 0;
    const panelEl = root.querySelector?.(".pxd-panel");
    const pr = panelEl && panelEl.style?.display !== "none" && !panelEl.hidden ? panelEl.getBoundingClientRect() : null;
    // The format bar is placed with left, so a CSS right offset would crush it. The open
    // reader is the same kind of right-edge obstacle as the side panel.
    // Stacked under a narrow board, the reader is a bottom edge instead (its left is the root's left, which used
    // to leave the bar no room at all: a lone "…").
    const readEl = root.classList?.contains?.("pxd-root--read") ? root.querySelector?.(".pxd-read") : null;
    const readEdge = readEl ? readerLimit(rootRect, readEl.getBoundingClientRect()) : null;
    const stops = [];
    if (pr?.width) stops.push(pr.left - (rootRect.left || 0));
    if (readEdge?.right != null) stops.push(readEdge.right);
    const room = stops.length ? Math.min(W, ...stops) : W;
    const H = readEdge?.bottom != null ? Math.min(Hroot, readEdge.bottom) : Hroot;
    // R10 UI polish: account for the left tool rail (.pxd-dock) as a hard left bound before sizing/placing the bar.
    const dockEl = palette.style.display !== "none" ? palette : null;
    const dockLeft = root.classList?.contains?.("pxd-root--dock-left");
    const barBox = dockEl ? (paletteBar.getBoundingClientRect?.() || null) : null;
    const db = dockEl ? (barBox || palette.getBoundingClientRect?.() || null) : null;
    const leftLimit = dockEl && (dockLeft || (db && db.height > db.width))
      ? leftDockClearance(db, rootRect, { margin: CTX_MARGIN })
      : CTX_MARGIN;
    // The minimap, zoom rail, tool bar (.pxd-dock) and any open options flyout are hard obstacles. Read here, before
    // the bar is sized; none of them moves when the bar does.
    const asRoot = (node, box) => {
      if (!node || node.style?.display === "none") return null;
      const b = box || node.getBoundingClientRect?.();
      if (!b?.width || !b?.height) return null;
      return { left: b.left - (rootRect.left || 0), top: b.top - (rootRect.top || 0), right: b.right - (rootRect.left || 0), bottom: b.bottom - (rootRect.top || 0) };
    };
    const dockBox = dockEl ? (asRoot(paletteBar, barBox) || (dockLeft ? asRoot(palette) : null)) : null;
    const blocks = [asRoot(minimap), railBox ? asRoot(railEl, railBox) : null, dockBox, dockEl ? asRoot(dockOptions) : null].filter(Boolean);
    // A bar wider than the space left of the panel or the reader wraps into more rows instead of covering them.
    // The arrow bar is also capped, so the row of popover buttons stays short on a wide board.
    const edgeBar = ctx.dataset.kind === "edge";
    const panelCap = stops.length && room > leftLimit + CTX_MARGIN ? room - leftLimit - CTX_MARGIN : null;
    const cap = edgeBar ? Math.min(EDGE_BAR_MAX, panelCap ?? EDGE_BAR_MAX) : panelCap;
    const maxW = cap == null ? "" : `${Math.round(cap)}px`;
    if (maxW !== ctxMaxWidth || ctx.style.maxWidth !== maxW) { ctxMaxWidth = maxW; ctxMaxWidthWrites += 1; ctx.style.maxWidth = maxW; }
    const fullAvailW = Math.max(120, (cap == null ? W - railClear - leftLimit - CTX_MARGIN : cap));
    fitCtxRow(fullAvailW);
    let barW = ctx.offsetWidth || 320;
    let barH = ctx.offsetHeight || 36;
    const rightLimit = stops.length ? room : Math.max(leftLimit + barW + CTX_MARGIN, W - railClear);
    let top = a.rect.y - gap - barH;
    if (top < topLimit) top = a.rect.y + a.rect.h + gapBelow; // flip below near the top edge
    if (top + barH > H - CTX_MARGIN && a.rect.y - gap - barH >= topLimit) top = a.rect.y - gap - barH;
    // Never below the board area's bottom edge (a stacked reader starts there).
    if (top + barH > H - CTX_MARGIN) top = H - CTX_MARGIN - barH;
    top = Math.max(top, topLimit); // a card panned under the toolbar: the bar sits at the toolbar's edge, never over it
    let left = a.rect.x + a.rect.w / 2 - barW / 2;
    left = Math.max(leftLimit, Math.min(left, rightLimit - barW - CTX_MARGIN));
    // An open Properties panel sits under the toolbar on the left. Push the bar below it, or to its right.
    if (propsBox?.height && left < propsRight && top < propsBot) {
      const below = propsBot + CTX_MARGIN;
      if (below + barH <= H - CTX_MARGIN) top = Math.max(top, below);
      else left = Math.max(left, propsRight + CTX_MARGIN);
    }
    // The tool dock is never covered: above the card or dock when horizontal; stepped right via hard bounds when on the left.
    if (db?.width && db?.height && !dockLeft) {
      const dock = { left: db.left - (rootRect.left || 0), top: db.top - (rootRect.top || 0), right: db.right - (rootRect.left || 0), bottom: db.bottom - (rootRect.top || 0) };
      const placed = avoidDock({ left, top, w: barW, h: barH }, { card: a.rect, dock, gap, topLimit, margin: CTX_MARGIN });
      top = placed.top;
    }
    if (a.kind !== "edge" && blocks.length) {
      const placed = avoidObstacles({ left, top, w: barW, h: barH }, blocks, { topLimit, margin: CTX_MARGIN, bounds: { right: rightLimit, bottom: H } });
      left = Math.max(leftLimit, placed.left);
      top = placed.top;
    }
    // Arrow: above the midpoint, then below, then beside, missing both end cards and the label.
    // A card bar uses the same search when its usual spot covers another card, its own card, or any hard chrome.
    const cardBox = (c) => (c && c.w > 0 && c.h > 0
      ? { left: c.x - PORT_REACH.x, top: c.y - PORT_REACH.y, right: c.x + c.w + PORT_REACH.x, bottom: c.y + c.h + PORT_REACH.y }
      : null);
    const labelBox = (r) => (r && r.w > 0 && r.h > 0
      ? { left: r.x - 4, top: r.y - 4, right: r.x + r.w + 4, bottom: r.y + r.h + 4 }
      : null);
    const soft = [...(a.cards || []).map(cardBox), labelBox(a.label)].filter(Boolean);
    const coversBox = (l, t, w, h, o) => l < o.right && o.left < l + w && t < o.bottom && o.top < t + h;
    const covers = (l, t, o) => coversBox(l, t, barW, barH, o);
    // R10 Y3-4 + R10 polish: never land on own card, left dock, or cover a neighbour below when beside fits (even compacted).
    const own = a.kind !== "edge" && a.rect?.w > 1 && a.rect?.h > 1 ? { left: a.rect.x, top: a.rect.y, right: a.rect.x + a.rect.w, bottom: a.rect.y + a.rect.h } : null;
    if (a.kind === "edge" || soft.some((o) => covers(left, top, o)) || (own && covers(left, top, own)) || blocks.some((o) => covers(left, top, o)) || left < leftLimit) {
      const hard = [...blocks];
      if (tb.height) hard.push({ left: tb.left - (rootRect.left || 0), top: tb.top - (rootRect.top || 0), right: tb.right - (rootRect.left || 0), bottom: tb.bottom - (rootRect.top || 0) });
      if (propsBox?.height) hard.push({ left: propsBox.left - (rootRect.left || 0), top: propsBox.top - (rootRect.top || 0), right: propsRight, bottom: propsBot });
      const searchOpts = {
        anchor: a.rect,
        soft,
        hard,
        gap,
        gapBelow,
        margin: CTX_MARGIN,
        reach: a.kind === "edge" ? Infinity : 120,
        bounds: { left: leftLimit, top: topLimit, right: rightLimit - CTX_MARGIN, bottom: H - CTX_MARGIN },
      };
      let placed = placeBarClear({ w: barW, h: barH }, searchOpts);
      if (a.kind !== "edge" && placed?.where === "fallback" && soft.some((o) => coversBox(placed.left, placed.top, barW, barH, o))) {
        const beside = chooseBesideRoom({ anchor: a.rect, leftLimit, rightLimit, gap, margin: CTX_MARGIN, minWidth: 140 });
        if (beside && beside.room < barW) {
          fitCtxRow(beside.room);
          const cw = ctx.offsetWidth || Math.min(barW, beside.room);
          const ch = ctx.offsetHeight || barH;
          const compact = placeBarClear({ w: cw, h: ch }, searchOpts);
          const compactClear = compact && !soft.some((o) => coversBox(compact.left, compact.top, cw, ch, o))
            && !hard.some((o) => coversBox(compact.left, compact.top, cw, ch, o))
            && (!own || !coversBox(compact.left, compact.top, cw, ch, own));
          if (compactClear) {
            placed = compact;
            barW = cw;
            barH = ch;
          } else {
            fitCtxRow(fullAvailW);
          }
        }
      }
      left = placed.left;
      top = placed.top;
    }
    ctx.style.left = `${Math.round(left)}px`;
    ctx.style.top = `${Math.round(top)}px`;
    const isBeside = a.kind !== "edge" && (left >= a.rect.x + a.rect.w - 1 || left + barW <= a.rect.x + 1);
    ctx.classList.toggle("pxd-ctx--below", !isBeside && top > a.rect.y);
    ctx.classList.toggle("pxd-ctx--beside", isBeside);
    // R8 M1-d: a card bar's hover bridge lies only between the bar and its own card: across the span where the two
    // overlap (the stylesheet draws it on the side facing the card). It used to run the bar's whole width plus 8 px on
    // both sides and covered the first line of the card next to it. The arrow bar keeps its full-width bridge.
    let bx = -8;
    let bw = barW + 16;
    if (a.kind !== "edge") {
      const l = Math.max(left, a.rect.x);
      const r = Math.min(left + barW, a.rect.x + a.rect.w);
      bx = r > l ? l - left : 0;
      bw = Math.max(0, r - l);
    }
    const bxs = `${Math.round(bx)}px`;
    const bws = `${Math.round(bw)}px`;
    if (bxs !== bridgeX) { bridgeX = bxs; ctx.style.setProperty("--pxd-ctx-bridge-x", bxs); }
    if (bws !== bridgeW) { bridgeW = bws; ctx.style.setProperty("--pxd-ctx-bridge-w", bws); }
    on.ctxPlaced?.();
  };

  const ctxApi = {
    el: ctx,
    show(kind, model, anchor) {
      buildCtx(kind, model);
      ctxAnchor = anchor;
      ctx.style.display = "";
      positionCtx();
    },
    hide() { closeEdgePops(); ctx.style.display = "none"; ctxAnchor = null; ctx.replaceChildren(); on.chromeRebuilt?.(); },
    reposition: positionCtx,
    isOpen: () => ctx.style.display !== "none",
  };

  // ---------------------------------------------------------------- toast
  const toast = el("div", "pxd-toast pxd-chrome", root);
  toast.style.display = "none";
  stopAll(toast);
  let toastTimer = null;
  const toastApi = {
    el: toast,
    show({ message, action } = {}) {
      toast.replaceChildren();
      el("span", "pxd-toast__text", toast, message || "");
      if (action?.label) {
        button(toast, "pxd-toast__action", action.label, action.label, () => { action.run?.(); toastApi.hide(); });
      }
      toast.style.display = "";
      clearToast();
      toastTimer?.();
      toastTimer = timers.later(() => toastApi.hide(), TOAST_MS);
    },
    hide() { toast.style.display = "none"; toastTimer?.(); toastTimer = null; },
  };
  // R8 M1-c: the toast moves up clear of another extension's fixed bar over the bottom of the window.
  function clearToast() {
    if (toast.style.display === "none") return;
    const h = root.getBoundingClientRect?.().height || 0;
    liftClearOfCovers(toast, doc, { scope: root, maxLift: Math.max(0, h - 96) });
  }
  if (doc.defaultView) listen(doc.defaultView, "resize", clearToast);

  // ---------------------------------------------------------------- board search
  const search = el("div", "pxd-search pxd-chrome", root);
  search.style.display = "none";
  stopAll(search);
  const searchInput = el("input", "pxd-input pxd-search__input", search);
  searchInput.type = "text";
  searchInput.setAttribute("aria-label", "Search this board");
  searchInput.placeholder = "Search this board…";
  searchInput.setAttribute("placeholder", "Search this board…");
  const searchCount = el("span", "pxd-search__count", search);
  // PERF5-P3: the count changes on every key. Replacing its text node is a child-list change inside the board, and
  // Roam's :has() anchors above the board then restyle every element with an inline style (every shell). Setting the
  // one text node's own text is a character-data change, which :has() does not track.
  const countText = doc.createTextNode("");
  searchCount.append(countText);
  const setCount = (text) => { if (countText.textContent !== text) countText.textContent = text; };
  listen(searchInput, "input", () => {
    const n = on.searchFilter?.(searchInput.value || "") ?? 0;
    setCount(searchInput.value ? `${n}` : "");
  });
  listen(searchInput, "keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") { event.preventDefault(); on.searchNext?.(event.shiftKey ? -1 : 1); }
    else if (event.key === "Escape") { event.preventDefault(); searchApi.close(); }
  });
  const searchApi = {
    el: search,
    open() {
      search.style.display = "";
      try { searchInput.focus({ preventScroll: true }); } catch { searchInput.focus?.(); }
      searchInput.select?.();
    },
    close() {
      search.style.display = "none";
      searchInput.value = "";
      setCount("");
      on.searchFilter?.("");
      on.searchClosed?.();
    },
    isOpen: () => search.style.display !== "none",
  };

  // ---------------------------------------------------------------- minimap
  const minimap = el("div", "pxd-minimap pxd-chrome", root);
  tip(minimap, "minimap");
  stopAll(minimap);
  const canvas = el("canvas", "pxd-minimap__canvas", minimap);
  canvas.width = MINIMAP_W;
  canvas.height = MINIMAP_H;
  // R6 S2 (quietSnapCanvas): the board snapshot reads the minimap's pixels (toDataURL). On a GPU canvas that read waited
  // for the GPU: 350 ms in one idle task right after a large board went live. A software canvas reads them at once.
  // The first getContext call fixes the canvas's kind.
  let mmCtxOpts;
  try { mmCtxOpts = notedSpeedFlags().quietSnapCanvas !== false ? { willReadFrequently: true } : undefined; } catch { mmCtxOpts = undefined; }
  let mmDirty = true;
  let mmFrame = null;
  let mmState = null; // { board, rects, vp, size }
  let mmScale = null;
  const computeScale = (rects, size, vp) => {
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    const add = (r) => { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); };
    for (const r of rects.values()) add(r);
    const view = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: size.width / vp.zoom, h: size.height / vp.zoom };
    add(view);
    if (!Number.isFinite(minX)) return null;
    const pad = 40;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const s = Math.min(MINIMAP_W / (maxX - minX), MINIMAP_H / (maxY - minY));
    return { s, ox: (MINIMAP_W - (maxX - minX) * s) / 2 - minX * s, oy: (MINIMAP_H - (maxY - minY) * s) / 2 - minY * s, view };
  };
  const draw = () => {
    mmFrame = null;
    if (!mmDirty || !mmState || minimap.style.display === "none") return;
    mmDirty = false;
    const { board, rects, vp, size } = mmState;
    const g = canvas.getContext?.("2d", mmCtxOpts);
    if (!g) return;
    const sc = computeScale(rects, size, vp);
    mmScale = sc;
    g.clearRect(0, 0, MINIMAP_W, MINIMAP_H);
    // A new draw generation, so a snapshot encodes the minimap's pixels once per draw (boardsnap canvasFace).
    canvas[CANVAS_GEN] = (canvas[CANVAS_GEN] || 0) + 1;
    if (!sc) return;
    const colors = mmColors();
    for (const uid of board.order) {
      const item = board.items.get(uid);
      const r = rects.get(uid);
      if (!r) continue;
      g.fillStyle = item.type === "section" ? colors.section : colors.item;
      g.fillRect(r.x * sc.s + sc.ox, r.y * sc.s + sc.oy, Math.max(1, r.w * sc.s), Math.max(1, r.h * sc.s));
    }
    g.strokeStyle = colors.frame;
    g.lineWidth = 1;
    g.strokeRect(sc.view.x * sc.s + sc.ox, sc.view.y * sc.s + sc.oy, sc.view.w * sc.s, sc.view.h * sc.s);
  };
  const mmColors = () => {
    const dark = root.classList.contains("pxd-root--dark");
    return dark
      ? { item: "rgba(200, 210, 220, 0.6)", section: "rgba(120, 140, 160, 0.35)", frame: "#2dd4bf" }
      : { item: "rgba(60, 80, 100, 0.55)", section: "rgba(60, 80, 100, 0.2)", frame: "#0d9488" };
  };
  const navigateTo = (event) => {
    if (!mmScale || !mmState) return;
    const r = canvas.getBoundingClientRect();
    const px = (event.clientX - r.left) - mmScale.ox;
    const py = (event.clientY - r.top) - mmScale.oy;
    const world = { x: px / mmScale.s, y: py / mmScale.s };
    on.navigate?.(world);
  };
  let mmDragging = false;
  listen(canvas, "pointerdown", (event) => { event.stopPropagation(); mmDragging = true; navigateTo(event); });
  listen(canvas, "pointermove", (event) => { if (mmDragging) navigateTo(event); });
  const stopDrag = () => { mmDragging = false; };
  listen(canvas, "pointerup", stopDrag);
  listen(canvas, "pointerleave", stopDrag);
  const minimapApi = {
    el: minimap,
    // Called from inside the view's render frame: draw now, no extra rAF.
    update(state) { mmState = state; mmDirty = true; if (minimap.style.display !== "none") draw(); },
    setVisible(on) {
      minimap.style.display = on ? "" : "none";
      palette.classList.toggle("pxd-palette--wide", !on);
      toolbarApi.setMinimap(on);
      if (on) { mmDirty = true; if (!mmFrame) mmFrame = timers.frame(draw); }
    },
    isVisible: () => minimap.style.display !== "none",
    draw,
  };

  const dispose = () => {
    if (switcherOpen) {
      switcherOpen = false;
      on.closeSwitchBoard?.(switchBtn);
    }
    if (renaming) {
      doc.defaultView?.removeEventListener?.("keydown", renaming.onKey, true);
      renaming.offBlur();
      renaming = null;
    }
    closeCrumbPreview();
    setPreviewHoverBound(false);
    clearDismissTail?.();
    closeDockMenu();
    clearDockMore();
    closeRailMenu();
    clearRailMore();
    closeEdgePops();
    toastTimer?.();
    mmFrame?.();
    dockFrame?.();
    revealOff?.();
    bgOffs.splice(0).forEach((off) => off());
    listeners.splice(0).forEach((off) => off());
    for (const node of [toolbar, railEl, palette, popEl, backEl, ctx, toast, search, minimap]) node.remove();
    busyEl?.remove();
    busyEl = null;
  };

  return { toolbar: toolbarApi, ctx: ctxApi, toast: toastApi, search: searchApi, minimap: minimapApi, popover, changelog: { isOpen: () => Boolean(logEl), close: closeLog }, backToContent, busyArea, badge, sync, dispose };
}

export { LINK_MODES, CTX_GAP, CTX_EDGE_CLEARANCE, CTX_PORT_CLEAR };
