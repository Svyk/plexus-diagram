// The board finder (N1, docs/re-heptabase-navigation.md section 12): a flyout from the Plexus Diagrams sidebar entry and
// the top bar button with a search field, the recent boards and a tree of every diagram. Lazy: it loads with the Atlas
// piece. Data is the Atlas index in memory; a cold index is read once (the same read opening the Atlas makes) while the
// recents show. Built once and kept, hidden with display:none; closed, it has no listener, timer or frame of its own.
//
// Roam owns the keyboard: keys reach the field only while it has focus, and a window capture handler scoped to the
// flyout takes them before Roam's document listeners. The field takes focus on open only when nothing is being edited.
import { drawBoardPreview, previewTheme } from "./board-preview-canvas.js";
import { hostTone, markFloat } from "./float-surface.js";
import { atlasTitle } from "../model/atlas-index.js";
import { boardMark, buildFinderTree, countText, FINDER_SORTS, finderRows, highlightRanges, recentChips } from "../model/finder-tree.js";
import { CARD_MIME } from "../model/drop.js";
import { DEFAULT_BOARD_CARD } from "../model/schema.js";
import { shortcutString } from "../model/shortcut.js";

export const FINDER_CLOSE_MS = 300;
export const FINDER_FOLDS_MAX = 500;
export const FINDER_SORT_KEY = "plexus-diagram:finder-sort";
const SORT_LABELS = { outline: "Outline", title: "Title", recent: "Recent" };
const PEEK_W = 208;
const PEEK_H = 124;
const MARGIN = 12;

export const finderFoldsKey = (graph) => `plexus-diagram:finder-folds:${graph || ""}`;

function readSort(storage) {
  if (!storage || typeof storage.getItem !== "function") return "outline";
  try {
    const raw = storage.getItem(FINDER_SORT_KEY);
    return FINDER_SORTS.includes(raw) ? raw : "outline";
  } catch { return "outline"; }
}

function writeSort(storage, mode) {
  if (!storage || typeof storage.setItem !== "function") return;
  try { storage.setItem(FINDER_SORT_KEY, mode); } catch { /* localStorage is a per-device convenience */ }
}

function trimFolds(map, max = FINDER_FOLDS_MAX) {
  while (map.size > max) {
    const first = map.keys().next().value;
    map.delete(first);
  }
  return map;
}

function readFolds(storage, graph) {
  const out = new Map();
  if (!storage || typeof storage.getItem !== "function") return out;
  try {
    const raw = storage.getItem(finderFoldsKey(graph));
    if (!raw) return out;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    for (const [id, val] of Object.entries(obj)) {
      if (id && typeof val === "boolean") out.set(id, val);
    }
  } catch { /* localStorage is a per-device convenience */ }
  return trimFolds(out);
}

function writeFolds(storage, graph, folds) {
  trimFolds(folds);
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(finderFoldsKey(graph), JSON.stringify(Object.fromEntries(folds.entries())));
  } catch { /* localStorage is a per-device convenience */ }
}

const isTextEntry = (node) => {
  if (!node || typeof node !== "object") return false;
  const tag = String(node.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (node.isContentEditable) return true;
  return typeof node.getAttribute === "function" && node.getAttribute("contenteditable") === "true";
};

// True when opening the flyout may move focus into its field: nothing has focus (the body), or a Plexus surface that
// is not a text field has it. A Roam block being edited (its textarea, anywhere, even inside a board card) keeps focus.
export function mayTakeFocus(doc) {
  const active = doc?.activeElement || null;
  if (!active || active === doc.body || active === doc.documentElement) return true;
  if (isTextEntry(active)) return false;
  return Boolean(active.closest?.(".pxd-root, .pxd-atlas, .pxd-finder"));
}

// hostTone lives with the floating surfaces (the board chooser needs it too); kept exported from here as before.
export { hostTone };

export function createBoardFinder({
  doc = globalThis.document,
  win = globalThis.window,
  index,
  storage,
  graph = () => "",
  getRecent = () => [],
  currentUid = () => null,
  readTitle = () => null, // a recent board's block string while the index does not know it (cold only)
  onOpen = () => {},
  onOpenMap = () => {},
  // R6 F1b S4: the board row under the pointer (uid), or null when it leaves the rows.
  onHoverBoard = null,
  closeMs = FINDER_CLOSE_MS,
} = {}) {
  let root = null;
  let input = null;
  let sortBtn = null;
  let recentEl = null;
  let listEl = null;
  let emptyEl = null;
  let mapBtn = null;
  let peek = null;
  let peekCanvas = null;
  let peekId = null;
  let peekIndex = -1;
  let peekTop = null;
  let open = false;
  let sticky = false; // the user clicked or typed in the flyout: leaving it no longer closes it
  let navMode = false; // Up/Down moved in the list since the last keystroke: Left/Right fold
  let query = "";
  let activeId = null;
  let tree = null;
  let treeVer = -1;
  let treeSort = null;
  let sortMode = "outline";
  let sortLoaded = false;
  let rows = [];
  let flat = false;
  let rowEls = new Map();
  let folds = new Map(); // persisted per graph in localStorage; kept across close/reopen
  let foldsGraph = null;
  let foldsLoaded = false;
  let anchor = null;
  let closeTimer = null;
  let loaded = false;
  let unsubscribe = null;
  let destroyed = false;
  let restoreFocus = null;
  let activeCurrentUid = null;
  let activeReturnFocus = null;
  let activeOnClose = null;
  const offs = [];

  const resolveCurrentUid = () => activeCurrentUid || currentUid();

  const resolveStorage = () => {
    if (storage !== undefined) return storage;
    try { return win?.localStorage || null; } catch { return null; }
  };
  const resolveGraph = () => {
    try { return typeof graph === "function" ? String(graph() || "") : String(graph || ""); } catch { return ""; }
  };
  const ensureFolds = () => {
    const g = resolveGraph();
    if (foldsLoaded && foldsGraph === g) return;
    foldsGraph = g;
    foldsLoaded = true;
    folds = readFolds(resolveStorage(), g);
  };
  const ensureSort = () => {
    if (sortLoaded) return;
    sortLoaded = true;
    sortMode = readSort(resolveStorage());
  };
  const saveFolds = () => {
    writeFolds(resolveStorage(), foldsGraph ?? resolveGraph(), folds);
  };
  const cycleSort = () => {
    ensureSort();
    const at = FINDER_SORTS.indexOf(sortMode);
    sortMode = FINDER_SORTS[(at + 1) % FINDER_SORTS.length];
    writeSort(resolveStorage(), sortMode);
    hidePeek();
    render();
  };

  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const rootOffs = [];
  const listen = (target, type, fn, opts, list = offs) => {
    target.addEventListener(type, fn, opts);
    list.push(() => target.removeEventListener(type, fn, opts));
  };

  function build() {
    root = el("div", "pxd-finder pxd-tokens");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Find a diagram");
    // Not modal (a flyout: the page behind stays live), but a floating surface: boards and the Atlas leave its keys.
    markFloat(root);
    // Fix R3: focusable itself, so focus never falls to the body from inside the flyout.
    root.tabIndex = -1;
    root.hidden = true;
    root.style.display = "none";
    el("div", "pxd-finder__bridge", root);
    const head = el("div", "pxd-finder__head", root);
    input = el("input", "pxd-finder__search", head);
    input.type = "text";
    input.setAttribute("placeholder", "Find a diagram");
    input.setAttribute("aria-label", "Find a diagram");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("autocomplete", "off");
    sortBtn = el("button", "pxd-finder__sort", head);
    sortBtn.type = "button";
    sortBtn.tabIndex = -1;
    sortBtn.setAttribute("data-act", "sort");
    recentEl = el("div", "pxd-finder__recent", root);
    listEl = el("div", "pxd-finder__list", root);
    listEl.setAttribute("role", "tree");
    emptyEl = el("div", "pxd-finder__empty", root);
    const foot = el("div", "pxd-finder__foot", root);
    mapBtn = el("button", "pxd-finder__map", foot, "Open map");
    mapBtn.type = "button";
    mapBtn.setAttribute("data-act", "map");
    el("span", "pxd-finder__hint", foot, "↑↓ move · ⏎ open · esc close");
    peek = el("div", "pxd-finder__peek", root);
    peek.hidden = true;
    peekCanvas = el("canvas", "pxd-finder__peek-canvas", peek);
    el("div", "pxd-finder__peek-name", peek);
    // Built on the root once: they act only while it is shown.
    listen(root, "pointerenter", () => cancelClose(), undefined, rootOffs);
    listen(root, "pointerleave", () => { noteHoverBoard(null); scheduleClose(); }, undefined, rootOffs);
    listen(root, "pointerdown", (event) => {
      sticky = true;
      event.stopPropagation?.();
    }, undefined, rootOffs);
    // Fix R3: a press on a row, a twisty, the sort toggle or the flyout's background does not take focus from the
    // search field (the browser would move it to the body, and the flyout's keys with it). Other buttons and the field
    // itself still take it.
    listen(root, "mousedown", (event) => {
      const t = event.target;
      if (t === input || (t?.closest?.("button, input, textarea, [contenteditable=\"true\"]") && !t?.closest?.(".pxd-finder__twisty, .pxd-finder__sort"))) return;
      event.preventDefault?.();
    }, undefined, rootOffs);
    listen(root, "click", onClick, undefined, rootOffs);
    // R6: a board row dragged onto a canvas lands as a whiteboard shortcut card (one listener for every row).
    listen(root, "dragstart", (event) => {
      const uid = event.target?.closest?.(".pxd-finder__row[data-board-uid]")?.getAttribute?.("data-board-uid");
      if (!uid) return;
      const string = shortcutString(uid);
      try {
        event.dataTransfer?.setData?.(CARD_MIME, JSON.stringify({ string, w: DEFAULT_BOARD_CARD.w, h: DEFAULT_BOARD_CARD.h }));
        event.dataTransfer?.setData?.("text/plain", string);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      } catch { /* stub */ }
    }, undefined, rootOffs);
    listen(root, "pointerover", onOver, undefined, rootOffs);
    listen(input, "input", (event) => {
      event?.stopPropagation?.();
      sticky = true;
      navMode = false;
      query = String(input.value || "");
      activeId = null;
      hidePeek();
      render();
    }, undefined, rootOffs);
    // Nothing the field gets reaches Roam's listeners up the tree.
    const stop = (event) => event.stopPropagation?.();
    for (const type of ["keyup", "keypress", "paste", "copy", "cut"]) listen(input, type, stop, undefined, rootOffs);
    doc.body.append(root);
  }

  // ---------------------------------------------------------------- data

  const ensureTree = () => {
    ensureSort();
    const ver = Number(index?.version?.() ?? 0);
    if (tree && ver === treeVer && treeSort === sortMode) return tree;
    treeVer = ver;
    treeSort = sortMode;
    tree = buildFinderTree(index?.entries?.() || [], { sort: sortMode });
    return tree;
  };
  const cold = () => Number(index?.version?.() ?? 0) === 0 && !loaded;
  const fallbackName = (uid) => {
    if (!cold()) return null;
    let s = null;
    try { s = readTitle(uid); } catch { s = null; }
    return typeof s === "string" ? atlasTitle(s) || "Untitled" : null;
  };

  // ---------------------------------------------------------------- render

  const highlightInto = (parent, text, words) => {
    const ranges = highlightRanges(text, words);
    if (!ranges.length) { parent.textContent = text; return parent; }
    let at = 0;
    for (const [a, b] of ranges) {
      if (a > at) parent.append(doc.createTextNode(text.slice(at, a)));
      el("mark", "pxd-finder__hit", parent, text.slice(a, b));
      at = b;
    }
    if (at < text.length) parent.append(doc.createTextNode(text.slice(at)));
    return parent;
  };
  const label = (parent, text, words) => highlightInto(el("span", "pxd-finder__label", parent), text, words);
  const markEl = (parent, entry) => {
    const m = boardMark(entry);
    const dot = el("span", `pxd-finder__mark pxd-finder__mark--${m.kind}`, parent);
    if (m.color) dot.style.setProperty("--pxd-finder-mark", `var(--pxd-${m.color}-line)`);
    if (m.color) dot.classList.add("pxd-finder__mark--color");
    return dot;
  };
  const boardsUnder = (node) => {
    const seen = new Set();
    const walk = (x) => {
      for (const k of x.children) {
        if (k.linked) continue;
        if (k.kind === "board" && k.uid) seen.add(k.uid);
        walk(k);
      }
    };
    walk(node);
    return seen.size;
  };

  function renderRecent() {
    recentEl.replaceChildren();
    const chips = recentChips(getRecent(), { get: (uid) => index?.get?.(uid) || null, fallback: fallbackName });
    recentEl.hidden = chips.length === 0 || Boolean(query.trim());
    if (recentEl.hidden) return;
    el("span", "pxd-finder__recent-label", recentEl, "Recent");
    const here = resolveCurrentUid();
    for (const chip of chips) {
      const b = el("button", "pxd-finder__chip", recentEl);
      b.type = "button";
      b.setAttribute("data-uid", chip.uid);
      b.setAttribute("title", chip.name);
      if (chip.uid === here) b.classList.add("pxd-finder__chip--here");
      markEl(b, chip.entry);
      el("span", "pxd-finder__chip-name", b, chip.name);
    }
  }

  function render() {
    if (!root) return;
    renderRecent();
    const t = ensureTree();
    if (sortBtn) {
      const sortText = SORT_LABELS[sortMode] || "Outline";
      sortBtn.textContent = `⇅ ${sortText}`;
      sortBtn.setAttribute("title", `Sort by: ${sortText} (click to switch)`);
      sortBtn.setAttribute("aria-label", `Sort diagrams: ${sortText}`);
    }
    const here = resolveCurrentUid();
    const out = finderRows(t, { query, open: folds, current: here });
    rows = out.rows;
    flat = Boolean(out.flat);
    listEl.replaceChildren();
    rowEls = new Map();
    if (activeId && !rows.some((r) => r.node.id === activeId)) activeId = null;
    for (const row of rows) {
      const { node } = row;
      const r = el("div", `pxd-finder__row pxd-finder__row--${node.kind}`, listEl);
      r.id = `pxd-finder-${rowEls.size}`;
      // R6: a board row dragged onto a canvas lands as a whiteboard shortcut card.
      if (node.kind === "board" && node.uid) {
        r.setAttribute("draggable", "true");
        r.draggable = true;
        r.setAttribute("data-board-uid", node.uid);
      }
      r.setAttribute("role", "treeitem");
      r.setAttribute("data-id", node.id);
      r.setAttribute("aria-level", String(row.depth + 1));
      if (row.kids) r.setAttribute("aria-expanded", row.open ? "true" : "false");
      r.style.setProperty("--pxd-finder-depth", String(row.depth));
      if (row.flat) {
        r.classList.add("pxd-finder__row--flat");
        const top = el("div", "pxd-finder__flat-top", r);
        markEl(top, node.entry);
        const l = label(top, node.label, out.words);
        if (node.dim) l.classList.add("pxd-finder__label--dim");
        const c = countText(node.entry);
        if (c) {
          const cnt = el("span", "pxd-finder__count", top, c);
          cnt.setAttribute("title", `${c} ${c === "1" ? "card" : "cards"}`);
        }
        const crumbText = Array.isArray(row.pathSegments) ? row.pathSegments.join(" › ") : "";
        if (crumbText) highlightInto(el("div", "pxd-finder__crumb", r), crumbText, out.words);
        r.setAttribute("title", crumbText ? `${node.label} — ${crumbText}` : node.label);
        if (node.uid === here) r.classList.add("pxd-finder__row--here");
      } else {
        if (row.revealed) r.classList.add("pxd-finder__row--revealed");
        let twisty;
        if (row.kids) {
          twisty = el("button", "pxd-finder__twisty", r, "›");
          twisty.type = "button";
          twisty.tabIndex = -1;
          twisty.setAttribute("aria-label", `${row.open ? "Collapse" : "Expand"} ${node.label}`);
        } else {
          twisty = el("span", "pxd-finder__twisty pxd-finder__twisty--leaf", r);
          twisty.setAttribute("aria-hidden", "true");
        }
        if (row.open) twisty.classList.add("pxd-finder__twisty--open");
        if (node.kind === "board") {
          markEl(r, node.entry);
          if (node.prefix) el("span", "pxd-finder__day", r, node.prefix);
          const l = label(r, node.label, out.words);
          if (node.dim) l.classList.add("pxd-finder__label--dim");
          if (node.linked) {
            r.classList.add("pxd-finder__row--linked");
            el("span", "pxd-finder__link-glyph", r, "↗").setAttribute("aria-hidden", "true");
            const from = node.pagePath ? `Linked from ${node.pagePath}` : "Linked board";
            const extra = node.alsoOn > 0 ? ` · also on ${node.alsoOn} more` : "";
            r.setAttribute("title", `${node.label} — ${from}${extra}`);
          } else {
            if (node.pageLabel) el("span", "pxd-finder__page-tag", r, node.pageLabel);
            if (node.alsoOn > 0) {
              const also = el("span", "pxd-finder__also", r, `also on ${node.alsoOn} more`);
              const names = Array.isArray(node.alsoOnNames) && node.alsoOnNames.length ? `: ${node.alsoOnNames.join(", ")}` : "";
              also.setAttribute("title", `Also linked on ${node.alsoOn} more ${node.alsoOn === 1 ? "board" : "boards"}${names}`);
            }
            const tip = node.pagePath && node.pagePath !== node.label ? `${node.label} — ${node.pagePath}` : node.label;
            r.setAttribute("title", tip);
          }
          const c = countText(node.entry);
          if (c) {
            const cnt = el("span", "pxd-finder__count", r, c);
            cnt.setAttribute("title", `${c} ${c === "1" ? "card" : "cards"}`);
          }
          if (node.uid === here) r.classList.add("pxd-finder__row--here");
        } else {
          label(r, node.label, out.words);
          const n = boardsUnder(node);
          if (n) el("span", "pxd-finder__count", r, String(n));
        }
      }
      if (row.hit) r.classList.add("pxd-finder__row--hit");
      rowEls.set(node.id, r);
    }
    if (out.cut) el("div", "pxd-finder__more", listEl, "More in the map…");
    const boards = t.boardOf.size;
    let empty = "";
    if (!rows.length) {
      if (query.trim()) empty = "No diagram matches";
      else if (cold() && !boards) empty = "Loading diagrams…";
      else empty = "No diagrams yet";
    }
    emptyEl.textContent = empty;
    emptyEl.hidden = !empty;
    if (!activeId && query.trim()) activeId = rows.find((r) => r.hit && r.node.kind === "board")?.node.id || rows.find((r) => r.hit)?.node.id || null;
    paintActive();
    if (peek && !peek.hidden) {
      const at = activeId ? rows.findIndex((r) => r.node.id === activeId) : -1;
      if (!activeId || activeId !== peekId || at !== peekIndex) {
        hidePeek();
      } else {
        const r = rowEls.get(peekId);
        const rr = r?.getBoundingClientRect?.();
        const box = root?.getBoundingClientRect?.();
        const top = rr && box ? Math.round(Math.max(0, rr.top - box.top - 8)) : null;
        if (top != null && peekTop != null && top !== peekTop) hidePeek();
      }
    }
  }

  function paintActive() {
    for (const [id, r] of rowEls) {
      const on = id === activeId;
      r.classList.toggle("pxd-finder__row--active", on);
      r.setAttribute("aria-selected", on ? "true" : "false");
      if (on) input?.setAttribute("aria-activedescendant", r.id);
    }
    if (!activeId) input?.removeAttribute("aria-activedescendant");
    const r = activeId ? rowEls.get(activeId) : null;
    try { r?.scrollIntoView?.({ block: "nearest" }); } catch { /* old engines */ }
  }

  // A small read-only preview beside the flyout for a board whose thumbnail the Atlas already holds. Never reads.
  function showPeek(node) {
    const mini = node?.entry?.mini;
    const r = node ? rowEls.get(node.id) : null;
    if (!mini || mini.empty || !mini.rects?.length || !r || !peekCanvas?.getContext) { hidePeek(); return; }
    const ctx = peekCanvas.getContext("2d");
    if (!ctx) { hidePeek(); return; }
    const dpr = Math.max(1, Math.min(3, Number(win?.devicePixelRatio) || 1));
    peekCanvas.width = Math.round(PEEK_W * dpr);
    peekCanvas.height = Math.round(PEEK_H * dpr);
    peekCanvas.style.width = `${PEEK_W}px`;
    peekCanvas.style.height = `${PEEK_H}px`;
    try {
      ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect?.(0, 0, PEEK_W, PEEK_H);
      drawBoardPreview(ctx, mini, { x: 6, y: 6, w: PEEK_W - 12, h: PEEK_H - 12 }, previewTheme(doc, root), { titles: true, edges: true });
    } catch { hidePeek(); return; }
    const name = peek.querySelector?.(".pxd-finder__peek-name");
    if (name) name.textContent = node.label;
    const rr = r.getBoundingClientRect?.();
    const box = root.getBoundingClientRect?.();
    const vw = Number(win?.innerWidth) || 1024;
    const flipLeft = Boolean(box && box.right + 8 + PEEK_W + 14 > vw && box.left > PEEK_W + 22);
    peek.classList.toggle("pxd-finder__peek--left", flipLeft);
    const top = rr && box ? Math.max(0, rr.top - box.top - 8) : 0;
    peekTop = Math.round(top);
    peekId = node.id;
    peekIndex = rows.findIndex((x) => x.node.id === node.id);
    peek.style.top = `${peekTop}px`;
    peek.hidden = false;
  }
  function hidePeek() {
    peekId = null;
    peekIndex = -1;
    peekTop = null;
    if (peek) peek.hidden = true;
  }

  // ---------------------------------------------------------------- place, show, hide

  function place() {
    if (!anchor?.node) return;
    let r = null;
    try { r = anchor.node.getBoundingClientRect?.() || null; } catch { r = null; }
    const vw = Number(win?.innerWidth) || 1024;
    const vh = Number(win?.innerHeight) || 768;
    root.classList.toggle("pxd-finder--below", anchor.place === "below");
    let left;
    let top;
    if (anchor.place === "below") {
      left = (r?.left ?? 0);
      let bottom = (r?.bottom ?? 0);
      try {
        const bar = anchor.node.closest?.(".pxd-toolbar");
        const br = bar?.getBoundingClientRect?.();
        if (br && br.height > 0) bottom = Math.max(bottom, br.bottom);
      } catch { /* no toolbar */ }
      top = bottom + 4;
    } else {
      left = (r?.right ?? 0) + 4;
      top = (r?.top ?? 0) - 3;
    }
    left = Math.max(MARGIN, Math.min(left, vw - 320 - MARGIN));
    top = Math.max(MARGIN, top);
    if (vh - top - MARGIN < 200) top = Math.max(MARGIN, vh - 200 - MARGIN);
    const maxH = Math.max(200, vh - top - MARGIN);
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;
    root.style.maxHeight = `${Math.round(maxH)}px`;
  }

  function show({ node = null, placement = "right", sticky: stick = false, currentUid: showCurrentUid = null, returnFocus = null, onClose = null } = {}) {
    if (destroyed) return;
    if (!root) build();
    const prevNode = anchor?.node || null;
    const sameAnchor = Boolean(open && prevNode && prevNode === node);
    if (open && !sameAnchor && activeOnClose) {
      const prevClose = activeOnClose;
      activeOnClose = null;
      try { prevClose(); } catch { /* previous anchor gone */ }
    }
    anchor = { node, place: placement === "below" ? "below" : "right" };
    cancelClose();
    const was = open;
    const switched = was && !sameAnchor;
    if (!was || switched) {
      open = true;
      sticky = Boolean(stick);
      activeCurrentUid = showCurrentUid || null;
      activeReturnFocus = returnFocus || null;
      activeOnClose = typeof onClose === "function" ? onClose : null;
      navMode = false;
      query = "";
      activeId = null;
      ensureFolds();
      ensureSort();
      if (input) input.value = "";
      const tone = hostTone(doc, win);
      root.classList.toggle("pxd-tokens--dark", tone === "dark");
      root.classList.toggle("pxd-tokens--light", tone === "light");
      if (!was) attach();
    } else {
      if (stick) sticky = true;
      if (showCurrentUid !== null) activeCurrentUid = showCurrentUid;
      if (returnFocus !== null) activeReturnFocus = returnFocus;
      if (typeof onClose === "function") activeOnClose = onClose;
    }
    place();
    root.hidden = false;
    root.style.display = "";
    // The fade and 4 px slide are a CSS animation, which restarts each time display leaves none (none with reduced
    // motion); no frame or timer of our own.
    root.classList.add("pxd-finder--open");
    render();
    if (!was && cold()) {
      // Cold index: the same membership read the Atlas makes on open, in the next task; the recents show meanwhile.
      Promise.resolve(index?.refresh?.()).catch(() => {}).then(() => {
        loaded = true;
        if (open) render();
      });
    }
    if ((!was || switched) && (stick || mayTakeFocus(doc))) {
      restoreFocus = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
      try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
    }
  }

  function attach() {
    listen(win, "keydown", onKey, true);
    listen(win, "pointerdown", onOutside, true);
    listen(win, "scroll", onAncestorScroll, { capture: true, passive: true });
    if (typeof index?.subscribe === "function") unsubscribe = index.subscribe(() => { if (open) render(); });
  }

  function hide({ refocus = true } = {}) {
    if (!open) return;
    open = false;
    cancelClose();
    for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
    try { unsubscribe?.(); } catch { /* index gone */ }
    unsubscribe = null;
    hidePeek();
    const hadFocus = root && doc.activeElement && root.contains?.(doc.activeElement);
    const onAnchor = Boolean(anchor?.node && doc.activeElement && anchor.node.contains?.(doc.activeElement));
    const retFocus = activeReturnFocus;
    const closeCb = activeOnClose;
    activeReturnFocus = null;
    activeCurrentUid = null;
    activeOnClose = null;
    root.classList.remove("pxd-finder--open");
    root.hidden = true;
    root.style.display = "none";
    if (hadFocus || (refocus && onAnchor && retFocus)) {
      if (hadFocus) { try { input.blur?.(); } catch { /* gone */ } }
      const target = retFocus?.isConnected ? retFocus : (restoreFocus?.isConnected ? restoreFocus : null);
      if (refocus && target) { try { target.focus({ preventScroll: true }); } catch { /* gone */ } }
    }
    restoreFocus = null;
    anchor = null;
    try { closeCb?.(); } catch { /* anchor gone */ }
  }

  function cancelClose() {
    if (closeTimer == null) return;
    win?.clearTimeout?.(closeTimer);
    closeTimer = null;
  }
  function scheduleClose() {
    if (!open || sticky) return;
    cancelClose();
    closeTimer = win?.setTimeout?.(() => { closeTimer = null; if (!sticky) hide(); }, closeMs) ?? null;
  }

  // ---------------------------------------------------------------- input

  const rowIndex = () => rows.findIndex((r) => r.node.id === activeId);
  const toggle = (id, value) => {
    const row = rows.find((r) => r.node.id === id);
    if (!row?.kids) return false;
    const next = value === undefined ? !row.open : value;
    folds.delete(id);
    folds.set(id, next);
    trimFolds(folds);
    saveFolds();
    render();
    if (activeId === id) showPeek(rows.find((r) => r.node.id === activeId)?.node || null);
    return true;
  };
  const openNode = (node) => {
    if (!node) return;
    if (node.kind === "board") { hide({ refocus: false }); onOpen(node.uid); }
    else toggle(node.id);
  };

  function move(delta) {
    if (!rows.length) return;
    const i = rowIndex();
    const next = i < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + delta));
    activeId = rows[next].node.id;
    paintActive();
    showPeek(rows[next].node);
  }

  function tabStops() {
    if (!root) return [];
    const out = [];
    if (input && !input.hidden && !input.disabled) out.push(input);
    if (recentEl && !recentEl.hidden) {
      for (const chip of recentEl.querySelectorAll?.(".pxd-finder__chip") || []) {
        if (!chip.hidden && !chip.disabled) out.push(chip);
      }
    }
    if (mapBtn && !mapBtn.hidden && !mapBtn.disabled) out.push(mapBtn);
    return out;
  }

  // Fix R3: focus anywhere in the flyout counts, not only a key aimed at it.
  function onKey(event) {
    if (!open || !(root?.contains?.(event.target) || root?.contains?.(doc.activeElement))) return;
    // Every key in the flyout is the flyout's: Roam's document listeners and the board's never see it.
    event.stopPropagation?.();
    // An IME candidate's Enter or Escape is the input method's: it opens or closes nothing.
    if (event.isComposing || event.keyCode === 229) return;
    const inField = event.target === input || doc.activeElement === input;
    const key = event.key;
    if (key === "Escape") { event.preventDefault?.(); hide(); return; }
    if (key === "Tab") {
      event.preventDefault?.();
      const stops = tabStops();
      if (!stops.length) return;
      const at = stops.indexOf(doc.activeElement);
      const next = event.shiftKey
        ? (at <= 0 ? stops[stops.length - 1] : stops[at - 1])
        : (at < 0 || at >= stops.length - 1 ? stops[0] : stops[at + 1]);
      try { next.focus({ preventScroll: true }); } catch { next.focus?.(); }
      return;
    }
    if (!inField) return;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault?.();
      navMode = true;
      move(key === "ArrowDown" ? 1 : -1);
      return;
    }
    if ((key === "ArrowRight" || key === "ArrowLeft") && !flat && (navMode || !query) && activeId) {
      event.preventDefault?.();
      const i = rowIndex();
      const row = rows[i];
      if (!row) return;
      if (key === "ArrowRight") {
        if (row.kids && !row.open) toggle(row.node.id, true);
        else if (row.kids && rows[i + 1]) {
          activeId = rows[i + 1].node.id;
          paintActive();
          showPeek(rows[i + 1].node);
        }
      } else if (row.kids && row.open) toggle(row.node.id, false);
      else if (row.node.parent && rowEls.has(row.node.parent)) {
        activeId = row.node.parent;
        paintActive();
        showPeek(rows.find((r) => r.node.id === activeId)?.node || null);
      }
      return;
    }
    if (key === "Enter") {
      event.preventDefault?.();
      const row = rows[rowIndex()] || (query.trim() ? rows.find((r) => r.node.kind === "board") : null);
      openNode(row?.node || null);
    }
  }

  function onOutside(event) {
    if (!open) return;
    const t = event.target;
    if (root.contains?.(t) || anchor?.node?.contains?.(t)) return;
    hide({ refocus: false });
  }

  function onAncestorScroll(event) {
    if (!open || !anchor?.node) return;
    const t = event?.target;
    if (!t || root?.contains?.(t)) return;
    if (t === doc || t === win) {
      if (anchor.node.closest?.(".roam-article")) hide({ refocus: false });
      return;
    }
    if (t.contains?.(anchor.node)) hide({ refocus: false });
  }

  function onClick(event) {
    sticky = true;
    const t = event.target;
    if (t?.closest?.("[data-act=\"map\"]")) {
      const focusUid = activeCurrentUid || null;
      hide({ refocus: false });
      onOpenMap(focusUid);
      return;
    }
    if (t?.closest?.("[data-act=\"sort\"]")) { cycleSort(); keepFocus(); return; }
    const chip = t?.closest?.(".pxd-finder__chip");
    if (chip) { hide({ refocus: false }); onOpen(chip.getAttribute("data-uid")); return; }
    const r = t?.closest?.(".pxd-finder__row");
    if (r) {
      const id = r.getAttribute("data-id");
      const node = rows.find((x) => x.node.id === id)?.node;
      if (t?.closest?.(".pxd-finder__twisty") && node?.kind === "board") { toggle(id); keepFocus(); return; }
      openNode(node);
      keepFocus();
      return;
    }
    if (t === input || input?.contains?.(t)) {
      try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
    }
  }

  // Fix R3: after a fold or unfold (the list is rebuilt) the flyout keeps the keyboard: focus goes back to its field
  // when it had it, or when nothing else has it (a press that still landed on the body).
  function keepFocus() {
    if (!open || !input) return;
    const active = doc.activeElement;
    if (active === input) return;
    if (!active || active === doc.body || active === doc.documentElement || root.contains?.(active)) {
      try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
    }
  }

  let hoverBoardUid = null;
  const noteHoverBoard = (uid) => {
    if (uid === hoverBoardUid) return;
    hoverBoardUid = uid;
    try { onHoverBoard?.(uid); } catch { /* warming is optional */ }
  };
  function onOver(event) {
    const r = event.target?.closest?.(".pxd-finder__row");
    const node = r ? rows.find((x) => x.node.id === r.getAttribute("data-id"))?.node || null : null;
    noteHoverBoard(node?.kind === "board" && node.uid ? node.uid : null);
    if (!r) {
      // Off the rows (the search box, the recent chips, the footer): the preview goes with the row it showed.
      const t = event.target;
      if (!t?.closest?.(".pxd-finder__peek") && !t?.closest?.(".pxd-finder__list")) hidePeek();
      return;
    }
    const id = r.getAttribute("data-id");
    if (id === activeId && peek && !peek.hidden) return;
    activeId = id;
    paintActive();
    showPeek(rows.find((x) => x.node.id === id)?.node || null);
  }

  return {
    show,
    hide,
    isOpen: () => open,
    anchorNode: () => anchor?.node || null,
    // The entry's own pointer: back on the entry keeps the flyout, leaving it starts the close delay.
    anchorEnter: () => cancelClose(),
    anchorLeave: () => scheduleClose(),
    root: () => root,
    rows: () => rows.map((r) => ({ id: r.node.id, kind: r.node.kind, label: r.node.label, depth: r.depth, open: r.open, hit: r.hit, flat: Boolean(r.flat), pathSegments: r.pathSegments || null })),
    activeId: () => activeId,
    destroy() {
      if (destroyed) return;
      hide({ refocus: false });
      destroyed = true;
      for (const off of rootOffs.splice(0)) { try { off(); } catch { /* gone */ } }
      root?.remove?.();
      root = null;
    },
  };
}
