// The note column for hosts with no margin of their own. Boxes sit beside
// their first anchor (placeNotes), relaid out in one animation frame when a
// box changes height or the host reports a geometry change. Boxes far from
// the viewport hold a placeholder until near. Modes: "column", "strip" (slim
// markers, a note opens as a popover) and "inline" (the host names the
// element a box goes after). No scroll listener: the column lives inside the
// scroller.

import { button, checkMount, frame, listenerBag, make, pointIn, rectIn } from "./dom.js";
import { applyTheme, resolveTheme } from "./theme.js";
import { placeNotes } from "./layout.js";
import { createChips } from "./chips.js";
import { createConnectors } from "./connectors.js";
import { openLabelEditor } from "./label-editor.js";
import { createPick } from "./pick.js";

const MODES = new Set(["column", "strip", "inline"]);
const DRAG_THRESHOLD = 4;
const MARKER_SIZE = 12;
const KEEP_OPEN = ".bp3-portal, .rm-autocomplete__results, .mgn-editor";

function noteIdOf(note) {
  return note?.uid ?? note?.id ?? null;
}

function defaultAnchorOf(link) {
  if (link.anchorId != null) return link.anchorId;
  if ("anchorId" in link || link.elsewhere || link.missing) return null;
  return link.target ?? null;
}

function findScroller(root) {
  const win = root.ownerDocument.defaultView;
  for (let node = root; node && node.nodeType === 1; node = node.parentNode) {
    const overflow = win?.getComputedStyle?.(node)?.overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

function entryIdOf(entry) {
  if (entry == null) return null;
  if (typeof entry !== "object") return String(entry);
  const note = "note" in entry ? entry.note : entry;
  if (note == null) return null;
  return typeof note === "object" ? noteIdOf(note) : String(note);
}

function idsOf(list) {
  const ids = [];
  for (const entry of list || []) {
    const id = entryIdOf(entry);
    if (id != null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function byAnchorOf(model, entries) {
  const map = new Map();
  const given = model?.byAnchor;
  if (given instanceof Map) {
    for (const [k, v] of given) map.set(k, idsOf(v));
    return map;
  }
  if (given && typeof given === "object") {
    for (const [k, v] of Object.entries(given)) map.set(k, idsOf(v));
    return map;
  }
  for (const entry of entries.values()) {
    for (const a of entry.anchorIds) {
      if (!map.has(a)) map.set(a, []);
      map.get(a).push(entry.id);
    }
  }
  return map;
}

export function createColumn({
  root,
  owner,
  side = "right",
  width = 240,
  offset = 0,
  gap = 10,
  mode = "column",
  theme,
  scroller,
  mountMargin = 800,
  estimate = 64,
  defaultLabel = "about",
  geometry = {},
  host = {},
} = {}) {
  const allowed = checkMount(root, owner);
  if (!allowed.ok) return allowed;
  if (!MODES.has(mode)) mode = "column";
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const bag = listenerBag();
  const dragBag = listenerBag();
  const popBag = listenerBag();
  const entries = new Map(); // id -> entry
  let order = [];
  let model = { notes: [] };
  let byAnchor = new Map();
  let cancelFrame = null;
  let destroyed = false;
  let editor = null;
  let popover = null; // { entry, el, marker }
  let lines = null; // { kind: "note"|"anchor"|"link"|"drag", id, link }
  let litAnchor = null;
  let suppressClick = false;
  let drag = null;
  const timers = new Set();
  const anchorOf = host.anchorOf || defaultAnchorOf;

  const column = make(doc, "div", { className: "mgn-root mgn-column", attrs: { "data-side": side === "left" ? "left" : "right", role: "complementary", "aria-label": "Margin notes" } });
  if (side === "left") column.classList.add("mgn-column--left");
  column.style.setProperty("--mgn-col-w", `${width}px`);
  column.style.setProperty("--mgn-col-offset", `${offset}px`);
  const stack = make(doc, "div", { className: "mgn-stack" });
  const strip = make(doc, "div", { className: "mgn-strip" });
  column.append(stack, strip);
  root.append(column);

  const connectors = createConnectors(root, { owner, theme });
  const currentTheme = () => resolveTheme(root, host.theme?.() ?? theme);
  const themed = new Set([column]);
  const paint = () => { const t = currentTheme(); for (const el of themed) applyTheme(el, t); };
  paint();

  // Observers ---------------------------------------------------------------
  const RO = win?.ResizeObserver;
  const IO = win?.IntersectionObserver;
  const resizeObserver = RO ? new RO((records) => {
    let changed = false;
    for (const record of records) {
      const entry = boxEntry(record.target);
      if (!entry || !entry.mounted) continue;
      const size = record.borderBoxSize?.[0]?.blockSize ?? record.contentRect?.height;
      if (size != null && Math.abs(size - entry.height) > 0.5) {
        entry.height = size;
        changed = true;
      }
    }
    if (changed) schedule();
  }) : null;
  const ioRoot = scroller === undefined ? findScroller(root) : scroller;
  const intersection = IO ? new IO((records) => {
    for (const record of records) {
      const entry = boxEntry(record.target);
      if (!entry) continue;
      entry.near = record.isIntersecting;
      if (entry.near) mount(entry);
      else unmount(entry, false);
    }
  }, { root: ioRoot || null, rootMargin: `${mountMargin}px 0px` }) : null;
  const offGeometry = typeof geometry.onChange === "function" ? geometry.onChange(() => schedule()) : null;

  function boxEntry(node) {
    const box = node?.closest?.(".mgn-note");
    if (!box) return null;
    const id = box.getAttribute("data-note-id");
    const entry = entries.get(id);
    return entry && entry.box === box ? entry : null;
  }

  // Entries -----------------------------------------------------------------
  function createEntry(id) {
    const box = make(doc, "div", { className: "mgn-note mgn-note--placeholder", attrs: { "data-note-id": id, tabindex: "-1", role: "group", "aria-label": "Margin note" } });
    const head = make(doc, "div", { className: "mgn-note__head" });
    const dot = button(doc, "mgn-dot", "Link this note to highlights (click to pick, drag to a highlight)");
    head.append(dot);
    const body = make(doc, "div", { className: "mgn-note__body" });
    const chipsHost = make(doc, "div", { className: "mgn-note__chips" });
    box.append(head, body, chipsHost);
    box.style.height = `${estimate}px`;
    return { id, box, body, chipsHost, dot, marker: null, wrap: null, chips: null, dispose: null, mounted: false, observed: false, near: false, stale: false, height: estimate, y: null, markerY: null, anchorIds: [], links: [], note: null, index: 0 };
  }

  function mount(entry) {
    if (entry.mounted || destroyed) return;
    entry.mounted = true;
    entry.box.classList.remove("mgn-note--placeholder");
    entry.box.style.height = "";
    try {
      const dispose = host.mountNote?.(entry.id, entry.body);
      entry.dispose = typeof dispose === "function" ? dispose : null;
    } catch (error) {
      entry.dispose = null;
      console.warn("[mgn] mountNote failed", error);
    }
    entry.chips = createChips(entry.chipsHost, {
      owner,
      links: entry.links,
      describe: (link) => describe(link),
      onRename: (link, el) => rename(entry, link, el),
      onUnlink: (link) => host.unlink?.(entry.id, link),
      onOpen: (link) => host.open?.(link.target, link),
      onHover: (link) => {
        if (link) drawLines({ kind: "link", id: entry.id, link });
        else if (lines?.kind === "link") drawLines({ kind: "note", id: entry.id });
      },
    });
    if (!entry.chips.ok) entry.chips = null;
    resizeObserver?.observe(entry.box);
  }

  function unmount(entry, force) {
    if (!entry.mounted) return;
    if (!force && (entry.box.contains(doc.activeElement) || popover?.entry === entry)) return;
    entry.mounted = false;
    resizeObserver?.unobserve(entry.box);
    try { entry.dispose?.(); } catch (error) { console.warn("[mgn] note dispose failed", error); }
    entry.dispose = null;
    entry.body.textContent = "";
    entry.chips?.destroy();
    entry.chips = null;
    entry.box.classList.add("mgn-note--placeholder");
    entry.box.style.height = `${entry.height}px`;
  }

  function removeEntry(entry) {
    if (popover?.entry === entry) closePopover(false);
    unmount(entry, true);
    intersection?.unobserve(entry.box);
    entry.box.remove();
    entry.marker?.remove();
    entry.wrap?.remove();
    themed.delete(entry.wrap);
    entries.delete(entry.id);
  }

  function describe(link) {
    const given = host.describe?.(link);
    if (given) return given;
    const anchors = model.anchors;
    const key = link.anchorId ?? link.target;
    const info = anchors instanceof Map ? anchors.get(key) : anchors?.[key];
    if (!info) return null;
    return { text: info.preview ?? info.text ?? info.quote, missing: info.missing };
  }

  function placeBox(entry) {
    // Keep DOM order equal to model order without moving boxes already placed.
    let next = null;
    for (let i = entry.index + 1; i < order.length; i += 1) {
      const other = entries.get(order[i]);
      if (other && other.box.parentNode === stack) { next = other.box; break; }
    }
    stack.insertBefore(entry.box, next);
  }

  // Data --------------------------------------------------------------------
  function setData(next) {
    if (destroyed) return;
    model = next || { notes: [] };
    const seen = new Map();
    order = [];
    for (const note of model.notes || []) {
      const id = noteIdOf(note);
      if (id == null || seen.has(id)) continue;
      seen.set(id, note);
      order.push(id);
    }
    order.forEach((id, index) => {
      const note = seen.get(id);
      let entry = entries.get(id);
      const fresh = !entry;
      if (fresh) entry = createEntry(id);
      entry.note = note;
      entry.index = index;
      entry.stale = false;
      entry.box.classList.remove("mgn-note--stale");
      entry.links = note.links || [];
      const anchors = [];
      if (note.anchorId != null) anchors.push(note.anchorId);
      for (const a of note.anchors || []) anchors.push(typeof a === "object" ? a.id : a);
      for (const link of entry.links) {
        const a = anchorOf(link);
        if (a != null) anchors.push(a);
      }
      entry.anchorIds = [...new Set(anchors)];
      if (fresh) {
        entries.set(id, entry);
        if (mode !== "inline") placeBox(entry);
      } else {
        entry.chips?.update(entry.links);
      }
    });
    for (const entry of [...entries.values()]) {
      if (seen.has(entry.id)) continue;
      if (entry.box.contains(doc.activeElement)) {
        entry.stale = true;
        entry.box.classList.add("mgn-note--stale");
      } else {
        removeEntry(entry);
      }
    }
    byAnchor = byAnchorOf(model, entries);
    if (!IO) for (const entry of entries.values()) mount(entry);
    schedule();
  }

  // Layout ------------------------------------------------------------------
  function wantY(entry) {
    const first = entry.anchorIds[0];
    if (first == null) return null;
    const y = geometry.yOf?.(first);
    if (y != null && Number.isFinite(y)) return y;
    const rects = geometry.rectsOf?.(first);
    return rects && rects[0] ? rects[0].y : null;
  }

  function schedule() {
    if (destroyed || cancelFrame) return;
    cancelFrame = frame(win, () => {
      cancelFrame = null;
      relayout();
    });
  }

  function sortedItems(heightOf) {
    const items = [];
    for (const id of order) {
      const entry = entries.get(id);
      if (!entry) continue;
      const y = wantY(entry);
      items.push({ entry, id, y, height: heightOf(entry) });
    }
    items.sort((a, b) => {
      const ay = a.y ?? Infinity;
      const by = b.y ?? Infinity;
      return ay - by || a.entry.index - b.entry.index;
    });
    return items;
  }

  function relayout() {
    if (destroyed) return;
    if (mode === "inline") {
      for (const id of order) placeInline(entries.get(id));
    } else if (mode === "column") {
      if (!RO) for (const entry of entries.values()) if (entry.mounted) entry.height = entry.box.offsetHeight || entry.height;
      const items = sortedItems((e) => e.height);
      const placedItems = items.filter((it) => it.y != null);
      const placed = placeNotes(placedItems, { top: 0, gap });
      const writes = [];
      placed.forEach((p, i) => writes.push([placedItems[i].entry, p.y]));
      for (const it of items) if (it.y == null) writes.push([it.entry, null]);
      for (const [entry, y] of writes) {
        if (y == null) {
          if (!entry.box.classList.contains("mgn-note--unplaced")) entry.box.classList.add("mgn-note--unplaced");
          entry.y = null;
          continue;
        }
        if (entry.box.classList.contains("mgn-note--unplaced")) entry.box.classList.remove("mgn-note--unplaced");
        if (entry.y !== y) {
          entry.y = y;
          entry.box.style.transform = `translateY(${Math.round(y)}px)`;
        }
        if (!entry.observed && intersection) {
          entry.observed = true;
          intersection.observe(entry.box);
        }
      }
    } else {
      const items = sortedItems(() => MARKER_SIZE).filter((it) => it.y != null);
      const placed = placeNotes(items, { top: 0, gap: 3 });
      placed.forEach((p, i) => {
        const entry = items[i].entry;
        if (!entry.marker) {
          entry.marker = button(doc, "mgn-marker", "Open margin note");
          entry.marker.setAttribute("data-note-id", entry.id);
          strip.append(entry.marker);
        }
        if (entry.markerY !== p.y) {
          entry.markerY = p.y;
          entry.marker.style.transform = `translateY(${Math.round(p.y)}px)`;
        }
      });
    }
    if (lines) drawLines(lines);
    if (pick.active) markPick();
  }

  function wrapIndex(node) {
    if (!node?.classList?.contains("mgn-inline")) return Infinity;
    const id = node.firstChild?.getAttribute?.("data-note-id");
    const entry = id != null ? entries.get(id) : null;
    return entry && entry.wrap === node ? entry.index : Infinity;
  }

  function placeInline(entry) {
    if (!entry) return;
    if (!entry.wrap) {
      entry.wrap = make(doc, "div", { className: "mgn-root mgn-inline" });
      themed.add(entry.wrap);
      applyTheme(entry.wrap, currentTheme());
    }
    if (entry.box.parentNode !== entry.wrap) {
      entry.box.style.transform = "";
      entry.y = null;
      entry.wrap.append(entry.box);
    }
    const slot = entry.anchorIds[0] != null ? geometry.inlineSlot?.(entry.anchorIds[0]) : null;
    if (slot && slot.parentNode) {
      // Several notes on one slot keep model order: skip earlier notes' wraps.
      let ref = slot;
      for (let next = ref.nextSibling; next && next !== entry.wrap && wrapIndex(next) < entry.index; next = ref.nextSibling) ref = next;
      if (ref.nextSibling !== entry.wrap) ref.after(entry.wrap);
      if (!entry.observed && intersection) {
        entry.observed = true;
        intersection.observe(entry.box);
      } else if (!intersection) mount(entry);
    } else if (entry.wrap.parentNode && !entry.box.contains(doc.activeElement)) {
      entry.wrap.remove();
    }
  }

  // Lines -------------------------------------------------------------------
  const firstRect = (anchorId) => {
    const rects = geometry.rectsOf?.(anchorId);
    return rects && rects.length ? rects[0] : null;
  };
  const boxRect = (entry) => {
    if (!entry.box.isConnected) return null;
    const r = rectIn(root, entry.box);
    return r.w || r.h ? r : null;
  };

  function drawLines(what) {
    lines = what;
    if (!connectors.ok) return;
    if (what.kind === "anchor") {
      const to = firstRect(what.id);
      const pairs = (byAnchor.get(what.id) || []).map((id) => entries.get(id)).filter(Boolean)
        .map((entry) => ({ from: boxRect(entry), to }));
      connectors.showPairs(pairs, { key: `a:${what.id}`, kind: "hover" });
      return;
    }
    const entry = entries.get(what.id);
    if (!entry) { connectors.clear(); return; }
    const from = boxRect(entry);
    if (what.kind === "link") {
      const a = anchorOf(what.link);
      connectors.show(from, [a != null ? firstRect(a) : null], { key: `n:${entry.id}`, kind: "focus" });
    } else if (what.kind === "pick") {
      connectors.show(from, pick.picks.map(firstRect), { key: `n:${entry.id}`, kind: "pick" });
    } else if (what.kind === "drag") {
      connectors.show(from, [{ x: what.point.x, y: what.point.y, w: 0, h: 0 }], { key: `n:${entry.id}`, kind: "pick" });
    } else {
      connectors.show(from, entry.anchorIds.map(firstRect), { key: `n:${entry.id}`, kind: what.focus ? "focus" : "hover" });
    }
  }

  function clearLines(kind) {
    if (lines && kind && lines.kind !== kind) return;
    lines = null;
    if (connectors.ok) connectors.clear();
  }

  // Pick --------------------------------------------------------------------
  const isLinked = (noteId, anchorId) => !!entries.get(noteId)?.anchorIds.includes(anchorId);
  const pick = createPick({
    root,
    owner,
    theme: host.theme?.() ?? theme,
    isLinked,
    describe: (anchorId) => host.describeAnchor?.(anchorId) || null,
    onChange: (s) => {
      if (s.active) {
        markPick();
        drawLines({ kind: "pick", id: s.noteId });
      } else {
        if (connectors.ok) connectors.unmark();
        clearLines("pick");
      }
      for (const entry of entries.values()) entry.box.classList.toggle("mgn-note--picking", s.active && entry.id === s.noteId);
    },
    onFinish: (noteId, picks) => {
      for (const anchorId of picks) host.link?.(noteId, anchorId, defaultLabel);
    },
  });

  function markPick() {
    if (!connectors.ok || !pick.ok) return;
    const entry = entries.get(pick.noteId);
    const list = [];
    for (const a of entry?.anchorIds || []) for (const rect of geometry.rectsOf?.(a) || []) list.push({ rect, kind: "linked" });
    for (const a of pick.picks) for (const rect of geometry.rectsOf?.(a) || []) list.push({ rect, kind: "picked" });
    connectors.mark(list);
  }

  // Label editor ------------------------------------------------------------
  function rename(entry, link, el) {
    editor?.destroy();
    editor = openLabelEditor({
      root,
      anchor: el,
      owner,
      theme: currentTheme(),
      value: link.label,
      suggestions: host.labels?.() || [],
      checkLabel: host.checkLabel,
      onCommit: (label) => {
        editor = null;
        if (label !== link.label) host.relabel?.(entry.id, link, label);
      },
      onCancel: () => { editor = null; },
    });
    if (!editor.ok) editor = null;
  }

  // Popover (strip mode) ----------------------------------------------------
  function openPopover(entry) {
    if (popover?.entry === entry) { closePopover(true); return; }
    closePopover(false);
    const el = make(doc, "div", { className: "mgn-root mgn-popover", attrs: { role: "dialog", "aria-label": "Margin note" } });
    const close = button(doc, "mgn-popover__close", "Close note", "×");
    el.append(close);
    el.style.setProperty("--mgn-col-w", `${width}px`);
    themed.add(el);
    applyTheme(el, currentTheme());
    const m = entry.marker ? rectIn(root, entry.marker) : { x: 0, y: 0, w: 0, h: 0 };
    const left = side === "left" ? m.x + m.w + 8 : m.x - width - 8;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(0, m.y - 8))}px`;
    el.append(entry.box);
    entry.box.style.transform = "";
    entry.y = null;
    root.append(el);
    popover = { entry, el };
    entry.marker?.setAttribute("aria-expanded", "true");
    mount(entry);
    popBag.on(close, "click", () => closePopover(true));
    popBag.on(el, "keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target?.closest?.(".mgn-editor")) return;
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
    });
    popBag.on(win, "pointerdown", (e) => {
      const t = e.target;
      if (el.contains(t) || entry.marker?.contains(t) || t?.closest?.(KEEP_OPEN)) return;
      closePopover(false);
    }, true);
    entry.box.focus({ preventScroll: true });
  }

  function closePopover(refocus) {
    if (!popover) return;
    const { entry, el } = popover;
    popover = null;
    popBag.clear();
    entry.marker?.setAttribute("aria-expanded", "false");
    const hadFocus = el.contains(doc.activeElement);
    if (entries.get(entry.id) === entry && mode !== "inline") placeBox(entry);
    el.remove();
    themed.delete(el);
    if ((refocus || hadFocus) && entry.marker?.isConnected) entry.marker.focus({ preventScroll: true });
    schedule();
  }

  // Events ------------------------------------------------------------------
  bag.on(column, "click", (e) => {
    const marker = e.target.closest?.(".mgn-marker");
    if (marker) {
      const entry = entries.get(marker.getAttribute("data-note-id"));
      if (entry) openPopover(entry);
    }
  });
  const onDotClick = (e) => {
    const dot = e.target.closest?.(".mgn-dot");
    if (!dot) return;
    if (suppressClick) { suppressClick = false; return; }
    const entry = boxEntry(dot);
    if (entry) api.startPick(entry.id);
  };
  const onDotDown = (e) => {
    const dot = e.target.closest?.(".mgn-dot");
    if (!dot || (e.button != null && e.button !== 0)) return;
    const entry = boxEntry(dot);
    if (!entry) return;
    suppressClick = false;
    drag = { entry, x: e.clientX, y: e.clientY, moving: false };
    dragBag.on(win, "pointermove", (ev) => {
      if (!drag) return;
      if (!drag.moving && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.moving = true;
      drawLines({ kind: "drag", id: drag.entry.id, point: pointIn(root, ev.clientX, ev.clientY) });
    });
    const end = (ev, cancelled) => {
      const d = drag;
      drag = null;
      dragBag.clear();
      if (!d?.moving) return;
      suppressClick = true;
      clearLines("drag");
      if (cancelled) return;
      const anchorId = geometry.anchorAt?.(ev.clientX, ev.clientY);
      if (anchorId != null && !isLinked(d.entry.id, anchorId)) host.link?.(d.entry.id, anchorId, defaultLabel);
    };
    dragBag.on(win, "pointerup", (ev) => end(ev, false));
    dragBag.on(win, "pointercancel", (ev) => end(ev, true));
  };
  // Boxes live in the column, in popovers and in inline wrappers: all inside root.
  bag.on(root, "click", onDotClick);
  bag.on(root, "pointerdown", onDotDown);
  bag.on(root, "pointerover", (e) => {
    const entry = boxEntry(e.target);
    if (!entry || pick.active || drag?.moving) return;
    if (lines?.kind === "note" && lines.id === entry.id) return;
    if (lines?.kind === "link" && lines.id === entry.id) return;
    drawLines({ kind: "note", id: entry.id });
  });
  bag.on(root, "pointerout", (e) => {
    const entry = boxEntry(e.target);
    if (!entry || entry.box.contains(e.relatedTarget)) return;
    if (pick.active || drag?.moving) return;
    if (entry.box.contains(doc.activeElement)) { drawLines({ kind: "note", id: entry.id, focus: true }); return; }
    if (lines && lines.id === entry.id && lines.kind !== "anchor") clearLines();
  });
  bag.on(root, "focusin", (e) => {
    const entry = boxEntry(e.target);
    if (!entry || pick.active) return;
    if (!entry.mounted) mount(entry);
    drawLines({ kind: "note", id: entry.id, focus: true });
  });
  bag.on(root, "focusout", (e) => {
    const entry = boxEntry(e.target);
    if (!entry || entry.box.contains(e.relatedTarget)) return;
    if (entry.stale) { removeEntry(entry); schedule(); return; }
    if (!pick.active && lines && lines.id === entry.id && lines.kind !== "anchor") clearLines();
    if (!entry.near && popover?.entry !== entry && mode !== "inline") {
      const id = win.setTimeout(() => {
        timers.delete(id);
        if (!entry.near && entries.get(entry.id) === entry) unmount(entry, false);
      }, 0);
      timers.add(id);
    }
  });

  // API ---------------------------------------------------------------------
  const api = {
    ok: true,
    element: column,
    get mode() { return mode; },
    get pick() { return pick; },
    get connectors() { return connectors; },
    setData,
    relayout: schedule,
    flush() {
      if (cancelFrame) { cancelFrame(); cancelFrame = null; }
      relayout();
    },
    setMode(next) {
      if (!MODES.has(next) || next === mode || destroyed) return mode;
      closePopover(false);
      const previous = mode;
      mode = next;
      column.classList.toggle("mgn-column--strip", mode === "strip");
      column.classList.toggle("mgn-column--inline", mode === "inline");
      if (previous === "inline") {
        for (const id of order) {
          const entry = entries.get(id);
          if (!entry) continue;
          entry.wrap?.remove();
          themed.delete(entry.wrap);
          entry.wrap = null;
          entry.y = null;
          placeBox(entry);
        }
      }
      if (mode !== "strip") for (const entry of entries.values()) { entry.marker?.remove(); entry.marker = null; entry.markerY = null; }
      if (mode !== "column") for (const entry of entries.values()) entry.y = null;
      schedule();
      return mode;
    },
    startPick(noteId) {
      if (!entries.has(noteId)) return { ok: false, reason: "unknown-note" };
      return pick.start(noteId);
    },
    offer(anchorId) {
      return pick.offer(anchorId);
    },
    focusNote(noteId) {
      const entry = entries.get(noteId);
      if (!entry) return false;
      if (mode === "strip") {
        if (popover?.entry !== entry) openPopover(entry);
        return true;
      }
      mount(entry);
      entry.box.scrollIntoView?.({ block: "nearest" });
      entry.box.focus({ preventScroll: true });
      return true;
    },
    hoverAnchor(anchorId) {
      for (const id of byAnchor.get(litAnchor) || []) entries.get(id)?.box.classList.remove("mgn-note--lit");
      litAnchor = anchorId ?? null;
      if (litAnchor == null) {
        if (lines?.kind === "anchor") clearLines();
        return [];
      }
      const ids = byAnchor.get(litAnchor) || [];
      for (const id of ids) entries.get(id)?.box.classList.add("mgn-note--lit");
      if (!pick.active) drawLines({ kind: "anchor", id: litAnchor });
      return [...ids];
    },
    notesOf(anchorId) {
      return [...(byAnchor.get(anchorId) || [])];
    },
    createNote(anchorId) {
      return host.createNote?.(anchorId);
    },
    refreshTheme() {
      paint();
      if (connectors.ok) connectors.refreshTheme(host.theme?.() ?? theme);
      if (pick.ok) pick.refreshTheme(host.theme?.() ?? theme);
    },
    stats() {
      let mounted = 0;
      for (const entry of entries.values()) if (entry.mounted) mounted += 1;
      return { notes: entries.size, mounted, mode };
    },
    destroy() {
      if (destroyed) return;
      closePopover(false);
      editor?.destroy();
      editor = null;
      destroyed = true;
      if (cancelFrame) { cancelFrame(); cancelFrame = null; }
      drag = null;
      dragBag.clear();
      popBag.clear();
      bag.clear();
      for (const id of timers) win.clearTimeout(id);
      timers.clear();
      for (const entry of [...entries.values()]) {
        unmount(entry, true);
        entry.wrap?.remove();
      }
      entries.clear();
      resizeObserver?.disconnect();
      intersection?.disconnect();
      try { offGeometry?.(); } catch (error) { console.warn("[mgn] geometry unsubscribe failed", error); }
      if (pick.ok) pick.destroy();
      if (connectors.ok) connectors.destroy();
      column.remove();
    },
  };
  return api;
}
