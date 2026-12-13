// HEP-11. Pen and Note on the PDF pages of the reading pane. One overlay div inside each `.page` of Roam's reader
// that has something to show (saved ink, note pins, or an active tool). Saved notes are Roam PDF highlights
// (src/model/pdf-annotate.js): one host.group per note, so one undo removes it. Off, the overlay takes no pointer
// events except its pins, and the reader scrolls and selects as before. No document or window listeners, no pointer
// capture, no writes on open, scroll or zoom.

import { dailyTitle } from "../model/journal.js";
import {
  ANNOT_COLORS, ANNOT_HEX, INK_SPACE, annotColor, pageFraction, pdfAnnotationsByPage, planPdfPenNote, planPdfTextNote, safeInkPath,
} from "../model/pdf-annotate.js";
import { markFloat } from "./float-surface.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const ANN_ATTR = "data-pxd-ann";
export const GROUP_IDLE_MS = 1100;
const MIN_STEP = 0.0008;
const POP_W = 240;
const POP_H = 118;
const AUTHOR_QUERY = "[:find ?title :in $ ?uid :where [?u :user/uid ?uid] [?u :user/display-page ?p] [?p :node/title ?title]]";
const HASH_QUERY = "[:find ?h :in $ ?u :where [?p :block/uid ?u] [?p :pdf/content-hash ?h]]";

const MESSAGES = {
  "no-pdf-page": "Roam has no notes page for this PDF yet. Make one highlight in it first.",
  "no-author": "Could not tell who you are in this graph. Nothing was saved.",
  "no-page-size": "Could not measure the page. Nothing was saved.",
  failed: "The note was not saved.",
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function svgEl(doc, tag) {
  if (typeof doc?.createElementNS === "function") return doc.createElementNS(SVG_NS, tag);
  return doc.createElement(tag);
}

function iconSvg(doc, d) {
  const svg = svgEl(doc, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  const path = svgEl(doc, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

const PEN_D = "M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12 3 13zM9.5 4l2.5 2.5";
const NOTE_D = "M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z";

function pageNumberOf(pageEl) {
  const n = Number(pageEl?.getAttribute?.("data-page-number"));
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

function overlayOf(pageEl) {
  for (const child of pageEl?.children || []) if (child?.hasAttribute?.(ANN_ATTR)) return child;
  return null;
}

function strokeD(points) {
  const s = INK_SPACE;
  const pts = points.map(([x, y]) => `${Math.round(x * s * 10) / 10} ${Math.round(y * s * 10) / 10}`);
  return pts.length === 1 ? `M${pts[0]}L${pts[0]}` : `M${pts[0]}L${pts.slice(1).join(" ")}`;
}

export function createPdfAnnotateLayer({
  doc = globalThis.document,
  readerEl = null,
  floatHost = null,
  toolsParent = null,
  toolsBefore = null,
  host = null,
  pdf = () => ({}),
  toast = null,
  onSaved = null,
  onPinClick = null,
  onModeChange = null,
  now = () => Date.now(),
  authorTitle = null,
  timers = null,
} = {}) {
  const win = () => doc?.defaultView || globalThis;
  const later = (fn, ms) => (timers?.later ? timers.later(fn, ms) : win().setTimeout?.(fn, ms));
  const cancelLater = (id) => {
    if (id == null) return;
    if (timers?.cancel) timers.cancel(id);
    else win().clearTimeout?.(id);
  };
  const say = (message) => { if (message) { try { toast?.(message); } catch { /* host */ } } };

  let mode = "off";
  let color = "yellow";
  let byPage = new Map();
  let pending = null;
  let drawing = null;
  let pop = null;
  let observer = null;
  let frame = 0;
  let dead = false;
  let chain = Promise.resolve();
  const overlays = new Set();
  const offs = [];
  const stats = { saves: 0, paints: 0 };

  const listen = (node, type, fn, opts) => {
    if (!node?.addEventListener) return;
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener?.(type, fn, opts));
  };

  // Toolbar: Pen, Note, and the colour dots while one of them is on.
  const tools = doc.createElement("div");
  tools.className = "pxd-read__ann";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Annotate");
  const toolButton = (cls, tip, label, d) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = `${cls} pxd-chrome`;
    button.setAttribute("data-tip", tip);
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", "false");
    button.append(iconSvg(doc, d));
    tools.append(button);
    return button;
  };
  const penBtn = toolButton("pxd-read__annpen", "read.ann.pen", "Pen", PEN_D);
  const noteBtn = toolButton("pxd-read__annnote", "read.ann.note", "Note", NOTE_D);
  const swatches = doc.createElement("div");
  swatches.className = "pxd-read__annswatches";
  swatches.setAttribute("role", "group");
  swatches.setAttribute("aria-label", "Ink colour");
  swatches.hidden = true;
  swatches.setAttribute("hidden", "");
  tools.append(swatches);
  const swatchBtns = new Map();
  for (const name of ANNOT_COLORS) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "pxd-read__annswatch pxd-chrome";
    button.setAttribute("data-color", name);
    button.setAttribute("data-tip", "read.ann.color");
    button.setAttribute("aria-label", `${cap(name)} ink`);
    button.setAttribute("aria-pressed", name === color ? "true" : "false");
    swatches.append(button);
    swatchBtns.set(name, button);
  }
  if (toolsParent) {
    if (toolsBefore && toolsBefore.parentElement === toolsParent) toolsParent.insertBefore(tools, toolsBefore);
    else toolsParent.append(tools);
  }

  const paintTools = () => {
    penBtn.setAttribute("aria-pressed", mode === "pen" ? "true" : "false");
    noteBtn.setAttribute("aria-pressed", mode === "note" ? "true" : "false");
    const off = mode === "off";
    swatches.hidden = off;
    if (off) swatches.setAttribute("hidden", "");
    else swatches.removeAttribute("hidden");
    for (const [name, button] of swatchBtns) button.setAttribute("aria-pressed", name === color ? "true" : "false");
    readerEl?.classList?.toggle?.("pxd-read__live--pen", mode === "pen");
    readerEl?.classList?.toggle?.("pxd-read__live--note", mode === "note");
  };

  // What a save needs, read when it runs: the PDF's Roam page, its highlight tree, the author and today's title.
  const context = (pageUid) => {
    if (!pageUid) return { ok: false, reason: "no-pdf-page" };
    let tree = [];
    try { tree = host?.pdfHighlightTree?.(pageUid) || []; } catch { tree = []; }
    let author = "";
    try {
      if (typeof authorTitle === "function") author = String(authorTitle() || "");
      else {
        const userUid = String(win().roamAlphaAPI?.user?.uid?.() || "");
        const rows = userUid && typeof host?.q === "function" ? host.q(AUTHOR_QUERY, userUid) : null;
        author = rows?.[0]?.[0] ? String(rows[0][0]) : "";
      }
    } catch { author = ""; }
    let contentHash = "";
    try {
      const rows = typeof host?.q === "function" ? host.q(HASH_QUERY, pageUid) : null;
      contentHash = typeof rows?.[0]?.[0] === "string" ? rows[0][0] : "";
    } catch { contentHash = ""; }
    let generateUid = null;
    if (typeof host?.generateUid === "function") generateUid = () => host.generateUid();
    else if (typeof win().roamAlphaAPI?.util?.generateUID === "function") generateUid = () => win().roamAlphaAPI.util.generateUID();
    if (!generateUid) return { ok: false, reason: "failed" };
    return {
      ok: true,
      pageUid,
      tree: Array.isArray(tree) ? tree : [],
      authorTitle: author,
      dateTitle: dailyTitle(now()),
      pageAttrs: { contentHash },
      generateUid,
    };
  };

  // One undo step: every create of one note inside one host group.
  const runPlan = async (plan) => {
    const writeAll = async () => {
      for (const op of plan.ops) {
        await host.createBlock({
          parentUid: op.parentUid,
          order: op.order,
          uid: op.uid,
          string: op.string,
          ...(op.props ? { props: op.props } : {}),
        });
      }
    };
    if (typeof host?.group === "function") await host.group(writeAll, "pdf-note");
    else await writeAll();
    stats.saves += 1;
  };

  // The PDF is taken now (a switch may follow at once); the tree and the rest when the write's turn comes, so a
  // second note sees the "Notes by" and date blocks the first one made. A save queued by flush() right before
  // dispose() still finishes its write, then skips DOM refresh/onSaved once dead.
  const save = (build) => {
    if (dead) return chain;
    const pageUid = String(pdf?.()?.pageUid || "");
    chain = chain.then(async () => {
      const ctx = pageUid ? context(pageUid) : { ok: false, reason: "no-pdf-page" };
      if (!ctx.ok) { if (!dead) say(MESSAGES[ctx.reason] || MESSAGES.failed); return; }
      const plan = build(ctx);
      if (!plan?.ok) {
        if (!dead && plan?.reason && plan.reason !== "no-ink" && plan.reason !== "no-text") say(MESSAGES[plan.reason] || MESSAGES.failed);
        return;
      }
      try {
        await runPlan(plan);
      } catch {
        if (!dead) say(MESSAGES.failed);
        return;
      }
      if (dead) return;
      if (String(pdf?.()?.pageUid || "") === pageUid) refresh();
      try { onSaved?.(plan.highlightUid, plan); } catch { /* host */ }
    }).catch(() => {});
    return chain;
  };

  // Overlays ----------------------------------------------------------------------------------------------------
  const inkLayer = (ov) => {
    for (const child of ov.children || []) if (child?.classList?.contains?.("pxd-pdfann__ink")) return child;
    return null;
  };
  const groupIn = (svg, cls) => {
    for (const child of svg.children || []) if (child?.classList?.contains?.(cls)) return child;
    const g = svgEl(doc, "g");
    g.setAttribute("class", cls);
    if (!g.classList?.contains?.(cls)) g.classList?.add?.(cls);
    svg.append(g);
    return g;
  };
  const pathNode = (d, name, cls) => {
    const path = svgEl(doc, "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke", ANNOT_HEX[annotColor(name)]);
    if (cls) {
      path.setAttribute("class", cls);
      if (!path.classList?.contains?.(cls)) path.classList?.add?.(cls);
    }
    return path;
  };

  const pinOf = (event) => event.target?.closest?.(".pxd-pdfann__pin") || null;
  // Listeners on an overlay or the note box, taken off when that node goes (the reader's DOM keeps no handler of ours).
  const bound = new Map();
  const bind = (node, type, fn) => {
    if (!node?.addEventListener) return;
    node.addEventListener(type, fn);
    if (!bound.has(node)) bound.set(node, []);
    bound.get(node).push([type, fn]);
  };
  const unbind = (node) => {
    for (const [type, fn] of bound.get(node) || []) node.removeEventListener?.(type, fn);
    bound.delete(node);
  };
  const dropOverlay = (ov) => {
    unbind(ov);
    ov.remove?.();
    overlays.delete(ov);
  };

  const paintItems = (ov, items) => {
    const key = items.map((it) => `${it.kind}:${it.uid}:${it.childUid}:${it.color}:${it.kind === "note" ? it.text : it.paths.length}`).join("|");
    if (ov.getAttribute(`${ANN_ATTR}-key`) === key) return;
    ov.setAttribute(`${ANN_ATTR}-key`, key);
    for (const child of [...(ov.children || [])]) if (child?.classList?.contains?.("pxd-pdfann__pin")) child.remove();
    const svg = inkLayer(ov);
    const saved = groupIn(svg, "pxd-pdfann__saved");
    saved.replaceChildren?.();
    for (const item of items) {
      if (item.kind === "ink") {
        for (const d of item.paths) {
          const safe = safeInkPath(d);
          if (safe) saved.append(pathNode(safe, item.color));
        }
      } else {
        const pin = doc.createElement("button");
        pin.type = "button";
        pin.className = "pxd-pdfann__pin";
        pin.setAttribute("data-uid", item.uid);
        pin.setAttribute("data-color", item.color);
        pin.setAttribute("data-tip", "read.ann.pin");
        const text = String(item.text || "").replace(/\s+/g, " ").trim();
        pin.setAttribute("data-note", text.length > 140 ? `${text.slice(0, 139)}…` : text);
        pin.setAttribute("aria-label", `Note: ${text.slice(0, 80)}`);
        pin.style.left = `${(item.x * 100).toFixed(3)}%`;
        pin.style.top = `${(item.y * 100).toFixed(3)}%`;
        ov.append(pin);
      }
    }
  };

  const makeOverlay = (pageEl) => {
    const ov = doc.createElement("div");
    ov.className = "pxd-pdfann";
    ov.setAttribute(ANN_ATTR, "");
    const svg = svgEl(doc, "svg");
    svg.setAttribute("class", "pxd-pdfann__ink");
    if (!svg.classList?.contains?.("pxd-pdfann__ink")) svg.classList?.add?.("pxd-pdfann__ink");
    svg.setAttribute("viewBox", `0 0 ${INK_SPACE} ${INK_SPACE}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    ov.append(svg);
    bind(ov, "pointerdown", onDown);
    bind(ov, "pointermove", onMove);
    bind(ov, "pointerup", onUp);
    bind(ov, "pointercancel", onUp);
    bind(ov, "pointerleave", onUp);
    bind(ov, "mousedown", onMouseDown);
    bind(ov, "click", onOverlayClick);
    pageEl.append(ov);
    overlays.add(ov);
    return ov;
  };

  function paint() {
    if (dead || !readerEl) return;
    stats.paints += 1;
    const pages = readerEl.querySelectorAll?.(".page") || [];
    for (const pageEl of pages) {
      const n = pageNumberOf(pageEl);
      if (!n) continue;
      const items = byPage.get(n) || [];
      const busy = pending?.page === n || drawing?.page === n || pop?.page === n;
      let ov = overlayOf(pageEl);
      if (mode === "off" && !items.length && !busy) {
        if (ov) dropOverlay(ov);
        continue;
      }
      if (!ov) ov = makeOverlay(pageEl);
      ov.classList.toggle("pxd-pdfann--draw", mode === "pen");
      ov.classList.toggle("pxd-pdfann--note", mode === "note");
      paintItems(ov, items);
    }
    for (const ov of [...overlays]) if (!ov.isConnected) dropOverlay(ov);
    try { observer?.takeRecords?.(); } catch { /* stub */ }
  }

  const ours = (node) => Boolean(node?.nodeType === 1 && (node.hasAttribute?.(ANN_ATTR) || node.closest?.(`[${ANN_ATTR}]`)));
  // Changes inside our overlays are ours. Anything else, including pdf.js dropping an overlay with a page's
  // contents on a zoom, needs a pass. paint() takes the records its own writes made.
  const onlyOurs = (records) => {
    for (const rec of records || []) {
      if (ours(rec.target)) continue;
      if (rec.removedNodes?.length) return false;
      for (const node of rec.addedNodes || []) if (!ours(node)) return false;
    }
    return true;
  };
  const schedule = () => {
    if (dead || frame) return;
    const raf = win().requestAnimationFrame;
    if (typeof raf !== "function") { paint(); return; }
    frame = raf(() => { frame = 0; paint(); });
  };
  const wantObserver = () => mode !== "off" || byPage.size > 0 || Boolean(pending);
  const syncObserver = () => {
    if (dead || !readerEl) return;
    if (wantObserver()) {
      if (observer) return;
      const MO = win().MutationObserver;
      if (typeof MO !== "function") return;
      observer = new MO((records) => { if (!onlyOurs(records)) schedule(); });
      try { observer.observe(readerEl, { childList: true, subtree: true }); } catch { observer = null; }
    } else if (observer) {
      try { observer.disconnect(); } catch { /* stub */ }
      observer = null;
    }
  };

  // Pen ----------------------------------------------------------------------------------------------------------
  const pageElOf = (ov) => ov?.parentElement || null;
  const fracAt = (ov, event, clamp) => {
    let rect = null;
    try { rect = ov.getBoundingClientRect(); } catch { rect = null; }
    const f = pageFraction(event.clientX, event.clientY, rect, { clamp });
    return f ? { f, rect } : null;
  };
  const clearPending = () => {
    if (pending?.timer != null) cancelLater(pending.timer);
    for (const node of pending?.nodes || []) node.remove?.();
    pending = null;
  };
  function flush() {
    const group = pending;
    if (!group || !group.strokes.length) { clearPending(); return chain; }
    if (group.timer != null) cancelLater(group.timer);
    pending = null;
    const nodes = group.nodes;
    const done = save((ctx) => planPdfPenNote({
      ...ctx,
      strokes: group.strokes,
      page: { pageNumber: group.page, width: group.width, height: group.height },
      color: group.color,
      excalidraw: Boolean(win().RoamPlexus),
    }));
    done.then(() => { for (const node of nodes) node.remove?.(); });
    return done;
  }
  const armIdle = () => {
    if (!pending) return;
    if (pending.timer != null) cancelLater(pending.timer);
    pending.timer = later(() => { if (pending) { pending.timer = null; flush(); } }, GROUP_IDLE_MS);
  };

  function onDown(event) {
    if (pinOf(event)) { event.stopPropagation?.(); return; }
    const ov = event.currentTarget || event.target?.closest?.(`[${ANN_ATTR}]`);
    if (!ov || mode === "off") return;
    if (event.button != null && event.button !== 0) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    const pageEl = pageElOf(ov);
    const n = pageNumberOf(pageEl);
    const at = fracAt(ov, event, false);
    if (!n || !at) return;
    if (mode === "note") { openPopover({ ov, page: n, f: at.f, rect: at.rect, clientX: event.clientX, clientY: event.clientY }); return; }
    if (pending && pending.page !== n) flush();
    if (pending?.timer != null) { cancelLater(pending.timer); pending.timer = null; }
    const svg = inkLayer(ov);
    const live = pathNode(strokeD([[at.f.fx, at.f.fy]]), color, "pxd-pdfann__live");
    groupIn(svg, "pxd-pdfann__pending").append(live);
    drawing = { pointerId: event.pointerId, ov, page: n, rect: at.rect, points: [[at.f.fx, at.f.fy]], path: live };
  }
  function onMove(event) {
    if (!drawing || event.currentTarget && event.currentTarget !== drawing.ov) return;
    if (event.pointerId != null && drawing.pointerId != null && event.pointerId !== drawing.pointerId) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    const at = fracAt(drawing.ov, event, true);
    if (!at) return;
    const last = drawing.points[drawing.points.length - 1];
    if (Math.abs(at.f.fx - last[0]) < MIN_STEP && Math.abs(at.f.fy - last[1]) < MIN_STEP) return;
    drawing.points.push([at.f.fx, at.f.fy]);
    drawing.rect = at.rect;
    drawing.path.setAttribute("d", strokeD(drawing.points));
  }
  function onUp(event) {
    if (!drawing) return;
    if (event.pointerId != null && drawing.pointerId != null && event.pointerId !== drawing.pointerId) return;
    event.stopPropagation?.();
    const done = drawing;
    drawing = null;
    if (!pending) {
      pending = { page: done.page, strokes: [], nodes: [], color, width: done.rect.width, height: done.rect.height, timer: null };
    }
    pending.strokes.push(done.points);
    pending.nodes.push(done.path);
    armIdle();
    syncObserver();
  }
  function onMouseDown(event) {
    if (pinOf(event)) { event.stopPropagation?.(); return; }
    if (mode === "off") return;
    event.preventDefault?.();
    event.stopPropagation?.();
  }
  function onOverlayClick(event) {
    const pin = pinOf(event);
    if (pin) {
      event.preventDefault?.();
      event.stopPropagation?.();
      const uid = pin.getAttribute?.("data-uid") || "";
      if (uid) { try { onPinClick?.(uid); } catch { /* host */ } }
      return;
    }
    if (mode === "off") return;
    event.stopPropagation?.();
  }

  // Note popover -------------------------------------------------------------------------------------------------
  function closePopover() {
    if (!pop) return;
    const was = pop;
    pop = null;
    for (const node of was.nodes) unbind(node);
    was.marker?.remove?.();
    was.el.remove?.();
    paint();
  }
  function submitPopover() {
    if (!pop) return;
    const { page, f, rect } = pop;
    const text = String(pop.input.value || "").trim();
    const name = color;
    closePopover();
    if (!text) return;
    save((ctx) => planPdfTextNote({
      ...ctx,
      point: f,
      text,
      color: name,
      page: { pageNumber: page, width: rect.width, height: rect.height },
    }));
  }
  function openPopover({ ov, page, f, rect, clientX, clientY }) {
    closePopover();
    const box = doc.createElement("div");
    box.className = "pxd-pdfann-pop";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", `Note on page ${page}`);
    markFloat(box, { modal: true });
    const input = doc.createElement("textarea");
    input.className = "pxd-pdfann-pop__text";
    input.setAttribute("aria-label", "Note text");
    input.setAttribute("placeholder", "Type a note");
    input.rows = 3;
    box.append(input);
    const row = doc.createElement("div");
    row.className = "pxd-pdfann-pop__row";
    box.append(row);
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "pxd-pdfann-pop__cancel pxd-chrome";
    cancel.textContent = "Cancel";
    cancel.setAttribute("data-tip", "read.ann.cancel");
    const ok = doc.createElement("button");
    ok.type = "button";
    ok.className = "pxd-pdfann-pop__save pxd-chrome";
    ok.textContent = "Save";
    ok.setAttribute("data-tip", "read.ann.save");
    row.append(cancel, ok);
    const marker = doc.createElement("span");
    marker.className = "pxd-pdfann__draft";
    marker.setAttribute("data-color", color);
    marker.style.left = `${(f.fx * 100).toFixed(3)}%`;
    marker.style.top = `${(f.fy * 100).toFixed(3)}%`;
    ov.append(marker);
    const stop = (event) => { event.stopPropagation?.(); };
    bind(box, "pointerdown", stop);
    bind(box, "mousedown", stop);
    bind(box, "wheel", stop);
    bind(input, "keydown", (event) => {
      event.stopPropagation?.();
      if (event.isComposing) return;
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault?.(); submitPopover(); }
      else if (event.key === "Escape") { event.preventDefault?.(); closePopover(); }
    });
    bind(box, "keydown", (event) => {
      event.stopPropagation?.();
      if (event.key === "Escape") { event.preventDefault?.(); closePopover(); }
    });
    bind(ok, "click", (event) => { event.stopPropagation?.(); submitPopover(); });
    bind(cancel, "click", (event) => { event.stopPropagation?.(); closePopover(); });
    const holder = floatHost || readerEl;
    let hostRect = null;
    try { hostRect = holder?.getBoundingClientRect?.() || null; } catch { hostRect = null; }
    const hw = Number(hostRect?.width) || 0;
    const hh = Number(hostRect?.height) || 0;
    let left = Number(clientX) - (Number(hostRect?.left) || 0) + 8;
    let top = Number(clientY) - (Number(hostRect?.top) || 0) + 8;
    if (hw > 0) left = Math.max(4, Math.min(left, hw - POP_W - 4));
    if (hh > 0 && top + POP_H > hh - 4) top = Math.max(4, top - POP_H - 16);
    box.style.left = `${Math.round(Number.isFinite(left) ? left : 8)}px`;
    box.style.top = `${Math.round(Number.isFinite(top) ? top : 8)}px`;
    holder?.append?.(box);
    pop = { el: box, input, marker, page, f, rect, nodes: [box, input, ok, cancel] };
    try { input.focus?.({ preventScroll: true }); } catch { /* stub */ }
  }

  // Public -------------------------------------------------------------------------------------------------------
  function setMode(next) {
    const want = next === "pen" || next === "note" ? next : "off";
    if (want === mode) return mode;
    if (mode === "pen") { drawing?.path?.remove?.(); drawing = null; flush(); }
    if (mode === "note") closePopover();
    mode = want;
    paintTools();
    paint();
    syncObserver();
    try { onModeChange?.(mode); } catch { /* host */ }
    return mode;
  }
  function setColor(name) {
    if (!ANNOT_COLORS.includes(name)) return color;
    color = name;
    paintTools();
    if (pop?.marker) pop.marker.setAttribute("data-color", color);
    return color;
  }
  function setTree(tree) {
    if (dead) return;
    byPage = pdfAnnotationsByPage(Array.isArray(tree) ? tree : []);
    syncObserver();
    paint();
  }
  function refresh() {
    const pageUid = String(pdf?.()?.pageUid || "");
    let tree = [];
    if (pageUid) { try { tree = host?.pdfHighlightTree?.(pageUid) || []; } catch { tree = []; } }
    setTree(tree);
  }
  // Escape: close the note box, else drop the strokes not saved yet, else put the tool down. False when idle.
  function escape() {
    if (pop) { closePopover(); return true; }
    if (drawing || pending) {
      drawing?.path?.remove?.();
      drawing = null;
      clearPending();
      paint();
      return true;
    }
    if (mode !== "off") { setMode("off"); return true; }
    return false;
  }
  // PDF switch or pane close: strokes already drawn are saved; the open note box and the overlays go.
  function reset() {
    drawing?.path?.remove?.();
    drawing = null;
    flush();
    closePopover();
    mode = "off";
    paintTools();
    byPage = new Map();
    for (const ov of [...overlays]) dropOverlay(ov);
    overlays.clear();
    if (frame) { try { win().cancelAnimationFrame?.(frame); } catch { /* stub */ } frame = 0; }
    syncObserver();
  }

  listen(penBtn, "click", (event) => { event.stopPropagation?.(); setMode(mode === "pen" ? "off" : "pen"); });
  listen(noteBtn, "click", (event) => { event.stopPropagation?.(); setMode(mode === "note" ? "off" : "note"); });
  listen(swatches, "click", (event) => {
    event.stopPropagation?.();
    const name = event.target?.closest?.(".pxd-read__annswatch")?.getAttribute?.("data-color");
    if (name) setColor(name);
  });

  return {
    element: () => tools,
    setMode,
    mode: () => mode,
    setColor,
    color: () => color,
    setTree,
    refresh,
    paint,
    flush,
    escape,
    reset,
    owns(target) {
      if (!target || typeof target.closest !== "function") return false;
      return Boolean(target.closest(`[${ANN_ATTR}]`) || (pop && pop.el.contains?.(target)));
    },
    popoverOpen: () => Boolean(pop),
    pendingStrokes: () => (pending ? pending.strokes.length : 0),
    items: (n) => byPage.get(Number(n)) || [],
    stats: () => ({ ...stats, overlays: overlays.size, observing: Boolean(observer) }),
    idle: () => chain,
    dispose() {
      if (dead) return;
      reset();
      dead = true;
      if (observer) { try { observer.disconnect(); } catch { /* stub */ } observer = null; }
      while (offs.length) { try { offs.pop()(); } catch { /* stub */ } }
      tools.remove?.();
    },
  };
}
