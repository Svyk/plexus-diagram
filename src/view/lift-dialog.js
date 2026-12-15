// Poster P4: lift a photo of a printed sheet back onto the board or the PDF. The dialog and the run that feeds it,
// in the lift piece. Nothing is written until Apply, and Apply is one undo step (session.writeLift).
//
// The run: decode the photo, liftPhoto() with the sheet sizes of this board's (or PDF's) own records, the sheet looked
// up by the code the core read; the original drawn the way Print drew it, cached per (record, w, h), one at a time
// with a stale request skipped. Strength, toggles, a picked sheet or moved corners re-run it; typed note text is kept
// per mark id across re-runs.

import { liftPhoto } from "../model/lift/index.js";
import { boardOriginalSvg, pdfOriginalSvg, recordView, sheetsOnBoard } from "../model/print-sheet.js";
import { sheetContent } from "./print-dialog.js";
import { faceBox } from "../model/export.js";
import { clippingOfString } from "../model/clipping.js";
import { INK_STRING } from "../model/ink.js";
import { dailyTitle } from "../model/journal.js";
import {
  FOREIGN_TEXT, INK_LAYER, NOTE_LAYER, NO_SHEETS_TEXT, RAW_LAYER, GUESS_NOTE, cleanFingerprints, noteString, couldNotLineUp, knownSheetIds, lookupSheet,
  liftInkItem, marksOf, noteCropBox, overlayShapes, pdfWriteOps, pickOptions, planBoardLift, planCounts, planPdfLift,
  mergeBands, separateOptionsFor, shouldWarnLineUp, sheetLabel, sheetSizes, standingFingerprints, textInRects,
} from "../model/lift-apply.js";
import { liftedHighlightRows } from "../model/hl-rules.js";
import { cropPhoto, decodePhoto, isLiftError, liftError, rasterSvg, SHEET_NOT_DRAWN } from "../host/lift-photo.js";
import { markFloat } from "./float-surface.js";

const NOTE_TEXT_MAX = 2000;
// One millimetre in PDF points.
const MM_PT = 72 / 25.4;
const STALE = "stale";
const STOP = "stop";
const SVG_NS = "http://www.w3.org/2000/svg";
const BUSY_TEXT = "Reading the photo…";
export const SUSPECT_TEXT = "The photo did not line up with the sheet. Check the result before you apply it.";
export const TOO_MUCH_INK_TEXT = "This photo has too much ink or texture to lift. Take a photo of the printed sheet on a plain surface.";
export const NO_SIZE_TEXT = "No printed sheet on this board to lift against. Print the board first.";
// The handles go on the paper's corners (pageCorners, what opts.corners means); a core without them, or a photo
// lifted without marks, gives its page corners as corners.
export const paperCornersOf = (res) =>
  (res?.pageCorners || []).length === 4 ? res.pageCorners : !res?.marked && (res?.corners || []).length === 4 ? res.corners : null;
const CORNER_TEXT = "Drag the four handles onto the paper corners, then Retry";
const NOTHING_WRITTEN = "Nothing was written.";

// Why the PDF part of a lift cannot be written, for the dialog. count: the highlights of a board sheet that go on
// that PDF (0 on a PDF sheet).
export function pdfPartText(fail, count = 0) {
  const lead = count ? `${count} ${count === 1 ? "highlight goes" : "highlights go"} on a PDF that` : "This PDF";
  if (fail?.reason === "no-page") return `${lead} has no Roam page yet. Open it once in Roam's PDF reader, then Apply again. ${NOTHING_WRITTEN}`;
  if (fail?.reason === "page") return `Couldn't read page ${fail.page} of the PDF. Apply again in a moment. ${NOTHING_WRITTEN}`;
  return `Couldn't place the marks on the PDF's page. ${NOTHING_WRITTEN}`;
}

// ---- one render at a time ----------------------------------------------------

// run(fn, isStale): fn runs after every earlier one settles; one whose request went stale while queued is skipped
// (rejects with "stale") without drawing.
export function serialRenders() {
  let chain = Promise.resolve();
  return (fn, isStale = () => false) => {
    const next = chain.then(() => {
      if (isStale()) throw new Error(STALE);
      return fn();
    });
    chain = next.catch(() => {});
    return next;
  };
}

// The cache of originals: one promise per (record uid, w, h). A failed render is forgotten so a retry draws again.
export function originalCache(draw) {
  const map = new Map();
  return {
    get(record, w, h, isStale) {
      const key = `${record.uid}:${w}:${h}`;
      if (!map.has(key)) {
        const p = draw(record, w, h, isStale);
        map.set(key, p);
        p.catch(() => { if (map.get(key) === p) map.delete(key); });
      }
      return map.get(key);
    },
    get size() { return map.size; },
  };
}

// The typed texts of the notes, kept by mark id: a re-run with new strength or toggles keeps them; a note that is no
// longer found keeps its text in case it comes back.
export function keepNoteTexts(texts, marks) {
  const out = new Map(texts);
  for (const m of marks || []) if (m.kind === "note" && !out.has(m.id)) out.set(m.id, "");
  return out;
}

// ---- the dialog --------------------------------------------------------------

// ctx: { doc, win, photoUrl, photoSize: { w, h }, onChange({ reason, ... }), onApply(), onRetry(corners),
// onCorners(corners) (a handle was dragged), onCancel(), onRead(markId) -> Promise<string|null> }. Returns { el,
// render(view), close(), focus() }. view: { busy, status, error, sheet, options, picked, toggles, strength, marks,
// already, counts, overlay, corners, texts, canApply }.
export function openLiftDialog(ctx) {
  const { doc } = ctx;
  const win = ctx.win || doc.defaultView || globalThis;
  let closed = false;
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const svgEl = (tag, parent) => {
    const node = doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    parent?.append(node);
    return node;
  };
  const root = el("div", "pxd-view-dialog pxd-lift-dialog");
  markFloat(root, { modal: true });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Lift a photo");
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "wheel", "keyup", "keypress", "paste", "copy", "cut"]) root.addEventListener(type, (event) => event.stopPropagation());
  const card = el("form", "pxd-view-dialog__card pxd-lift-dialog__card", root);
  card.addEventListener("submit", (event) => event.preventDefault());
  el("p", "pxd-lift-dialog__head", card).textContent = "Lift a photo";
  const sheetLine = el("p", "pxd-lift-dialog__sheet", card);
  const pickWrap = el("label", "pxd-lift-dialog__pick", card);
  el("span", "", pickWrap).textContent = "Sheet";
  const pick = el("select", "pxd-input", pickWrap);
  pick.setAttribute("aria-label", "Sheet");
  pick.addEventListener("change", () => ctx.onChange?.({ reason: "sheet", picked: pick.value }));
  pickWrap.hidden = true;

  const stage = el("div", "pxd-lift-dialog__stage", card);
  const img = el("img", "pxd-lift-dialog__photo", stage);
  img.setAttribute("alt", "");
  if (ctx.photoUrl) img.setAttribute("src", ctx.photoUrl);
  const overlay = svgEl("svg", stage);
  overlay.setAttribute("class", "pxd-lift-dialog__overlay");
  let pw = Math.max(1, ctx.photoSize?.w || 1);
  let ph = Math.max(1, ctx.photoSize?.h || 1);
  overlay.setAttribute("viewBox", `0 0 ${pw} ${ph}`);
  overlay.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const marksLayer = svgEl("g", overlay);
  const cornerLayer = svgEl("g", overlay);

  const controls = el("div", "pxd-lift-dialog__controls", card);
  const toggles = {};
  for (const [key, label] of [["pen", "Pen"], ["highlighter", "Highlighter"], ["other", "Other"]]) {
    const wrap = el("label", "pxd-lift-dialog__toggle", controls);
    const box = el("input", "", wrap);
    box.type = "checkbox";
    box.checked = key !== "other";
    box.setAttribute("data-toggle", key);
    el("span", "", wrap).textContent = label;
    box.addEventListener("change", () => ctx.onChange?.({ reason: "toggles", toggles: { ...readToggles(), [key]: box.checked } }));
    toggles[key] = box;
  }
  const readToggles = () => Object.fromEntries(Object.entries(toggles).map(([k, b]) => [k, b.checked !== false]));
  const strengthWrap = el("label", "pxd-lift-dialog__strength", controls);
  el("span", "", strengthWrap).textContent = "Strength";
  const strength = el("input", "", strengthWrap);
  strength.type = "range";
  strength.min = "0";
  strength.max = "100";
  strength.value = "50";
  strength.setAttribute("aria-label", "Strength");
  strength.addEventListener("change", () => ctx.onChange?.({ reason: "strength", strength: Number(strength.value) }));

  const notes = el("div", "pxd-lift-dialog__notes", card);
  const counts = el("p", "pxd-lift-dialog__counts", card);
  const status = el("p", "pxd-lift-dialog__status", card);
  status.setAttribute("role", "status");
  const actions = el("div", "pxd-view-dialog__actions", card);
  const button = (cls, text, run) => {
    const node = el("button", `pxd-btn ${cls}`, actions);
    node.type = "button";
    node.textContent = text;
    node.addEventListener("click", (event) => { event.preventDefault(); if (!node.disabled) run(); });
    return node;
  };
  const retry = button("pxd-lift-dialog__retry", "Retry", () => ctx.onRetry?.(corners.map((p) => ({ ...p }))));
  const apply = button("pxd-lift-dialog__apply", "Apply", () => ctx.onApply?.());
  const cancel = button("pxd-lift-dialog__cancel", "Cancel", () => ctx.onCancel?.());
  retry.hidden = true;
  apply.disabled = true;

  // Keys: every key whose target is in the dialog is the dialog's (Roam's shortcuts never see it). Escape cancels.
  const onKey = (event) => {
    if (closed || !root.contains?.(event.target)) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      ctx.onCancel?.();
    }
  };
  win.addEventListener?.("keydown", onKey, true);
  root.addEventListener("keydown", (event) => event.stopPropagation());

  // Corner handles: dragged with window listeners (no pointer capture), in photo pixels.
  let corners = [];
  let drag = null;
  const toPhoto = (event) => {
    const box = overlay.getBoundingClientRect?.() || { left: 0, top: 0, width: pw, height: ph };
    const s = Math.min((box.width || pw) / pw, (box.height || ph) / ph) || 1;
    const ox = box.left + ((box.width || pw) - pw * s) / 2;
    const oy = box.top + ((box.height || ph) - ph * s) / 2;
    return { x: Math.min(pw, Math.max(0, (event.clientX - ox) / s)), y: Math.min(ph, Math.max(0, (event.clientY - oy) / s)) };
  };
  const onMove = (event) => {
    if (!drag) return;
    corners[drag.i] = toPhoto(event);
    drawCorners();
  };
  const onUp = () => {
    const was = drag;
    drag = null;
    win.removeEventListener?.("pointermove", onMove, true);
    win.removeEventListener?.("pointerup", onUp, true);
    if (was && !closed) ctx.onCorners?.(corners.map((p) => ({ ...p })));
  };
  const drawCorners = () => {
    cornerLayer.replaceChildren?.();
    if (!corners.length) return;
    const r = Math.max(pw, ph) / 80;
    const line = svgEl("polygon", cornerLayer);
    line.setAttribute("class", "pxd-lift-dialog__quad");
    line.setAttribute("points", corners.map((p) => `${p.x},${p.y}`).join(" "));
    corners.forEach((p, i) => {
      const dot = svgEl("circle", cornerLayer);
      dot.setAttribute("class", "pxd-lift-dialog__corner");
      dot.setAttribute("cx", String(p.x));
      dot.setAttribute("cy", String(p.y));
      dot.setAttribute("r", String(r));
      dot.setAttribute("data-corner", String(i));
      dot.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        drag = { i };
        win.addEventListener?.("pointermove", onMove, true);
        win.addEventListener?.("pointerup", onUp, true);
      });
    });
  };

  const fields = new Map();
  let lastNotes = "";
  const drawNotes = (view) => {
    const list = (view.marks || []).filter((m) => m.kind === "note");
    const sig = list.map((m) => m.id).join(",");
    if (sig !== lastNotes) {
      lastNotes = sig;
      notes.replaceChildren?.();
      fields.clear();
      for (const m of list) {
        const row = el("div", "pxd-lift-dialog__note", notes);
        el("span", "pxd-lift-dialog__note-name", row).textContent = `Note ${m.id}`;
        const input = el("input", "pxd-input", row);
        input.type = "text";
        input.setAttribute("data-note", m.id);
        input.setAttribute("aria-label", `Text of note ${m.id}`);
        input.setAttribute("placeholder", "Type what the note says");
        input.addEventListener("input", () => ctx.onChange?.({ reason: "text", id: m.id, text: input.value }));
        input.addEventListener("change", () => ctx.onChange?.({ reason: "text", id: m.id, text: input.value, done: true }));
        const read = el("button", "pxd-btn pxd-lift-dialog__read", row);
        read.type = "button";
        read.textContent = "Read handwriting";
        read.addEventListener("click", async (event) => {
          event.preventDefault();
          read.disabled = true;
          try {
            const text = await ctx.onRead?.(m.id);
            if (!closed && typeof text === "string" && text.trim()) {
              input.value = text.trim().slice(0, NOTE_TEXT_MAX);
              ctx.onChange?.({ reason: "text", id: m.id, text: input.value, done: true });
            }
          } finally { read.disabled = false; }
        });
        fields.set(m.id, input);
      }
    }
    for (const [id, input] of fields) {
      const text = view.texts?.get?.(id) ?? "";
      if (input.value !== text && doc.activeElement !== input) input.value = text;
    }
  };

  const drawMarks = (view) => {
    marksLayer.replaceChildren?.();
    for (const band of view.overlay?.bands || []) {
      const node = svgEl("polygon", marksLayer);
      node.setAttribute("class", `pxd-lift-dialog__band${band.done ? " pxd-lift-dialog__done" : ""}`);
      node.setAttribute("points", band.points.map((p) => `${p[0]},${p[1]}`).join(" "));
      node.setAttribute("fill", band.color);
    }
    for (const stroke of view.overlay?.strokes || []) {
      const node = svgEl("polyline", marksLayer);
      node.setAttribute("class", `pxd-lift-dialog__stroke${stroke.done ? " pxd-lift-dialog__done" : ""}`);
      node.setAttribute("points", stroke.points.map((p) => `${p[0]},${p[1]}`).join(" "));
      node.setAttribute("stroke", stroke.color);
      node.setAttribute("stroke-width", String(stroke.width));
    }
  };

  const render = (view = {}) => {
    if (closed) return;
    root.classList.toggle("pxd-lift-dialog--busy", Boolean(view.busy));
    sheetLine.textContent = view.sheet || "";
    const options = view.options || [];
    pickWrap.hidden = !options.length;
    if (options.length) {
      const sig = options.map((o) => o.value).join(",");
      if (pick.getAttribute("data-sig") !== sig) {
        pick.setAttribute("data-sig", sig);
        pick.replaceChildren?.();
        const blank = el("option", "", pick);
        blank.value = "";
        blank.textContent = "Choose…";
        for (const o of options) {
          const item = el("option", "", pick);
          item.value = o.value;
          item.textContent = o.label;
        }
      }
      pick.value = view.picked || "";
    }
    for (const [k, box] of Object.entries(toggles)) box.checked = k === "other" ? view.toggles?.[k] === true : view.toggles?.[k] !== false;
    if (view.strength !== undefined) strength.value = String(view.strength);
    drawMarks(view);
    drawNotes(view);
    if (view.corners) {
      if (!drag) corners = view.corners.map((p) => ({ x: p.x, y: p.y }));
    } else corners = [];
    drawCorners();
    retry.hidden = !view.corners;
    const c = view.counts;
    counts.textContent = c ? countsText(c, (view.already || []).length) : "";
    status.textContent = view.error || view.status || (view.busy ? BUSY_TEXT : "");
    status.classList.toggle("pxd-lift-dialog__status--error", Boolean(view.error));
    apply.disabled = Boolean(view.busy) || !view.canApply;
  };

  const close = () => {
    if (closed) return;
    closed = true;
    onUp();
    win.removeEventListener?.("keydown", onKey, true);
    root.remove?.();
  };
  return { el: root, render, close, get closed() { return closed; }, focus() { try { cancel.focus(); } catch { /* stub */ } }, setCorners(list) { corners = list.map((p) => ({ ...p })); drawCorners(); },
    setPhotoSize(w, h) { pw = Math.max(1, w); ph = Math.max(1, h); overlay.setAttribute("viewBox", `0 0 ${pw} ${ph}`); } };
}

export function countsText(c, already = 0) {
  const parts = [];
  const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : "");
  for (const p of [n(c.pen, "pen mark", "pen marks"), n(c.highlights, "highlight", "highlights"), n(c.notes, "note", "notes"), n(c.arrows, "arrow", "arrows"), n(c.other, "other mark", "other marks")]) if (p) parts.push(p);
  const head = parts.length ? `Apply adds ${parts.join(", ")}` : "Nothing new to add";
  return already ? `${head}. Already lifted: ${already}` : head;
}

// F2-4: what names a lifted photo on its print record: the SHA-256 of its bytes and, for a picture already in the
// graph, its URL. Either one seen again means the same photo.
const SEEN_TEXT = "This photo was lifted onto this sheet before";
async function photoKeysOf(ctx, win) {
  const keys = [];
  try {
    const subtle = win?.crypto?.subtle || globalThis.crypto?.subtle;
    if (subtle && typeof ctx.photo?.arrayBuffer === "function") {
      const hash = new Uint8Array(await subtle.digest("SHA-256", await ctx.photo.arrayBuffer()));
      keys.push("sha256:" + Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join(""));
    }
  } catch { /* no hash: the URL, then fingerprints */ }
  if (typeof ctx.photoUrl === "string" && ctx.photoUrl) keys.push("url:" + ctx.photoUrl);
  return keys;
}

// ---- the run -------------------------------------------------------------------

// ctx: { doc, win, host, kind: "board" | "pdf", targetUid, photo (Blob), photoUrl (a picture already in the graph,
// kept instead of uploading again), session (liftedOnBoard, writeLift), board(), rects(), blockText(uid),
// renderImage(spec, opts), imageHrefs(uids), createdAt(uids) -> Map uid -> :create/time, pageText(pdfUid, pageNumber), pdfPageUid(pdfUid), authorTitle(),
// contentHash(pageUid), refreshClips(pdfUid), readHandwriting(blob) -> Promise<string|null>, keepPhotos, toast,
// onClose, onLifted(rows) (Poster P7: the highlights that landed, liftedHighlightRows), now, lift (liftPhoto, for
// tests), decode (decodePhoto), raster (rasterSvg) }.
// Returns { el, close(), done (a promise settled when the run ends), state }.
export function openLift(ctx) {
  const { doc, host } = ctx;
  const win = ctx.win || doc.defaultView || globalThis;
  const lift = ctx.lift || liftPhoto;
  const decode = ctx.decode || decodePhoto;
  const raster = ctx.raster || rasterSvg;
  const toast = ctx.toast || (() => {});
  const now = () => (typeof ctx.now === "function" ? ctx.now() : Date.now());
  const state = {
    picked: "", corners: null, strength: 50, toggles: { pen: true, highlighter: true, other: false }, texts: new Map(),
    result: null, record: null, plan: null, error: "", status: "", options: [], busy: true, seq: 0, applying: false,
    faces: new Map(), guess: false, userCorners: null, photoKeys: [],
  };
  let closed = false;
  let settle = null;
  const done = new Promise((resolve) => { settle = resolve; });
  let photoUrl = "";
  try { photoUrl = ctx.photo && win.URL?.createObjectURL ? win.URL.createObjectURL(ctx.photo) : ctx.photoUrl || ""; } catch { photoUrl = ""; }
  let photo = null;
  let records = [];
  let ui = null;

  const finish = (outcome) => {
    if (closed) return;
    closed = true;
    state.seq += 1;
    ui?.close();
    if (photoUrl && ctx.photo) try { win.URL.revokeObjectURL(photoUrl); } catch { /* gone */ }
    try { ctx.onClose?.(outcome); } catch { /* host */ }
    settle(outcome);
  };

  const renders = serialRenders();
  const originals = originalCache((record, w, h, isStale) => renders(() => drawOriginal(record, w, h), isStale));

  async function drawOriginal(record, w, h) {
    let svg = "";
    if (record.kind === "pdf") {
      const shot = await ctx.renderImage?.({ pdfUid: ctx.targetUid, page: record.page.pageIndex + 1, frac: [0, 0, 1, 1] }, { width: record.print?.width || 1800, waitMs: 15000 });
      if (!shot?.href) throw liftError(SHEET_NOT_DRAWN);
      const mine = new Set(cleanFingerprints(record.lifted).map((f) => f.uid).filter(Boolean));
      svg = pdfOriginalSvg(record, shot.href, (shot.strokes || []).filter((s) => mine.has(s.uid)));
    } else {
      const b = ctx.board?.();
      const r = ctx.rects?.();
      const view = recordView(record);
      if (!b || !r || !view) throw liftError(SHEET_NOT_DRAWN);
      const only = Array.isArray(record.print?.uids) ? new Set(record.print.uids) : null;
      const inView = [...b.items.values()].filter((item) => {
        const rect = r.get(item.uid);
        return rect && !(rect.x > view.x + view.w || rect.x + rect.w < view.x || rect.y > view.y + view.h || rect.y + rect.h < view.y);
      });
      // Only what was on the board when the sheet printed: a card made later (the dropped photo itself, a note) was
      // not on paper, and drawing it would read the printed paper around it as ink.
      const born = printedAfter(record, inView);
      const items = inView.filter((item) => {
        const mine = item.lift?.sheet === record.uid;
        if (mine && item.lift.layer === NOTE_LAYER) return false;
        if (mine) return true;
        if (born.has(item.uid)) return false;
        return !only || only.has(item.uid);
      });
      const content = await sheetContent({ doc, host, board: b, rects: r, items, uids: items.map((i) => i.uid), blockText: ctx.blockText, renderImage: ctx.renderImage, imageHrefs: ctx.imageHrefs, rawInk: true, win });
      for (const [uid, aspect] of content.faces) state.faces.set(uid, aspect);
      svg = boardOriginalSvg(record, content.svg);
    }
    if (!svg) throw liftError(SHEET_NOT_DRAWN);
    return raster(svg, w, h, { win });
  }

  // The uids of `items` created after the record was printed (ctx.createdAt(uids) -> Map uid -> ms, one read).
  function printedAfter(record, items) {
    const made = Number(record?.made);
    const out = new Set();
    if (!(made > 0) || typeof ctx.createdAt !== "function" || !items.length) return out;
    let times = null;
    try { times = ctx.createdAt(items.map((item) => item.uid)); } catch { times = null; }
    for (const item of items) {
      const t = Number(times?.get?.(item.uid));
      if (Number.isFinite(t) && t > made) out.add(item.uid);
    }
    return out;
  }

  const view = () => {
    const marks = state.result ? marksOf(state.result) : [];
    const already = state.plan?.already || [];
    return {
      busy: state.busy,
      status: state.status,
      error: state.error,
      sheet: state.record ? sheetLabel(state.record) + (state.guess ? ` (${GUESS_NOTE})` : "") : "",
      options: state.options,
      picked: state.picked || (state.guess && state.record ? state.record.uid : ""),
      toggles: state.toggles,
      strength: state.strength,
      marks,
      already,
      counts: state.plan ? planCounts(state.plan) : null,
      overlay: state.result?.ok ? overlayShapes(state.result, state.toggles, already) : null,
      corners: state.corners,
      texts: state.texts,
      canApply: Boolean(state.plan && planCounts(state.plan).total > 0 && !state.applying),
    };
  };
  const paint = () => ui?.render(view());

  // ---- lifting ----
  const run = (reason) => {
    const my = ++state.seq;
    state.busy = true;
    state.error = "";
    paint();
    state.job = attempt(my, reason, true).catch((err) => {
      if (my !== state.seq || closed) return;
      state.busy = false;
      state.error = isLiftError(err) ? err.message : "Could not lift this photo";
      paint();
    });
    return state.job;
  };

  async function attempt(my, reason, field) {
    const stale = () => my !== state.seq || closed;
    let looked = null;
    const picked = records.find((r) => r.uid === state.picked && !r.foreign);
    const opts = {
      // With corners placed by hand, the paper size the last lift found holds the corners to that paper.
      sheetSize: picked ? [{ w: picked.w, h: picked.h }] : Array.isArray(state.userCorners) && state.paper ? [state.paper] : sheetSizes(records),
      knownIds: knownSheetIds(records),
      separate: separateOptionsFor(state.strength),
      // Corners the user placed (dragged, or sent with Retry) hold for every re-run: Strength, a sheet pick, Retry.
      ...(Array.isArray(state.userCorners) ? { corners: state.userCorners } : {}),
      ...(field ? {} : { field: false }),
      renderOriginal: (w, h, info) => {
        looked = lookupSheet({ info, records, picked: state.picked });
        if (looked.status !== "ok") throw new Error(STOP);
        return originals.get(looked.record, w, h, stale);
      },
    };
    let res;
    try {
      res = await lift(photo, opts);
    } catch (err) {
      if (stale()) return;
      if (err?.message === STOP && looked) return stopOrPick(looked, my);
      if (err?.message === STALE) return;
      throw err;
    }
    if (stale()) return;
    if (!res.ok && couldNotLineUp(res.reason) && field) return attempt(my, reason, false);
    state.record = looked?.status === "ok" ? looked.record : state.record;
    state.guess = Boolean(looked?.status === "ok" && looked.guess && !state.picked);
    if (!res.ok) {
      state.result = null;
      state.plan = null;
      state.busy = false;
      if (res.reason === "no-page") state.error = "No sheet found in this photo";
      else if (res.reason === "too-much-ink") state.error = TOO_MUCH_INK_TEXT;
      else if (res.reason === "no-sheet-size") state.error = NO_SIZE_TEXT;
      else {
        state.corners = state.userCorners || paperCornersOf(res) || defaultCorners();
        state.status = "Could not line the photo up with the sheet. " + CORNER_TEXT;
      }
      paint();
      return;
    }
    state.result = res;
    if (res.sheet?.w > 0 && res.sheet?.h > 0) state.paper = { w: res.sheet.w, h: res.sheet.h };
    state.options = state.picked || state.guess || !res.codeOk ? pickOptions(records) : [];
    state.texts = keepNoteTexts(state.texts, marksOf(res));
    state.corners = res.suspect ? paperCornersOf(res) || defaultCorners() : shouldWarnLineUp(res) || !res.marked ? paperCornersOf(res) : null;
    // The handles keep showing where the user put them.
    if (state.corners && state.userCorners) state.corners = state.userCorners;
    state.status = photoSeen(state.record) ? SEEN_TEXT : res.suspect ? SUSPECT_TEXT : shouldWarnLineUp(res) ? "The photo did not line up well. Check the marks, or move the corners and Retry" : "";
    replan();
    state.busy = false;
    paint();
  }

  function stopOrPick(looked, my) {
    if (my !== state.seq) return;
    state.busy = false;
    state.result = null;
    state.plan = null;
    if (looked.status === "stop") {
      state.error = looked.message;
      state.options = [];
    } else {
      state.status = looked.message;
      state.options = pickOptions(records);
      if (looked.reason === "no-marks") state.corners = state.corners || defaultCorners();
    }
    paint();
  }

  const defaultCorners = () => {
    const w = photo?.width || 1;
    const h = photo?.height || 1;
    return [{ x: w * 0.1, y: h * 0.1 }, { x: w * 0.9, y: h * 0.1 }, { x: w * 0.9, y: h * 0.9 }, { x: w * 0.1, y: h * 0.9 }];
  };

  // ---- planning ----
  const exists = (id) => { try { return host?.blockExists?.(id) !== false; } catch { return true; } };
  function existing(record) {
    const onBoard = record.kind !== "pdf" ? ctx.session?.liftedOnBoard?.(record.uid) || [] : [];
    return standingFingerprints({ lifted: [...onBoard, ...(Array.isArray(record.lifted) ? record.lifted : [])], exists });
  }
  function boardClips() {
    const b = ctx.board?.();
    const r = ctx.rects?.();
    const out = [];
    const cards = [];
    if (!b || !r) return { clips: out, cards };
    for (const item of b.items.values()) {
      const rect = r.get(item.uid);
      if (!rect || item.type === "section") continue;
      cards.push({ uid: item.uid, rect });
      if (item.target?.kind !== "block" || item.collapsed) continue;
      const spec = clippingOfString(ctx.blockText?.(item.target.uid) || "");
      const aspect = state.faces.get(item.uid);
      if (!spec || !(aspect > 0)) continue;
      out.push({ uid: item.uid, rect, face: faceBox(rect, aspect), spec, crop: item.crop, angle: item.angle, flip: item.flip });
    }
    return { clips: out, cards };
  }
  // F2-4: this photo (same bytes, or the same picture in the graph) was lifted onto this sheet before, and what it
  // lifted still stands (deleting every lifted mark makes the photo liftable again, as with fingerprints).
  const photoSeen = (record) => Array.isArray(record?.photos) && state.photoKeys.some((k) => record.photos.includes(k)) && existing(record).length > 0;
  function replan() {
    const record = state.record;
    if (!record || !state.result?.ok) { state.plan = null; return; }
    if (photoSeen(record)) {
      state.plan = { ink: [], highlights: [], penNotes: [], textNotes: [], notes: [], edges: [], already: marksOf(state.result).map((m) => m.id), later: [], writes: 0 };
      return;
    }
    const args = { record, result: state.result, toggles: state.toggles, texts: state.texts, existing: existing(record) };
    state.plan = record.kind === "pdf" ? planPdfLift(args) : planBoardLift({ ...args, ...boardClips() });
  }

  // ---- apply ----
  async function apply() {
    const record = state.record;
    const plan = state.plan;
    if (!record || !plan || state.applying || closed || planCounts(plan).total === 0) return null;
    state.applying = true;
    paint();
    try {
      const spec = { sheetUid: record.uid, items: [], edges: [], external: [], landing: [], dateTitle: dailyTitle(new Date(now())) };
      // Poster P7: which PDF each external create is on, for the highlight actions after Apply.
      const pdfOfOp = new Map();
      const keepPdf = (pdfUid, made) => { for (const op of made.ops) pdfOfOp.set(op.uid, pdfUid); };
      // Every PDF part is built before anything is written. One that cannot be built (no Roam page for the PDF yet, a
      // page that did not read) blocks Apply with the reason: the dialog stays open with what was typed.
      const blocked = (fail, count = 0) => {
        state.applying = false;
        state.error = pdfPartText(fail, count);
        paint();
        return null;
      };
      if (record.kind === "pdf") {
        const made = await pdfOps(ctx.targetUid, [{ page: record.page.pageIndex + 1, highlights: plan.highlights, penNotes: plan.penNotes, textNotes: plan.textNotes }]);
        if (closed) return null;
        if (!made.ok) return blocked(made);
        spec.external.push(...made.ops); spec.landing.push(...made.landing); keepPdf(ctx.targetUid, made);
      } else {
        const byPdf = new Map();
        for (const h of plan.highlights) {
          if (!byPdf.has(h.pdfUid)) byPdf.set(h.pdfUid, new Map());
          const pages = byPdf.get(h.pdfUid);
          if (!pages.has(h.page)) pages.set(h.page, []);
          pages.get(h.page).push(h);
        }
        for (const [pdfUid, pages] of byPdf) {
          const made = await pdfOps(pdfUid, [...pages].map(([page, highlights]) => ({ page, highlights, penNotes: [], textNotes: [] })));
          if (closed) return null;
          if (!made.ok) return blocked(made, [...pages.values()].reduce((n, list) => n + list.length, 0));
          spec.external.push(...made.ops); spec.landing.push(...made.landing); keepPdf(pdfUid, made);
        }
        boardWrites(record, plan, spec);
      }
      // An image card's picture is already in the graph: its URL is kept, the photo is not uploaded again.
      if (ctx.keepPhotos !== false) spec.photo = ctx.photoUrl ? { url: ctx.photoUrl } : ctx.photo ? { file: ctx.photo } : null;
      spec.photoKeys = state.photoKeys;
      if (closed) return null;
      const res = await ctx.session.writeLift(spec);
      if (!res?.ok) { state.applying = false; state.error = "Couldn't write the lifted marks"; paint(); return res; }
      // Clippings of the PDFs that got highlights repaint; a repaint writes nothing, so it is no undo step.
      const pdfs = new Set(plan.highlights?.map((h) => h.pdfUid).filter(Boolean));
      if (record.kind === "pdf") pdfs.add(ctx.targetUid);
      for (const pdfUid of pdfs) try { ctx.refreshClips?.(pdfUid); } catch { /* repaint later */ }
      const counts = planCounts(plan);
      const later = plan.later.length;
      toast(`Lifted ${counts.total} ${counts.total === 1 ? "mark" : "marks"}${res.failed ? ` (${res.failed} could not be written)` : ""}${later ? `. ${later} more: lift the photo again to add them` : ""}`);
      // Poster P7: lifted highlights in a ruled colour start their actions (each its own undo step, after this one).
      try {
        const rows = liftedHighlightRows(spec.external, res.landed, (op) => pdfOfOp.get(op.uid) || "");
        if (rows.length) ctx.onLifted?.(rows);
      } catch { /* the lift is done */ }
      finish("applied");
      return res;
    } catch {
      state.applying = false;
      state.error = "Couldn't write the lifted marks";
      paint();
      return null;
    }
  }

  function boardWrites(record, plan, spec) {
    for (const g of plan.ink) {
      const made = liftInkItem(g.strokes.map((s) => ({ points: s.points })), { color: g.color, width: g.width });
      if (!made) continue;
      spec.items.push({ key: g.key, string: INK_STRING, rect: made.rect, layout: { type: "text", fixedH: true, ink: made.ink }, lift: { sheet: record.uid, layer: g.layer, fp: g.fps } });
    }
    for (const n of plan.notes) {
      const r = n.rect;
      const w = Math.max(160, r.w);
      const h = Math.max(60, r.h);
      spec.items.push({ key: n.key, string: noteString(n).slice(0, NOTE_TEXT_MAX), rect: { x: r.x, y: r.y, w, h }, layout: { type: "text", look: "sticky" }, lift: { sheet: record.uid, layer: NOTE_LAYER, fp: [n.fp] } });
    }
    for (const e of plan.edges) spec.edges.push({ from: e.from, to: e.to, lift: { sheet: record.uid, layer: "edge", fp: [e.fp] } });
  }

  // The creates of one PDF's highlights and notes; the words under each highlight from the page's text layer.
  // { ok: true, ops, landing } or { ok: false, reason ("no-page", "page" with page, or pdfWriteOps's) }: a page that
  // did not read fails the whole PDF, so no mark is dropped quietly.
  async function pdfOps(pdfUid, pages) {
    const pageUid = ctx.pdfPageUid?.(pdfUid) || "";
    if (!pageUid) return { ok: false, reason: "no-page" };
    const out = [];
    // Bands within 1 mm of each other on paper are one highlight: a PDF sheet's page box gives the scale.
    const box = state.record?.kind === "pdf" ? state.record.box : null;
    for (const entry of pages) {
      const text = await ctx.pageText?.(pdfUid, entry.page);
      if (!text?.width || !text?.height) return { ok: false, reason: "page", page: entry.page };
      const gap = box?.h > 0 ? 1 / box.h : MM_PT / text.height;
      out.push({
        page: { pageNumber: entry.page, width: text.width, height: text.height },
        highlights: mergeBands(entry.highlights, gap).map((h) => ({ ...h, text: textInRects(text.items, text, h.rects) })),
        penNotes: entry.penNotes,
        textNotes: entry.textNotes,
      });
    }
    let tree = [];
    try { tree = host?.pdfHighlightTree?.(pageUid) || []; } catch { tree = []; }
    const made = pdfWriteOps({
      tree, pageUid, authorTitle: ctx.authorTitle?.() || "", dateTitle: dailyTitle(new Date(now())),
      pageAttrs: { contentHash: ctx.contentHash?.(pageUid) || "" }, pages: out,
      generateUid: () => host.generateUid(), sheetUid: state.record?.uid || "",
    });
    return made;
  }

  // ---- handwriting ----
  async function readNote(id) {
    const mark = marksOf(state.result).find((m) => m.id === id);
    const box = mark ? noteCropBox(state.result, mark) : null;
    if (!box || typeof ctx.readHandwriting !== "function") return null;
    const blob = await cropPhoto(photo, box, { win });
    if (!blob) return null;
    try { return await ctx.readHandwriting(blob); } catch { return null; }
  }

  // ---- changes ----
  const onChange = (change) => {
    if (closed) return;
    if (change.reason === "text") {
      state.texts.set(change.id, String(change.text ?? "").slice(0, NOTE_TEXT_MAX));
      if (change.done) { replan(); paint(); }
      return;
    }
    if (change.reason === "toggles") {
      state.toggles = { ...state.toggles, ...change.toggles };
      replan();
      paint();
      return;
    }
    if (change.reason === "strength") {
      state.strength = change.strength;
      void run("strength");
      return;
    }
    if (change.reason === "sheet") {
      state.picked = change.picked || "";
      if (state.picked) void run("sheet");
    }
  };

  // ---- start ----
  const start = async () => {
    ui = openLiftDialog({
      doc, win, photoUrl, photoSize: { w: 1, h: 1 },
      onChange, onApply: () => { void apply(); }, onCancel: () => finish("cancelled"),
      onRetry: (corners) => { state.corners = corners; state.userCorners = corners; void run("corners"); },
      onCorners: (corners) => { if (!closed) { state.corners = corners; state.userCorners = corners; } }, onRead: readNote,
    });
    ctx.mount?.(ui.el);
    ui.focus();
    paint();
    try {
      [photo, state.photoKeys] = await Promise.all([decode(ctx.photo, { win }), photoKeysOf(ctx, win)]);
    } catch (err) {
      if (closed) return;
      state.busy = false;
      state.error = isLiftError(err) ? err.message : "Could not read that picture";
      paint();
      return;
    }
    if (closed) return;
    ui.setPhotoSize(photo.width, photo.height);
    records = sheetsOnBoard(host, ctx.targetUid);
    if (!records.length || records.every((r) => r.foreign)) {
      state.busy = false;
      state.error = records.length ? FOREIGN_TEXT : NO_SHEETS_TEXT;
      paint();
      return;
    }
    await run("start");
  };
  state.job = start();

  return {
    get el() { return ui?.el || null; },
    close: () => finish("closed"),
    apply,
    rerun: run,
    change: onChange,
    done,
    state,
    // Settles once the run in flight (and any it started) is over.
    get ready() { return (async () => { let job; do { job = state.job; await job; } while (job !== state.job); })(); },
  };
}

export { INK_LAYER, RAW_LAYER };
