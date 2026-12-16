// MN-3. Margin notes in the PDF reader: the shared kit's note column (src/vendor/margin/kit/), fed by
// session.margin (src/margin/, MN-2). The column lives in our own element inside Roam's reader scroller
// (.PdfHighlighter), so it scrolls with the pages and nothing runs on scroll. Geometry comes from each highlight
// block's stored :pdf-highlight position and the page boxes pdf.js lays out for every page (painted or not), so a
// note beside page 80 has a place before page 80 is painted. One change notice: ResizeObserver on the scroller and
// on pdf.js' page container (zoom, page count, pane width). No graph write here except from an explicit press,
// through `margin`. Roam's own elements get no attribute or style write; the pages make room for the column
// through one class and one variable on our pane (read-margin.css).

import { createColumn, markOwner } from "../vendor/margin/kit/index.js";

export const MARGIN_KEY = "pxd-read-margin";
export const MARGIN_OWNER = "plexus-diagram";
export const MARGIN_W = 240;
export const MARGIN_GAP = 16;
export const STRIP_W = 14;
export const STRIP_GAP = 6;
// Narrower than this beside the column, a page is not worth reading: the column becomes the slim strip.
export const MIN_PAGE_W = 320;
// pdf.js leaves this much beside a page at "page-width" (scrollbar padding); our numeric fit keeps the same.
export const FIT_PAD = 40;
const PENDING_MS = 30000;
// LIVE-M: Roam's tip writes a highlight and then an empty child under it (its own note child). A Note press waits
// this long for that child before it writes a note of its own, so one press never leaves two notes.
const ROAM_CHILD_MS = 900;
// LIVE-M: frames to wait for Roam to render a note's block before its caret can go in (as LIVE-T's text margin).
const EDIT_FRAMES = 30;
// MN14-F: Remove ink asks first. A pen note's own ink under a PDF highlight is also drawn on the PDF page.
export const INK_ASK = "Remove this note's ink? Its words stay.";
export const INK_ASK_PDF = "Remove this note's ink? Its words stay. The pen strokes also leave the PDF page.";
const LINE_MAX = 80;
// LIVE-I: a notice from the reader's page watch with the same highlights (a save anywhere on the PDF's page: a note
// typed, an ink prop or an ink block taken off or brought back by an undo) reads the margin once, this long after the
// last of a run. The margin's own source watch hears only the note list under the highlights' parent.
export const NOTICE_MS = 500;

// On unless this device turned it off.
export function readMarginOn(storage) {
  try { return storage?.getItem?.(MARGIN_KEY) !== "off"; } catch { return true; }
}

export function writeMarginOn(storage, on) {
  try { storage?.setItem?.(MARGIN_KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

// The anchors the pane shows, in reading order: page, then top, then left. One per highlight block.
export function marginAnchors(shapes) {
  const list = [];
  const seen = new Set();
  for (const s of Array.isArray(shapes) ? shapes : []) {
    if (!s || typeof s.uid !== "string" || !s.uid || seen.has(s.uid)) continue;
    seen.add(s.uid);
    const r = Array.isArray(s.rects) && s.rects[0] ? s.rects[0] : { x: 0, y: 0 };
    list.push({ uid: s.uid, page: Number(s.page) || 0, y: Number(r.y) || 0, x: Number(r.x) || 0 });
  }
  list.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  return list.map((a) => ({ uid: a.uid, quote: null }));
}

// What room the margin takes. Column: the page as shown fits beside the column. Strip otherwise (a narrow pane, or a
// page zoomed wider than the room left). `reserve` is what the pages give up on the right.
export function marginLayout({ on = true, viewW = 0, pageW = 0 } = {}) {
  const view = Number(viewW);
  const page = Number(pageW);
  if (!on || !(view > 0)) return { mode: "off", reserve: 0 };
  const column = MARGIN_W + MARGIN_GAP;
  const room = view - column;
  if (room >= MIN_PAGE_W && (!(page > 0) || page <= room)) return { mode: "column", reserve: column };
  return { mode: "strip", reserve: STRIP_W + STRIP_GAP };
}

// What fit width leaves free on the right: the column when a readable page still fits beside it, else the strip.
export function fitReserve({ on = true, viewW = 0 } = {}) {
  const view = Number(viewW);
  if (!on || !(view > 0)) return 0;
  const column = MARGIN_W + MARGIN_GAP;
  return view - column - FIT_PAD >= MIN_PAGE_W ? column : STRIP_W + STRIP_GAP;
}

// pdf.js scale that makes a page `pageW` wide at `scale` fill `viewW - reserve` (its own page-width rule, with room).
export function marginFitScale({ scale = 0, pageW = 0, viewW = 0, reserve = 0 } = {}) {
  const s = Number(scale);
  const page = Number(pageW);
  const room = Number(viewW) - Number(reserve) - FIT_PAD;
  if (!(s > 0) || !(page > 0) || !(room > 0)) return 0;
  return Math.round((s * room / page) * 10000) / 10000;
}

// A highlight row's margin line: the first line of the note beside it and how many links end on it.
export function marginLine(data, uid) {
  const entries = data?.byAnchor instanceof Map ? (data.byAnchor.get(uid) || []) : [];
  if (!entries.length) return null;
  const noteId = entries[0]?.note;
  const id = typeof noteId === "object" ? noteId?.uid : noteId;
  const note = (data.notes || []).find((n) => n?.uid === id);
  const raw = String(note?.node?.string ?? note?.string ?? "");
  let line = raw.split("\n")[0].replace(/\s+/g, " ").trim();
  if (line.length > LINE_MAX) line = `${line.slice(0, LINE_MAX - 1).trimEnd()}…`;
  return { note: id || "", line, links: entries.length };
}

// The selection as a Roam PDF highlight position: each client rect in the page's own pixels (react-pdf-highlighter's
// scaled space, where x1..x2 run over `width`), so Roam's reader marks the same words at any zoom.
export function selectionPosition(clientRects, pageBox, pageNumber) {
  const box = pageBox && pageBox.width > 0 && pageBox.height > 0 ? pageBox : null;
  const n = Number(pageNumber);
  if (!box || !(n >= 1)) return null;
  const rects = [];
  for (const r of clientRects || []) {
    if (!r || !(r.width > 0) || !(r.height > 0)) continue;
    rects.push({
      x1: r.left - box.left, y1: r.top - box.top, x2: r.left - box.left + r.width, y2: r.top - box.top + r.height,
      width: box.width, height: box.height, pageNumber: n,
    });
  }
  if (!rects.length) return null;
  const boundingRect = {
    x1: Math.min(...rects.map((r) => r.x1)), y1: Math.min(...rects.map((r) => r.y1)),
    x2: Math.max(...rects.map((r) => r.x2)), y2: Math.max(...rects.map((r) => r.y2)),
    width: box.width, height: box.height, pageNumber: n,
  };
  return { boundingRect, rects, pageNumber: n };
}

// The selection's rects as page fractions, for highlightOfSelection.
export function selectionFractions(clientRects, pageBox) {
  const box = pageBox && pageBox.width > 0 && pageBox.height > 0 ? pageBox : null;
  if (!box) return [];
  const out = [];
  for (const r of clientRects || []) {
    if (!r || !(r.width > 0) || !(r.height > 0)) continue;
    out.push({ x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width, h: r.height / box.height });
  }
  return out;
}

// The shape that covers most of `fracs` on `page` and was not there before, or "".
export function pendingMatch(shapes, pending, known) {
  if (!pending) return "";
  let best = "";
  let most = 0;
  for (const s of shapes || []) {
    if (s.page !== pending.page || known?.has?.(s.uid)) continue;
    let covered = 0;
    for (const f of pending.fracs) {
      for (const r of s.rects || []) {
        const w = Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x);
        const h = Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y);
        if (w > 0 && h > 0) covered += w * h;
      }
    }
    if (covered > most) { most = covered; best = s.uid; }
  }
  return best;
}

export function createReadMargin({
  doc = globalThis.document,
  live,
  pane,
  dockParent = null,
  margin,
  storage = null,
  onState = null,
  onData = null,
  onPlaceNote = null,
  onJump = null,
  scrollerOf = null,
  now = () => Date.now(),
  roamChildMs = ROAM_CHILD_MS,
  noticeMs = NOTICE_MS,
} = {}) {
  if (!margin || !live || !pane) return null;
  const win = doc.defaultView || globalThis;
  let noticeTimer = null;
  const stopNotice = () => {
    if (noticeTimer == null) return;
    try { if (typeof win.clearTimeout === "function") win.clearTimeout(noticeTimer); else clearTimeout(noticeTimer); } catch { /* gone */ }
    noticeTimer = null;
  };
  let on = readMarginOn(storage);
  let destroyed = false;
  let column = null;
  let scroller = null;
  let viewerEl = null;
  let resize = null;
  let rebuild = null;
  let shapes = new Map();
  let byPage = new Map();
  let anchors = [];
  let anchorKey = "";
  let geoKey = "";
  let stopWatch = null;
  let data = null;
  let readGen = 0;
  let layout = { mode: "off", reserve: 0 };
  let pending = null;
  let childWait = null; // LIVE-M: { uid, timer } while a Note press waits for Roam's own child under its highlight
  const endChildWait = () => {
    if (childWait) { try { win.clearTimeout(childWait.timer); } catch { /* gone */ } }
    childWait = null;
  };
  let hovered = null;
  let swallow = false;
  let menu = null;
  let backAt = null;
  const subs = new Set();
  const offs = [];
  const stats = { reads: 0, notices: 0, attaches: 0 };
  let pages = null;
  const rectCache = new Map();

  const unmark = markOwner(pane, MARGIN_OWNER);
  const rootEl = doc.createElement("div");
  rootEl.className = "pxd-mgn";
  const dock = doc.createElement("div");
  dock.className = "pxd-mgn-dock";
  const backBtn = doc.createElement("button");
  backBtn.type = "button";
  backBtn.className = "pxd-mgn-back pxd-chrome";
  backBtn.textContent = "Back";
  backBtn.setAttribute("aria-label", "Back to where you were reading");
  backBtn.hidden = true;
  backBtn.setAttribute("hidden", "");
  dock.append(backBtn);
  (dockParent || pane).append(dock);

  const listen = (node, type, fn, opts) => {
    if (!node?.addEventListener) return;
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener?.(type, fn, opts));
  };
  const say = () => { try { onState?.(api.state()); } catch { /* host */ } };

  // Geometry ------------------------------------------------------------------------------------------------
  const findScroller = () => {
    if (typeof scrollerOf === "function") return scrollerOf();
    return live.querySelector?.(".PdfHighlighter") || null;
  };
  const pageBoxes = () => {
    if (pages) return pages;
    pages = new Map();
    if (!scroller || !rootEl.isConnected) return pages;
    let origin = null;
    try { origin = rootEl.getBoundingClientRect(); } catch { origin = null; }
    if (!origin) return pages;
    for (const node of scroller.querySelectorAll?.(".page") || []) {
      const n = Number(node.getAttribute?.("data-page-number"));
      if (!(n >= 1) || pages.has(n)) continue;
      let r = null;
      try { r = node.getBoundingClientRect(); } catch { r = null; }
      if (!r || !(r.width > 0) || !(r.height > 0)) continue;
      // The page's border (pdf.js draws pages inside a 9 px border) is not part of the page's own space.
      const bl = Number(node.clientLeft) || 0;
      const bt = Number(node.clientTop) || 0;
      const w = Number(node.clientWidth) || r.width;
      const h = Number(node.clientHeight) || r.height;
      pages.set(n, { x: r.left - origin.left + bl, y: r.top - origin.top + bt, w, h });
    }
    return pages;
  };
  const rectsOf = (anchorId) => {
    const hit = rectCache.get(anchorId);
    if (hit) return hit;
    const shape = shapes.get(anchorId);
    const box = shape ? pageBoxes().get(shape.page) : null;
    if (!box) return [];
    const out = shape.rects.map((r) => ({ x: box.x + r.x * box.w, y: box.y + r.y * box.h, w: r.w * box.w, h: r.h * box.h }));
    rectCache.set(anchorId, out);
    return out;
  };
  const yOf = (anchorId) => {
    const first = rectsOf(anchorId)[0];
    return first ? first.y : null;
  };
  // The highlight under a client point, from the stored geometry (never from pointer events on Roam's marks).
  const anchorAt = (clientX, clientY) => {
    let origin = null;
    try { origin = rootEl.getBoundingClientRect(); } catch { origin = null; }
    if (!origin) return null;
    const x = Number(clientX) - origin.left;
    const y = Number(clientY) - origin.top;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    for (const [n, box] of pageBoxes()) {
      if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) continue;
      const fx = (x - box.x) / box.w;
      const fy = (y - box.y) / box.h;
      const slackX = 2 / box.w;
      const slackY = 2 / box.h;
      let best = null;
      let area = Infinity;
      for (const s of byPage.get(n) || []) {
        for (const r of s.rects) {
          if (fx < r.x - slackX || fx > r.x + r.w + slackX || fy < r.y - slackY || fy > r.y + r.h + slackY) continue;
          const a = r.w * r.h;
          if (a < area) { area = a; best = s.uid; }
        }
      }
      return best;
    }
    return null;
  };
  const pageWidthNow = () => {
    const first = scroller?.querySelector?.(".page");
    if (!first) return 0;
    try { return Number(first.getBoundingClientRect().width) || 0; } catch { return 0; }
  };
  const applyLayout = () => {
    const next = marginLayout({ on: on && Boolean(column), viewW: Number(scroller?.clientWidth) || 0, pageW: pageWidthNow() });
    if (next.mode === layout.mode && next.reserve === layout.reserve) return false;
    layout = next;
    pane.classList.toggle("pxd-read--mgn", next.mode !== "off");
    pane.classList.toggle("pxd-read--mgn-strip", next.mode === "strip");
    if (next.mode === "off") pane.style.removeProperty?.("--pxd-mgn-reserve");
    else pane.style.setProperty?.("--pxd-mgn-reserve", `${next.reserve}px`);
    if (column && next.mode !== "off") column.setMode(next.mode);
    return true;
  };
  // The one change notice: zoom, page count, pane width, a reader rebuilt, new highlight geometry.
  const notice = () => {
    if (destroyed) return;
    stats.notices += 1;
    if (column && (!rootEl.isConnected || (scroller && !scroller.isConnected))) { reattach(); return; }
    pages = null;
    rectCache.clear();
    const moved = applyLayout();
    if (moved) { pages = null; rectCache.clear(); }
    for (const cb of [...subs]) { try { cb(); } catch { /* kit */ } }
    say();
  };
  const geometry = {
    rectsOf,
    yOf,
    anchorAt,
    onChange(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    inlineSlot: () => null,
  };

  // Observers: sizes only. A disconnected reader (Roam rebuilt it) is noticed by the same observer; a short child
  // watch then waits for the new one and stops.
  const RO = win.ResizeObserver;
  const MO = win.MutationObserver;
  const observe = () => {
    resize?.disconnect?.();
    resize = null;
    if (typeof RO !== "function" || !scroller) return;
    resize = new RO(() => notice());
    try { resize.observe(scroller); } catch { /* stub */ }
    viewerEl = scroller.querySelector?.(".pdfViewer") || null;
    if (viewerEl) { try { resize.observe(viewerEl); } catch { /* stub */ } }
  };
  const stopRebuild = () => {
    try { rebuild?.disconnect?.(); } catch { /* stub */ }
    rebuild = null;
  };
  const waitRebuild = () => {
    if (rebuild || !on || typeof MO !== "function" || destroyed) return;
    rebuild = new MO(() => {
      if (findScroller()?.querySelector?.(".page")) { stopRebuild(); attach(); }
    });
    try { rebuild.observe(live, { childList: true, subtree: true }); } catch { rebuild = null; }
  };

  // Column --------------------------------------------------------------------------------------------------
  let base = null;
  const kitBase = () => {
    if (!base) {
      try { base = margin.kitHost?.({ doc, root: rootEl }) || {}; } catch { base = {}; }
    }
    return base;
  };
  const closeMenu = () => {
    const m = menu;
    menu = null;
    try { m?.off?.(); } catch { /* gone */ }
    try { m?.el?.remove(); } catch { /* gone */ }
  };
  const targetsOf = (noteId) => {
    const note = (data?.notes || []).find((n) => n?.uid === noteId);
    const out = [];
    for (const link of note?.links || []) {
      if (link?.missing || typeof link?.target !== "string" || !link.target || out.includes(link.target)) continue;
      out.push(link.target);
    }
    return out;
  };
  const openMenu = (noteId, anchor) => {
    closeMenu();
    const el = doc.createElement("div");
    el.className = "pxd-mgn-menu";
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", "Margin note");
    const item = (act, text) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "pxd-mgn-menu__item";
      b.setAttribute("role", "menuitem");
      b.setAttribute("data-mgn-act", act);
      b.textContent = text;
      el.append(b);
      return b;
    };
    const first = item("board", "Add to board");
    item("open", "Open in sidebar");
    // MN-14: a note lifted from paper keeps its ink; this takes it off (asked first, one undo step).
    let inked = false;
    try { inked = Boolean(margin.inkOf?.(noteId)); } catch { inked = false; }
    if (inked && typeof margin.removeInk === "function") item("ink", "Remove ink…");
    anchor.after?.(el);
    const onKey = (e) => {
      e.stopPropagation?.();
      if (e.key === "Escape") { e.preventDefault?.(); closeMenu(); try { anchor.focus?.({ preventScroll: true }); } catch { /* stub */ } }
    };
    const onClick = (e) => {
      const act = e.target?.closest?.("[data-mgn-act]")?.getAttribute?.("data-mgn-act");
      if (!act) return;
      e.stopPropagation?.();
      if (act === "ink") { askInk(); return; }
      closeMenu();
      if (act === "ink-yes") { removeInk(noteId); return; }
      if (act === "ink-no") { try { anchor.focus?.({ preventScroll: true }); } catch { /* stub */ } return; }
      if (act === "board") placeNote(noteId);
      else if (act === "open") { try { margin.open?.(noteId, { where: "sidebar" }); } catch { /* host */ } }
    };
    // The question replaces the menu's items: Remove or Cancel, Cancel focused.
    const askInk = () => {
      el.replaceChildren?.();
      const q = doc.createElement("div");
      q.className = "pxd-mgn-menu__ask";
      let onPdf = false;
      try { onPdf = margin.inkOf?.(noteId)?.onPdf === true; } catch { onPdf = false; }
      q.textContent = onPdf ? INK_ASK_PDF : INK_ASK;
      el.append(q);
      item("ink-yes", "Remove ink");
      const no = item("ink-no", "Cancel");
      try { no.focus?.({ preventScroll: true }); } catch { /* stub */ }
    };
    const onDown = (e) => { if (!el.contains?.(e.target) && e.target !== anchor) closeMenu(); };
    el.addEventListener("keydown", onKey);
    el.addEventListener("click", onClick);
    win.addEventListener?.("pointerdown", onDown, true);
    menu = {
      el,
      noteId,
      off() {
        el.removeEventListener("keydown", onKey);
        el.removeEventListener("click", onClick);
        win.removeEventListener?.("pointerdown", onDown, true);
      },
    };
    try { first.focus?.({ preventScroll: true }); } catch { /* stub */ }
  };
  // The margin redraws the note without its ink and says so in a toast when Roam refuses the write.
  const removeInk = async (noteId) => {
    try { await margin.removeInk({ note: noteId }); } catch { /* margin */ }
  };
  const placeNote = (noteId) => {
    if (!noteId) return;
    const rows = [{ uid: noteId }, ...targetsOf(noteId).map((uid) => ({ uid }))];
    try { onPlaceNote?.(rows, { note: noteId }); } catch { /* host */ }
  };
  const hideBack = () => {
    backAt = null;
    backBtn.hidden = true;
    backBtn.setAttribute("hidden", "");
  };
  const jumpTo = (anchorId) => {
    const top = Number(scroller?.scrollTop) || 0;
    backAt = { top };
    backBtn.hidden = false;
    backBtn.removeAttribute("hidden");
    try { onJump?.(anchorId); } catch { /* host */ }
  };
  const hostFor = () => {
    const b = kitBase();
    return {
      ...b,
      mountNote(noteId, el) {
        const body = doc.createElement("div");
        body.className = "pxd-mgn-body";
        const more = doc.createElement("button");
        more.type = "button";
        more.className = "pxd-mgn-more";
        more.textContent = "⋯";
        more.setAttribute("aria-label", "Margin note menu");
        more.setAttribute("aria-haspopup", "menu");
        el.append(body, more);
        const onMore = (e) => {
          e.stopPropagation?.();
          if (menu?.noteId === noteId) { closeMenu(); return; }
          openMenu(noteId, more);
        };
        more.addEventListener("click", onMore);
        let dispose = null;
        try { dispose = b.mountNote?.(noteId, body); } catch { dispose = null; }
        return () => {
          if (menu?.noteId === noteId) closeMenu();
          more.removeEventListener("click", onMore);
          try { if (typeof dispose === "function") dispose(); } catch { /* host */ }
          body.remove();
          more.remove();
        };
      },
      open(target, link) {
        const id = link?.anchorId;
        if (id != null && shapes.has(id) && !link?.elsewhere) { jumpTo(id); return; }
        if (typeof b.open === "function") { b.open(target, link); return; }
        try { margin.open?.(target, { where: "sidebar" }); } catch { /* host */ }
      },
      createNote: (anchorId) => noteFor(anchorId),
      describeAnchor(anchorId) {
        const info = data?.anchors instanceof Map ? data.anchors.get(anchorId) : null;
        if (info?.preview) return info.preview;
        const s = shapes.get(anchorId);
        return s ? `highlight on page ${s.page}` : null;
      },
      labels: () => {
        if (typeof b.labels === "function") return b.labels();
        try { return margin.labels?.()?.recent || []; } catch { return []; }
      },
      checkLabel: typeof b.checkLabel === "function" ? b.checkLabel : (label) => margin.checkLabel?.(label) ?? { ok: true, label },
    };
  };
  const makeColumn = () => {
    const made = createColumn({
      root: rootEl,
      owner: MARGIN_OWNER,
      side: "right",
      width: MARGIN_W,
      gap: 10,
      mode: layout.mode === "strip" ? "strip" : "column",
      scroller,
      geometry,
      host: hostFor(),
    });
    if (!made?.ok) return null;
    // The pick bar's dock is sticky only inside a tall parent; ours is in the pane, over the reader.
    try { if (made.pick?.element) dock.prepend(made.pick.element); } catch { /* kit */ }
    return made;
  };

  // Data ----------------------------------------------------------------------------------------------------
  const read = async () => {
    if (destroyed || !column || !anchors.length && !data) return;
    const gen = ++readGen;
    let got = null;
    try { got = await margin.read(anchors); } catch { got = null; }
    if (destroyed || gen !== readGen || !got) return;
    stats.reads += 1;
    // A failed read (offline, a pull error) keeps what is on screen.
    if (got.failed && data) return;
    data = got;
    column?.setData(got);
    try { onData?.(got); } catch { /* host */ }
    say();
    takeChild();
  };
  const rewatch = () => {
    try { stopWatch?.(); } catch { /* gone */ }
    stopWatch = null;
    if (!column || !anchors.length) return;
    try { stopWatch = margin.watch?.(anchors, () => { void read(); }) || null; } catch { stopWatch = null; }
  };
  const attach = () => {
    if (destroyed || !on) return false;
    const next = findScroller();
    if (!next) return false;
    if (next === scroller && column && rootEl.parentNode === next) return true;
    if (column && next !== scroller) { closeMenu(); column.destroy(); column = null; }
    scroller = next;
    stopRebuild();
    scroller.append(rootEl);
    stats.attaches += 1;
    observe();
    pages = null;
    rectCache.clear();
    layout = { mode: "off", reserve: 0 };
    if (!column) column = makeColumn();
    if (!column) return false;
    applyLayout();
    rewatch();
    if (data) column.setData(data);
    void read();
    say();
    return true;
  };
  function reattach() {
    if (column) { closeMenu(); column.destroy(); column = null; }
    resize?.disconnect?.();
    resize = null;
    rootEl.remove();
    scroller = null;
    if (!attach()) waitRebuild();
  }
  // `keep`: the margin is only turned off on this PDF, so its highlight list stays for turning it on again.
  const detach = ({ keep = false } = {}) => {
    stopNotice();
    closeMenu();
    hideBack();
    readGen += 1;
    pending = null;
    endChildWait();
    try { stopWatch?.(); } catch { /* gone */ }
    stopWatch = null;
    stopRebuild();
    resize?.disconnect?.();
    resize = null;
    if (column) { column.destroy(); column = null; }
    rootEl.remove();
    scroller = null;
    viewerEl = null;
    pages = null;
    rectCache.clear();
    layout = { mode: "off", reserve: 0 };
    data = null;
    // The next attach may be another PDF: nothing of this one may be placed on its pages before its setShapes.
    if (!keep) {
      shapes = new Map();
      byPage = new Map();
      anchors = [];
      anchorKey = "";
      geoKey = "";
    }
    pane.classList.remove("pxd-read--mgn", "pxd-read--mgn-strip");
    pane.style.removeProperty?.("--pxd-mgn-reserve");
    say();
  };

  // A new highlight list: anchors in reading order, the page index, and a fresh read when the set changed.
  const setShapes = (list) => {
    if (destroyed) return;
    const next = new Map();
    const paged = new Map();
    for (const s of Array.isArray(list) ? list : []) {
      if (!s?.uid || next.has(s.uid) || !Array.isArray(s.rects) || !s.rects.length) continue;
      next.set(s.uid, s);
      if (!paged.has(s.page)) paged.set(s.page, []);
      paged.get(s.page).push(s);
    }
    shapes = next;
    byPage = paged;
    anchors = marginAnchors(list);
    const key = anchors.map((a) => a.uid).join(" ");
    const geo = [...next.values()].map((s) => `${s.uid}:${s.page}:${s.rects.map((r) => `${r.x},${r.y},${r.w},${r.h}`).join(";")}`).join("|");
    const changedSet = key !== anchorKey;
    const changedGeo = geo !== geoKey;
    anchorKey = key;
    geoKey = geo;
    if (pending) {
      if (now() - pending.at > PENDING_MS) pending = null;
      else {
        const uid = pendingMatch(list, pending, pending.known);
        if (uid) { pending = null; void noteAfterRoam(uid); }
      }
    }
    if (!column) return;
    if (changedGeo) { rectCache.clear(); for (const cb of [...subs]) { try { cb(); } catch { /* kit */ } } }
    stopNotice();
    if (changedSet) { rewatch(); void read(); return; }
    const fire = () => { noticeTimer = null; void read(); };
    noticeTimer = typeof win.setTimeout === "function" ? win.setTimeout(fire, noticeMs) : setTimeout(fire, noticeMs);
  };

  // Focus the highlight's note, or make one (an explicit press). One note per highlight per press burst: a
  // second call for the same highlight while the first is writing waits for it instead of writing again.
  const making = new Map();
  function noteFor(anchorId) {
    if (destroyed || !anchorId) return Promise.resolve({ ok: false, reason: "missing" });
    const busy = making.get(anchorId);
    if (busy) return busy;
    const run = noteForNow(anchorId).finally(() => { making.delete(anchorId); });
    making.set(anchorId, run);
    return run;
  }
  async function noteForNow(anchorId) {
    if (!on) setOn(true);
    if (!column) return { ok: false, reason: "no-column" };
    const have = column.notesOf(anchorId);
    if (have.length) {
      if (column.focusNote(have[0])) editSoon(have[0]);
      return { ok: true, uid: have[0], made: false };
    }
    let res = null;
    try { res = await margin.addNote({ anchor: anchorId, text: "" }); } catch { res = null; }
    if (!res?.ok || !res.uid) return { ok: false, reason: res?.reason || "failed" };
    await read();
    if (column?.focusNote(res.uid)) editSoon(res.uid);
    else if (column) {
      // The read trailed the write: show it as soon as the next read has it.
      const uid = res.uid;
      const off = () => subs.delete(probe);
      const probe = () => { if (column?.focusNote(uid)) { off(); editSoon(uid); } };
      subs.add(probe);
      win.setTimeout?.(off, 3000);
    }
    return { ok: true, uid: res.uid, made: true };
  }

  // LIVE-M: the highlight a Note press waited for is in. Roam writes its empty child under it a moment later (that
  // child becomes the note). Read now; with no note yet, the next read that shows one focuses it, and after roamChildMs
  // with none the press makes its own. One press never leaves two notes.
  function takeChild() {
    if (!childWait || !column?.notesOf(childWait.uid).length) return;
    const uid = childWait.uid;
    endChildWait();
    void noteFor(uid);
  }
  async function noteAfterRoam(anchorId) {
    endChildWait();
    await read();
    if (destroyed || !on) return;
    if (column?.notesOf(anchorId).length || !(Number(roamChildMs) > 0)) { void noteFor(anchorId); return; }
    const timer = win.setTimeout(() => {
      if (childWait?.uid !== anchorId) return;
      childWait = null;
      if (!destroyed && on) void noteFor(anchorId);
    }, Number(roamChildMs));
    childWait = { uid: anchorId, timer };
  }

  // LIVE-M: a note the user just asked for gets Roam's caret, not only its box's focus (typing into a focused box went
  // nowhere). Roam renders the block a frame or two after the box mounts: try for EDIT_FRAMES frames, and stop as soon
  // as focus has left the box (the user moved on) or Roam's editor is already open in it.
  function editSoon(noteId) {
    const frame = typeof win.requestAnimationFrame === "function" ? (fn) => win.requestAnimationFrame(fn) : (fn) => win.setTimeout(fn, 16);
    let left = EDIT_FRAMES;
    const step = () => {
      if (destroyed || !column) return;
      const box = [...(rootEl.querySelectorAll?.(".mgn-note") || [])].find((b) => b.getAttribute?.("data-note-id") === noteId);
      const active = doc.activeElement;
      if (!box || !(active === box || box.contains?.(active))) return;
      if (String(active?.tagName || "").toLowerCase() === "textarea") return;
      if (kitBase().editNote?.(noteId, box)) return;
      left -= 1;
      if (left > 0) frame(step);
    };
    frame(step);
  }

  // A Note press on a fresh selection whose highlight Roam writes after a colour pick: the note follows the
  // highlight that appears over these rects within PENDING_MS.
  const notePending = ({ page, fracs }) => {
    pending = { page, fracs, at: now(), known: new Set(shapes.keys()) };
  };
  // The press is over without a colour pick (another path wrote or skipped the highlight, the picker was dismissed,
  // a new selection started): no later highlight may take a note from it.
  const clearPending = () => { pending = null; };

  function setOn(next) {
    const want = Boolean(next);
    if (want === on && (!want || column)) return on;
    on = want;
    writeMarginOn(storage, on);
    if (on) { if (!attach()) waitRebuild(); } else detach({ keep: true });
    say();
    return on;
  }

  // Pick mode: a press on a highlight offers it to the column. Only while pick mode is on.
  const onPickDown = (e) => {
    swallow = false;
    if (!column?.pick?.active) return;
    if (e.target?.closest?.(".pxd-mgn, .pxd-mgn-dock")) return;
    const id = anchorAt(e.clientX, e.clientY);
    if (!id) return;
    swallow = true;
    e.preventDefault?.();
    e.stopPropagation?.();
    column.offer(id);
  };
  const onPickRest = (e) => {
    if (!swallow) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    if (e.type === "click") swallow = false;
  };
  listen(live, "pointerdown", onPickDown, true);
  listen(live, "mousedown", onPickRest, true);
  listen(live, "mouseup", onPickRest, true);
  listen(live, "click", onPickRest, true);
  listen(backBtn, "click", (e) => {
    e.stopPropagation?.();
    const at = backAt;
    hideBack();
    if (at && scroller) scroller.scrollTop = at.top;
  });

  const api = {
    attach: () => { if (!attach()) waitRebuild(); return Boolean(column); },
    detach: () => detach(),
    notice,
    setShapes,
    setOn,
    isOn: () => on,
    active: () => Boolean(column),
    noteFor,
    notePending,
    clearPending,
    focusFor(anchorId) {
      if (!column) return false;
      const ids = column.notesOf(anchorId);
      return ids.length ? column.focusNote(ids[0]) : false;
    },
    hover(anchorId) {
      const id = anchorId || null;
      if (id === hovered || !column) return;
      hovered = id;
      column.hoverAnchor(id && shapes.has(id) ? id : null);
    },
    decorate(rows) {
      if (!data || !Array.isArray(rows)) return rows;
      return rows.map((row) => {
        const m = marginLine(data, row?.uid);
        return m ? { ...row, margin: m } : row;
      });
    },
    fitReserve() {
      if (!on) return 0;
      return fitReserve({ on, viewW: Number(findScroller()?.clientWidth) || 0 });
    },
    layout: () => ({ ...layout }),
    state: () => ({ on, active: Boolean(column), mode: layout.mode, notes: column?.stats?.().notes || 0 }),
    data: () => data,
    column: () => column,
    geometry: () => geometry,
    element: () => rootEl,
    stats: () => ({ ...stats, subs: subs.size, column: column?.stats?.() || null }),
    destroy() {
      if (destroyed) return;
      detach();
      destroyed = true;
      for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
      subs.clear();
      dock.remove();
      try { unmark(); } catch { /* gone */ }
    },
  };
  return api;
}
