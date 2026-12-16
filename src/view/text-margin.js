// MN-9: margin notes beside text that reflows (the web reader and the EPUB pane). One adapter around the margin
// kit's note column: the kit's root is the pane's text column, so notes scroll with the words and nothing runs on
// scroll. A wide pane shows the notes in a column on the right; a narrow one puts each note under its paragraph.
// Where each highlight sits is read once per change notice (the pane's onLayout plus a ResizeObserver on the text
// column) from the painted marks, never per scroll frame. The graph is read and written only through the margin
// (`session.margin`), and only when the pane shows highlights.

import { createColumn, markOwner, ownerOf } from "../vendor/margin/kit/index.js";
import { anchorId } from "../vendor/margin/core/index.js";
import { clientRects } from "./mark-layout.js";

export const MARGIN_OWNER = "plexus-diagram";
export const MARGIN_COL_W = 220; // the note column
export const MARGIN_WIDE_MIN = 600; // the scroll box width at which notes leave the text for a column
export const MARGIN_PANE_EXTRA = 240; // what a pane adds to its width when it has notes to show
export const FURTHER_MAX = 12; // rows in the "Further down" group
const TAG_CHARS = 48;
const ROW_CHARS = 60;

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

// The margin object, or null: a function is called (the margin is made on first use), anything without the
// calls the pane needs counts as no margin.
export function resolveMargin(margin) {
  let m = margin;
  if (typeof m === "function") {
    try { m = m(); } catch { m = null; }
  }
  return m && typeof m.read === "function" && typeof m.kitHost === "function" ? m : null;
}

// The first anchor of a note in the column's sense: the kit places a note beside it.
export function firstAnchorOf(note) {
  if (!note) return null;
  if (note.anchorId != null) return note.anchorId;
  const a = note.anchors?.[0];
  if (a != null) return typeof a === "object" ? a.id : a;
  for (const link of note.links || []) if (link?.anchorId != null) return link.anchorId;
  return null;
}

export function createTextMargin({
  doc = globalThis.document,
  margin = null,
  pane = () => null,
  scroller = () => null,
  text = () => null,
  slotSelector = "[data-para]",
  onLayout = null,
  highlightAt = () => "",
  placeOf = () => "shown",
  reveal = null,
  jump = null,
  setWide = null,
  toast = null,
  owner = MARGIN_OWNER,
  colWidth = MARGIN_COL_W,
  wideMin = MARGIN_WIDE_MIN,
} = {}) {
  const win = doc?.defaultView || globalThis;
  let marginObj = null;
  let anchors = []; // [{ uid, quote, color, text }] in reading order
  let anchorSet = new Set();
  let anchorInfo = new Map();
  let model = null;
  let firsts = new Map(); // note uid -> first anchor id
  let gen = 0;
  let stopWatch = null;
  let column = null;
  let kitNow = null; // the kit host of the column now built (editNote puts Roam's caret in a note)
  let textEl = null;
  let scrollEl = null;
  let cache = null; // anchor id -> { rects, els }, rebuilt after a change notice
  let cols = false;
  let wide = false;
  let lit = null;
  let further = null;
  let unmark = null;
  let disposed = false;
  const offs = [];
  const changeFns = new Set();
  const timing = { syncMs: 0, indexMs: 0 };
  const now = () => (globalThis.performance?.now?.() ?? Date.now());
  const RO = win?.ResizeObserver;
  const resize = typeof RO === "function" ? new RO(() => sync()) : null;

  const getMargin = () => {
    if (!marginObj) marginObj = resolveMargin(margin);
    return marginObj;
  };
  const hasNotes = () => Boolean(model?.notes?.some((n) => firstAnchorOf(n) != null));
  const decideMode = () => ((scrollEl?.clientWidth || 0) >= wideMin ? "column" : "inline");

  // Geometry for the kit, in its root's coordinates (the text column; it scrolls with the words, so the numbers
  // hold while the pane scrolls). One pass over the painted marks fills every anchor at once.
  const index = () => {
    if (cache) return cache;
    const t0 = now();
    cache = new Map();
    if (!textEl) return cache;
    const o = textEl.getBoundingClientRect?.() || { left: 0, top: 0 };
    const sx = textEl.scrollLeft || 0;
    const sy = textEl.scrollTop || 0;
    for (const node of textEl.querySelectorAll("[data-pxd-hl]")) {
      if (String(node.tagName).toUpperCase() !== "MARK") continue;
      const uid = node.getAttribute("data-pxd-hl") || "";
      if (!anchorSet.has(uid)) continue;
      let e = cache.get(uid);
      if (!e) { e = { rects: [], els: [] }; cache.set(uid, e); }
      e.els.push(node);
      for (const r of clientRects(node)) e.rects.push({ x: r.left - o.left + sx, y: r.top - o.top + sy, w: r.width, h: r.height });
    }
    timing.indexMs = now() - t0;
    return cache;
  };
  const geometry = {
    rectsOf: (id) => index().get(id)?.rects || [],
    yOf: (id) => {
      const rects = index().get(id)?.rects;
      return rects && rects.length ? rects[0].y : null;
    },
    anchorAt: (x, y) => {
      let uid = "";
      try { uid = String(highlightAt(x, y) || ""); } catch { uid = ""; }
      return uid && anchorSet.has(uid) ? uid : null;
    },
    onChange: (cb) => {
      changeFns.add(cb);
      return () => { changeFns.delete(cb); };
    },
    // A note goes under the paragraph its highlight ends in, so a passage over two paragraphs is not cut.
    inlineSlot: (id) => {
      const els = index().get(id)?.els;
      const last = els?.[els.length - 1];
      return last?.closest?.(slotSelector) || null;
    },
  };

  // The kit's host: the margin's own, with the inline tag (which highlight the note is about) added to each box.
  // Made per column: root is the current text element (the web pane builds a new one on every paint), which the
  // margin marks for its theme and reads for light or dark.
  const hostFor = (m, root) => {
    const base = m.kitHost({ doc, root }) || {};
    const own = Object.create(base);
    own.mountNote = (noteId, el) => {
      let off = null;
      try { off = base.mountNote?.(noteId, el); } catch (error) { console.warn("[plexus-diagram] margin note mount failed", error); }
      const a = firsts.get(noteId);
      const info = a != null ? anchorInfo.get(a) : null;
      let tag = null;
      if (info && typeof el?.before === "function") {
        tag = doc.createElement("button");
        tag.type = "button";
        tag.className = `pxd-mgn-tag pxd-hl--${info.color || "yellow"}`;
        tag.setAttribute("data-anchor", a);
        tag.setAttribute("aria-label", `Show the highlight: ${clip(info.text, 80)}`);
        tag.textContent = clip(info.text, TAG_CHARS) || "Highlight";
        el.before(tag);
      }
      return () => {
        tag?.remove();
        if (typeof off === "function") off();
      };
    };
    own.createNote = (a) => addNote(a);
    own.describeAnchor = (a) => base.describeAnchor?.(a) || clip(anchorInfo.get(a)?.text, 40) || null;
    return own;
  };

  // Where the reader is: the first paragraph still on screen and its top, so a change of layout can put it back.
  const readingPoint = () => {
    if (!scrollEl || !textEl) return null;
    const top = scrollEl.getBoundingClientRect?.()?.top || 0;
    for (const el of textEl.querySelectorAll(slotSelector)) {
      const r = el.getBoundingClientRect?.();
      if (r && r.bottom > top) return { el, top: r.top };
    }
    return null;
  };
  const restore = (keep) => {
    if (!keep || !scrollEl) return;
    const top = keep.el.getBoundingClientRect?.()?.top;
    if (Number.isFinite(top) && top !== keep.top) scrollEl.scrollTop = (scrollEl.scrollTop || 0) + (top - keep.top);
  };
  const setCols = (on) => {
    cols = on;
    textEl?.classList?.toggle("pxd-mgn-host--cols", on);
  };
  // Column or inline, and whether the text gives up its right side to the column. The reading position stays.
  const applyLayout = () => {
    if (!column) return;
    const mode = decideMode();
    const wantCols = mode === "column" && hasNotes();
    if (mode === column.mode && wantCols === cols) return;
    const keep = readingPoint();
    setCols(wantCols);
    if (mode !== column.mode) column.setMode(mode);
    cache = null;
    column.flush();
    restore(keep);
  };

  const updateWide = () => {
    const want = anchors.length > 0 && hasNotes();
    if (want === wide) return;
    wide = want;
    try { setWide?.(want); } catch { /* the pane's own */ }
  };

  const renderFurther = () => {
    const list = textEl ? (model?.notes || []).filter((n) => {
      const a = firstAnchorOf(n);
      return a != null && placeOf(a) === "later";
    }) : [];
    if (!list.length) {
      further?.remove();
      further = null;
      return;
    }
    if (!further) {
      further = doc.createElement("div");
      further.className = "pxd-mgn-further";
      further.setAttribute("role", "group");
      further.setAttribute("aria-label", "Further down");
    }
    further.replaceChildren();
    const title = doc.createElement("div");
    title.className = "pxd-mgn-further__title";
    title.textContent = `Further down (${list.length})`;
    further.append(title);
    for (const n of list.slice(0, FURTHER_MAX)) {
      const row = doc.createElement("button");
      row.type = "button";
      row.className = "pxd-mgn-further__row";
      row.setAttribute("data-note-id", n.uid);
      const words = clip(n.node?.string, ROW_CHARS) || clip(anchorInfo.get(firstAnchorOf(n))?.text, ROW_CHARS) || "Margin note";
      row.textContent = words;
      row.setAttribute("aria-label", `Show the margin note further down: ${words}`);
      further.append(row);
    }
    if (list.length > FURTHER_MAX) {
      const more = doc.createElement("div");
      more.className = "pxd-mgn-further__more";
      more.textContent = `${list.length - FURTHER_MAX} more`;
      further.append(more);
    }
    if (further.parentElement !== textEl) textEl.append(further);
  };

  const onClick = (event) => {
    const t = event.target;
    const tag = t?.closest?.(".pxd-mgn-tag");
    const row = tag ? null : t?.closest?.(".pxd-mgn-further__row");
    if (tag || row) {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (tag) {
        const a = tag.getAttribute("data-anchor");
        if (a) { try { jump?.(a); } catch { /* the pane's own */ } }
      } else {
        void focusNote(row.getAttribute("data-note-id"));
      }
      return;
    }
    if (!column?.pick?.active || t?.closest?.(".mgn-root")) return;
    const mark = t?.closest?.("[data-pxd-hl]");
    const uid = mark ? mark.getAttribute("data-pxd-hl") || "" : "";
    if (!uid || !anchorSet.has(uid)) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    column.offer(uid);
  };
  const light = (uid) => {
    if (uid === lit || !column) return;
    lit = uid;
    column.hoverAnchor(uid);
  };
  const onOver = (event) => {
    const t = event.target;
    if (!column) return;
    if (t?.closest?.(".mgn-root")) { light(null); return; }
    const mark = t?.closest?.("[data-pxd-hl]");
    const uid = mark ? mark.getAttribute("data-pxd-hl") || "" : "";
    light(uid && anchorSet.has(uid) && column.notesOf(uid).length ? uid : null);
  };
  const onOut = (event) => {
    const rel = event.relatedTarget;
    if (lit && !(rel && textEl?.contains?.(rel))) light(null);
  };
  const listen = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };

  const teardown = () => {
    further?.remove();
    further = null;
    for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
    resize?.disconnect();
    lit = null;
    column?.destroy();
    kitNow = null;
    column = null;
    if (textEl) textEl.classList?.remove("pxd-mgn-host", "pxd-mgn-host--cols");
    cols = false;
    textEl = null;
    scrollEl = null;
    cache = null;
  };

  const build = (sc, tx) => {
    teardown();
    const p = pane();
    if (p && !unmark && ownerOf(p) == null) unmark = markOwner(p, owner);
    const host = hostFor(marginObj, tx);
    kitNow = host;
    textEl = tx;
    scrollEl = sc;
    const mode = decideMode();
    tx.classList?.add("pxd-mgn-host");
    setCols(mode === "column" && hasNotes());
    const made = createColumn({ root: tx, owner, side: "right", width: colWidth, offset: 0, gap: 10, mode, scroller: sc, geometry, host });
    if (!made?.ok) {
      tx.classList?.remove("pxd-mgn-host", "pxd-mgn-host--cols");
      textEl = null;
      scrollEl = null;
      cols = false;
      return;
    }
    column = made;
    resize?.observe(tx);
    listen(tx, "click", onClick, true);
    listen(tx, "pointerover", onOver);
    listen(tx, "pointerout", onOut);
    if (model) column.setData(model);
    renderFurther();
  };

  // The change notice: the pane painted, or the text column changed size. Never called on scroll.
  function sync() {
    if (disposed) return;
    const t0 = now();
    const sc = anchors.length && marginObj ? scroller() : null;
    const tx = sc ? text() : null;
    if (!sc || !tx) {
      if (column) teardown();
      return;
    }
    if (tx !== textEl || sc !== scrollEl || !column) build(sc, tx);
    if (!column) return;
    cache = null;
    applyLayout();
    for (const fn of [...changeFns]) fn();
    timing.syncMs = now() - t0;
  }

  const apply = () => {
    firsts = new Map();
    for (const n of model?.notes || []) {
      const a = firstAnchorOf(n);
      if (a != null && n.uid != null) firsts.set(n.uid, a);
    }
    updateWide();
    if (!column) sync();
    if (!column) return;
    column.setData(model);
    applyLayout();
    renderFurther();
  };

  async function refresh() {
    const m = getMargin();
    if (!m || disposed || !anchors.length) return model;
    const mine = ++gen;
    let data = null;
    try { data = await m.read(anchors.map((a) => ({ uid: a.uid, quote: a.quote }))); } catch (error) {
      console.warn("[plexus-diagram] margin read failed", error);
      data = null;
    }
    if (disposed || mine !== gen || !data) return model;
    // A failed anchor read comes back empty and marked: the notes on screen stay until a read succeeds.
    if (data.failed && model) return model;
    model = data;
    apply();
    return model;
  }

  function setAnchors(list) {
    if (disposed) return;
    const next = [];
    const seen = new Set();
    for (const a of list || []) {
      const uid = a?.uid ? String(a.uid) : "";
      if (!uid) continue;
      const id = anchorId(uid, a.quote ?? null);
      if (seen.has(id)) continue;
      seen.add(id);
      next.push({ uid, id, quote: a.quote ?? null, color: a.color || "", text: String(a.text ?? "") });
    }
    anchorInfo = new Map(next.map((a) => [a.id, a]));
    const same = next.length === anchors.length && next.every((a, i) => a.id === anchors[i].id);
    anchors = next;
    anchorSet = new Set(next.map((a) => a.id));
    if (same) return;
    try { stopWatch?.(); } catch { /* gone */ }
    stopWatch = null;
    cache = null;
    if (!anchors.length) {
      gen += 1;
      model = null;
      firsts = new Map();
      teardown();
      updateWide();
      return;
    }
    const m = getMargin();
    if (!m) return;
    try { stopWatch = m.watch?.(anchors.map((a) => ({ uid: a.uid, quote: a.quote })), () => { void refresh(); }) || null; } catch { stopWatch = null; }
    void refresh();
  }

  // Shows a note: a note on a passage not loaded yet asks the pane to load it first.
  async function focusNote(noteId) {
    if (!noteId || disposed) return false;
    const note = model?.notes?.find((n) => n.uid === noteId);
    const a = firstAnchorOf(note);
    if (a == null) return false;
    if (placeOf(a) !== "shown") {
      let ok = false;
      try { ok = await reveal?.(a); } catch { ok = false; }
      if (!ok || disposed) return false;
      sync();
    }
    if (!column) return false;
    column.flush();
    return column.focusNote(noteId);
  }

  async function addNote(anchorUid, text = "") {
    const m = getMargin();
    if (!m || disposed || !anchorUid) return { ok: false, reason: "no-margin" };
    let got = null;
    try { got = await m.addNote({ anchor: String(anchorUid), text: String(text ?? "") }); } catch { got = null; }
    if (!got?.ok) {
      try { toast?.("The margin note could not be made."); } catch { /* host */ }
      return got || { ok: false, reason: "failed" };
    }
    await refresh();
    if (got.uid && column && !disposed) {
      column.flush();
      if (column.focusNote(got.uid)) editSoon(got.uid);
    }
    return got;
  }

  // MFA-2: a note the pane wrote itself (in the highlight's own undo step): read it in and focus its box.
  async function showNote(noteUid) {
    if (!noteUid || disposed || !getMargin()) return false;
    await refresh();
    if (!column || disposed) return false;
    column.flush();
    const shown = column.focusNote(noteUid);
    if (shown) editSoon(noteUid);
    return shown;
  }

  // LIVE-T: a note the user just asked for gets Roam's caret, not only its box's focus (typing into a focused box went
  // nowhere). Roam renders the block a frame or two after the box mounts: try for EDIT_FRAMES frames, and stop as soon
  // as focus has left the box (the user moved on) or Roam's editor is already open in it.
  const EDIT_FRAMES = 30;
  const editSoon = (noteUid) => {
    const view = doc?.defaultView;
    const frame = typeof view?.requestAnimationFrame === "function" ? (fn) => view.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
    let left = EDIT_FRAMES;
    const step = () => {
      if (disposed || !textEl || !kitNow) return;
      const box = [...(textEl.querySelectorAll?.(".mgn-note") || [])].find((b) => b.getAttribute?.("data-note-id") === noteUid);
      const active = doc?.activeElement;
      if (!box || !(active === box || box.contains?.(active))) return;
      if (String(active?.tagName || "").toLowerCase() === "textarea") return;
      if (kitNow.editNote?.(noteUid, box)) return;
      left -= 1;
      if (left > 0) frame(step);
    };
    frame(step);
  };

  const offLayoutFns = [];
  if (typeof onLayout === "function") {
    const off = onLayout(() => sync());
    if (typeof off === "function") offLayoutFns.push(off);
  }

  return {
    setAnchors,
    addNote,
    showNote,
    focusNote,
    refresh,
    sync,
    geometry,
    available: () => Boolean(getMargin()),
    active: () => Boolean(column),
    mode: () => column?.mode || null,
    column: () => column,
    stats: () => ({ anchors: anchors.length, notes: model?.notes?.length || 0, mode: column?.mode || null, cols, wide, syncMs: timing.syncMs, indexMs: timing.indexMs, column: column?.stats?.() || null }),
    dispose() {
      if (disposed) return;
      disposed = true;
      gen += 1;
      try { stopWatch?.(); } catch { /* gone */ }
      stopWatch = null;
      for (const off of offLayoutFns.splice(0)) { try { off(); } catch { /* gone */ } }
      teardown();
      unmark?.();
      unmark = null;
      changeFns.clear();
      model = null;
    },
  };
}
