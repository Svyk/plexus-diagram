// Poster P3: print for markup. Two dialogs in one piece: a board area as a poster (one sheet or tiles), and PDF
// pages, one per sheet. Both print from a hidden iframe through the system print dialog. The print records are
// written when Print is pressed, never while the dialog is only previewing.

import { boundsOf, descendantsOf } from "../model/board.js";
import { clippingOfString } from "../model/clipping.js";
import { boardToSvg, dropExternalImages, sliceBoard } from "../model/export.js";
import {
  MARGINS, PAPERS, boardSheetSvg, clipFaceSvg, contentGroup, defsSvg, newSheetId, paperLabel, pdfSheetSvg,
  planPdfSheet, planSheets, printHtml, sheetRecord, sheetsOnBoard, tilesOf,
} from "../model/print-sheet.js";
import { cardBodies, measurerFor } from "../model/print-content.js";
import {
  MAX_PAGE_BLOCKS, MAX_TEXT_SHEETS, TEXT_FAMILY, TEXT_PAPERS, canvasMeasure, epubTextBlocks, layoutText, monoMeasure,
  pageTextBlocks, textRecordFields, textSheetSvg, webTextBlocks,
} from "../model/print-text.js";
import { PARAGRAPH_MAX, extractReadableHtml, parseWebCardSource, readWebCardChildren } from "../model/web-card.js";
import { fetchReadable } from "../host/web-fetch.js";
import { chapterForHighlight, highlightsContainerOf, locateHighlightInChapter } from "../model/epub.js";
import { markFloat } from "./float-surface.js";

export const MAX_PDF_PAGES = 60;
export const DRAW_TIMEOUT_MS = 20000;
// Head room above a section, whose title sits over its frame.
const AREA_PAD = 24;
const DRAWN_AT = 1200;
const PDF_DRAWN_AT = 1800;
const PARALLEL = 2;

const pad = (r) => (r ? { x: r.x - AREA_PAD, y: r.y - AREA_PAD, w: r.w + 2 * AREA_PAD, h: r.h + 2 * AREA_PAD } : null);

// What "selection" prints: the selected items and everything inside a selected section.
export function selectionUids(board, selected) {
  const out = new Set();
  for (const uid of selected || []) {
    if (!board.items.has(uid)) continue;
    out.add(uid);
    for (const inner of descendantsOf(board, uid)) out.add(typeof inner === "string" ? inner : inner.uid);
  }
  return out;
}

// The three areas a board can be printed as: { key: { rect, uids|null } }, a missing one is null.
export function boardAreas(board, rects, { selected = [], viewRect = null } = {}) {
  const all = pad(boundsOf([...rects.values()]));
  const picked = selectionUids(board, selected);
  const sel = picked.size ? pad(boundsOf([...picked].map((uid) => rects.get(uid)).filter(Boolean))) : null;
  return {
    view: viewRect?.w > 0 && viewRect?.h > 0 ? { rect: viewRect, uids: null } : null,
    selection: sel ? { rect: sel, uids: [...picked] } : null,
    board: all ? { rect: all, uids: null } : null,
  };
}

// What a board poster is drawn with; stored on each record so a lift renders the same original.
const BOARD_RENDER = Object.freeze({ theme: "light", background: "transparent", padding: 0 });

// The content markup every sheet of a board poster shares, in the light theme on white paper.
export function boardContent({ board, rects, uids = null, blockText = null, faces = null, imageHrefs = null, bodies = null, rawInk = false }) {
  const pictured = uids ? sliceBoard(board, uids) : board;
  const svg = boardToSvg(pictured, rects, { dark: BOARD_RENDER.theme === "dark", background: BOARD_RENDER.background, padding: BOARD_RENDER.padding, maxItems: Infinity, imageHrefs, blockText, faces, bodies, rawInk });
  return contentGroup(dropExternalImages(svg));
}

// Clipping cards of the board: [{ uid, spec }].
export function clippingsOn(board, blockText) {
  const out = [];
  for (const item of board.items.values()) {
    if (item.target?.kind !== "block") continue;
    const spec = clippingOfString(blockText?.(item.target.uid) || "");
    if (spec) out.push({ uid: item.uid, spec });
  }
  return out;
}

// Poster P4: the board content a lift's original is drawn from, the same way Print drew it: the clipping faces,
// the pictures and the card bodies of `items`. { svg (one content group), faces: Map(uid -> aspect of the drawn
// clipping) }. Clippings that cannot be drawn in time print as titles, as on paper.
export async function sheetContent({ doc, host, board, rects, items, uids = null, blockText = null, renderImage = null, imageHrefs = null, timeoutMs = DRAW_TIMEOUT_MS, rawInk = false, win = doc?.defaultView || globalThis }) {
  const faces = new Map();
  const images = new Map();
  const bodies = new Map();
  const list = typeof renderImage === "function" ? clippingsOn(board, blockText).filter((c) => items.some((item) => item.uid === c.uid)) : [];
  const pictures = items.filter((item) => item.kind === "image").map((item) => item.uid);
  if (pictures.length && imageHrefs) {
    try { for (const [uid, href] of (await imageHrefs(pictures)) || []) images.set(uid, href); } catch { /* titles */ }
  }
  for (const [uid, body] of await cardBodies(items, {
    measure: measurerFor(doc),
    blockText,
    pullTree: (uid, depth, limit) => host?.pullTree?.(uid, depth, limit),
    pageOutline: (title, limit) => host?.pageOutline?.(title, limit),
  })) bodies.set(uid, body);
  let stopped = false;
  let timer = 0;
  const late = new Promise((resolve) => { timer = win.setTimeout(() => { stopped = true; resolve(); }, timeoutMs); });
  const run = pool(list, PARALLEL, async ({ uid, spec }) => {
    if (stopped) return;
    let shot = null;
    try { shot = await renderImage(spec, { width: DRAWN_AT, waitMs: timeoutMs }); } catch { shot = null; }
    if (stopped || !shot) return;
    const title = `p. ${spec.page}${spec.caption ? ` \u00b7 ${spec.caption}` : ""}`;
    faces.set(uid, { title, aspect: shot.aspect, render: (b) => clipFaceSvg(shot, b) });
  });
  await Promise.race([run, late]);
  win.clearTimeout?.(timer);
  stopped = true;
  const svg = boardContent({ board, rects, uids, blockText, faces, imageHrefs: images, bodies, rawInk });
  return { svg, faces: new Map([...faces].map(([uid, face]) => [uid, face.aspect])) };
}

async function pool(list, size, run) {
  let at = 0;
  const worker = async () => {
    while (at < list.length) {
      const item = list[at];
      at += 1;
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, worker));
}

// Hidden iframe, the finished document, the system print dialog. Resolves true once print() was called.
export function printFrame(doc, html, { win = doc.defaultView || globalThis, removeAfterMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const frame = doc.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.className = "pxd-print-frame";
    let done = false;
    const drop = () => { try { frame.remove(); } catch { /* gone */ } };
    const go = () => {
      if (done) return;
      done = true;
      const target = frame.contentWindow;
      try {
        target.addEventListener?.("afterprint", drop);
        target.focus?.();
        target.print();
        win.setTimeout?.(drop, removeAfterMs);
        resolve(true);
      } catch {
        drop();
        resolve(false);
      }
    };
    frame.addEventListener("load", go);
    frame.srcdoc = html;
    (doc.body || doc.documentElement).append(frame);
    // A frame that never reports load still prints.
    win.setTimeout?.(go, 4000);
  });
}

// ---- remembered between prints (this device only) ---------------------------

const prefsKey = (graph) => `plexus-diagram:print:${graph || ""}`;
const storageOf = (ctx) => {
  try { return ctx.storage || ctx.doc.defaultView?.localStorage || null; } catch { return null; }
};
function readPrefs(ctx) {
  try {
    const value = JSON.parse(storageOf(ctx)?.getItem(prefsKey(ctx.graph)) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}
// kind: "board" | "pdf". Only paper, tiles and margin are kept.
function writePrefs(ctx, kind, value) {
  try { storageOf(ctx)?.setItem(prefsKey(ctx.graph), JSON.stringify({ ...readPrefs(ctx), [kind]: value })); } catch { /* full or blocked */ }
}
// Stored values that still exist, else nothing (the dialog's own default stays).
function knownPrefs(saved) {
  const out = {};
  if (PAPERS.some((p) => p.key === saved?.paper)) out.paper = saved.paper;
  if (MARGINS.some((m) => m.key === saved?.margin)) out.margin = saved.margin;
  for (const key of ["n", "m"]) if ([1, 2, 3, 4].includes(saved?.[key])) out[key] = saved[key];
  return out;
}

const RECORD_NOTE = "Pressing Print keeps a record of this sheet so a photo of it can be read back.";

// ---- the dialog shell ------------------------------------------------------

function dialogShell(doc, label, onClose) {
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const root = el("div", "pxd-view-dialog pxd-print-dialog");
  markFloat(root, { modal: true });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", label);
  const stop = (event) => event.stopPropagation();
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "wheel", "keyup", "keypress"]) root.addEventListener(type, stop);
  const card = el("form", "pxd-view-dialog__card pxd-print-dialog__card", root);
  card.addEventListener("submit", (event) => event.preventDefault());
  const head = el("p", "pxd-print-dialog__head", card);
  head.textContent = label;
  const fields = el("div", "pxd-print-dialog__fields", card);
  const preview = el("div", "pxd-print-dialog__preview", card);
  el("p", "pxd-print-dialog__note", card).textContent = RECORD_NOTE;
  const status = el("p", "pxd-print-dialog__status", card);
  status.setAttribute("role", "status");
  const actions = el("div", "pxd-view-dialog__actions", card);
  const button = (cls, text, run) => {
    const node = el("button", `pxd-btn ${cls}`, actions);
    node.type = "button";
    node.textContent = text;
    node.addEventListener("click", (event) => { event.preventDefault(); run?.(); });
    return node;
  };
  const print = button("pxd-print-dialog__print", "Print", () => {});
  const cancel = button("pxd-print-dialog__cancel", "Cancel", () => onClose());
  root.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  });
  const select = (name, title, options, value, onChange) => {
    const wrap = el("label", "pxd-print-dialog__field", fields);
    el("span", "", wrap).textContent = title;
    const node = el("select", "pxd-input", wrap);
    node.setAttribute("data-field", name);
    node.setAttribute("aria-label", title);
    for (const option of options) {
      const item = el("option", "", node);
      item.value = String(option.value);
      item.textContent = option.label;
      if (option.disabled) item.disabled = true;
    }
    node.value = String(value);
    node.addEventListener("change", () => onChange?.(node.value));
    return node;
  };
  const number = (name, title, value, max, onChange) => {
    const wrap = el("label", "pxd-print-dialog__field", fields);
    el("span", "", wrap).textContent = title;
    const node = el("input", "pxd-input", wrap);
    node.type = "number";
    node.setAttribute("data-field", name);
    node.setAttribute("aria-label", title);
    node.min = "1";
    node.max = String(max);
    node.value = String(value);
    node.addEventListener("change", () => onChange?.(node.value));
    return node;
  };
  return { root, preview, status, print, cancel, select, number };
}

const paperOptions = () => PAPERS.map((p) => ({ value: p.key, label: p.label }));
const marginOptions = () => MARGINS.map((m) => ({ value: m.key, label: m.label }));
const dateNow = (now) => (typeof now === "function" ? now() : Date.now());

// ---- the board poster ------------------------------------------------------

// ctx: { doc, host, boardUid, board, rects, selected, viewRect, blockText, imageHrefs(uids) -> Promise<Map>,
// renderImage(spec, opts) -> Promise<shot|null>, write(records) -> Promise<{ok}>, toast, onClose, print, now, random,
// timeoutMs }
export function openPosterDialog(ctx) {
  const { doc, host, boardUid, board, rects, blockText = null, toast = () => {} } = ctx;
  const areas = boardAreas(board, rects, { selected: ctx.selected, viewRect: ctx.viewRect });
  const state = { area: areas.selection ? "selection" : "board", paper: "letter", orientation: "portrait", n: 1, m: 1, margin: "narrow", ...knownPrefs(readPrefs(ctx).board) };
  let closed = false;
  let busy = false;
  const faces = new Map();
  const images = new Map();
  const bodies = new Map();
  const tried = new Set();
  const measure = measurerFor(doc);
  let job = null;
  let pending = 0;
  // Until the pictures and clippings are in, a print would show titles where the board shows them.
  let loading = true;
  const close = () => {
    if (closed) return;
    closed = true;
    ui.root.remove();
    ctx.onClose?.();
  };
  const ui = dialogShell(doc, "Print as poster", close);
  const plan = () => {
    const area = areas[state.area] || areas.board;
    return area ? { area, plan: planSheets({ area: area.rect, paper: state.paper, orientation: state.orientation, tiles: { n: state.n, m: state.m }, margin: state.margin }) } : null;
  };
  const content = (area) => boardContent({ board, rects, uids: area.uids, blockText, faces, imageHrefs: images, bodies });
  const page = (sheet, id) => boardSheetSvg(sheet, { id });
  const refresh = () => {
    if (closed) return;
    const made = plan();
    const timedOut = loading || pending ? 0 : wantedClippings(onPaper()).filter((c) => !faces.has(c.uid)).length;
    ui.status.textContent = loading && !pending ? "Preparing…" : pending ? `Still drawing ${pending} ${pending === 1 ? "clipping" : "clippings"}…` : timedOut ? `${timedOut} ${timedOut === 1 ? "clipping" : "clippings"} could not be drawn and print as titles` : "";
    ui.print.disabled = busy || loading || pending > 0 || !made?.plan;
    if (!made?.plan) { ui.preview.innerHTML = ""; ui.status.textContent = "Nothing to print"; return; }
    const { n, m } = made.plan;
    ui.preview.setAttribute("data-tiles", `${n}x${m}`);
    ui.preview.style.setProperty?.("--pxd-print-cols", String(n));
    ui.preview.innerHTML = defsSvg(content(made.area)) + made.plan.sheets.map((sheet) => page(sheet, 1)).join("");
  };
  ui.select("area", "Area", [
    { value: "view", label: "Current view", disabled: !areas.view },
    { value: "selection", label: "Selection", disabled: !areas.selection },
    { value: "board", label: "Whole board", disabled: !areas.board },
  ], state.area, (v) => { state.area = v; update(); });
  const paper = ui.select("paper", "Paper", paperOptions(), state.paper, (v) => { state.paper = v; syncTiles(); update(); });
  ui.select("orientation", "Orientation", [{ value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }], state.orientation, (v) => { state.orientation = v; update(); });
  const counts = [1, 2, 3, 4].map((v) => ({ value: v, label: String(v) }));
  const across = ui.select("across", "Sheets across", counts, state.n, (v) => { state.n = Number(v); update(); });
  const down = ui.select("down", "Sheets down", counts, state.m, (v) => { state.m = Number(v); update(); });
  ui.select("margin", "Margin", marginOptions(), state.margin, (v) => { state.margin = v; update(); });
  function syncTiles() {
    const { n, m } = tilesOf(paper.value, { n: state.n, m: state.m });
    const can = PAPERS.find((p) => p.key === paper.value)?.tiles === true;
    across.disabled = !can;
    down.disabled = !can;
    if (!can) { state.n = n; state.m = m; across.value = "1"; down.value = "1"; }
  }
  syncTiles();

  const print = async () => {
    if (busy || loading || pending || closed) return false;
    const made = plan();
    if (!made?.plan) return false;
    busy = true;
    ui.print.disabled = true;
    try {
      const taken = new Set(sheetsOnBoard(host, boardUid).map((r) => r.id));
      const madeAt = dateNow(ctx.now);
      const pages = [];
      const records = [];
      const { sheets, size, n, m, paper: key, orientation } = made.plan;
      for (const sheet of sheets) {
        const id = newSheetId(taken, ctx.random);
        taken.add(id);
        pages.push({ svg: page(sheet, id), w: size.w, h: size.h });
        records.push(sheetRecord({
          id, kind: "board", rect: sheet.rect, paper: key, w: size.w, h: size.h, made: madeAt,
          print: { area: state.area, ...(made.area.uids ? { uids: made.area.uids } : {}), ...BOARD_RENDER, margin: state.margin },
          label: paperLabel({ paper: key, orientation, tile: { col: sheet.col, row: sheet.row, n, m } }),
        }));
      }
      const html = printHtml(pages, { head: defsSvg(content(made.area)), title: "Poster" });
      const res = await ctx.write(records);
      if (!res?.ok) { toast("Couldn't save the print record; nothing was printed"); return false; }
      writePrefs(ctx, "board", { paper: state.paper, n: state.n, m: state.m, margin: state.margin });
      close();
      const printed = await (ctx.print || printFrame)(doc, html);
      if (!printed) toast("The print dialog could not be opened");
      return printed;
    } catch {
      toast("Couldn't print the board");
      return false;
    } finally {
      busy = false;
    }
  };
  ui.print.addEventListener("click", () => { void print(); });
  ui.print.disabled = true;
  ui.status.textContent = "Preparing…";

  // The items the chosen area puts on paper (the sheets show a little more than the area asked for). Only these
  // load their pictures, clippings and text.
  const onPaper = () => {
    const made = plan();
    if (!made?.plan) return [];
    const views = made.plan.sheets.map((sheet) => sheet.view);
    const x0 = Math.min(...views.map((v) => v.x));
    const y0 = Math.min(...views.map((v) => v.y));
    const x1 = Math.max(...views.map((v) => v.x + v.w));
    const y1 = Math.max(...views.map((v) => v.y + v.h));
    const only = made.area.uids ? new Set(made.area.uids) : null;
    return [...board.items.values()].filter((item) => {
      const r = rects.get(item.uid);
      return r && (!only || only.has(item.uid)) && r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0;
    });
  };
  const wantedClippings = (items) => {
    if (typeof ctx.renderImage !== "function") return [];
    const uids = new Set(items.map((item) => item.uid));
    return clippingsOn(board, blockText).filter((c) => uids.has(c.uid));
  };

  const drawClippings = async (list) => {
    if (!list.length) return;
    const win = doc.defaultView || globalThis;
    const limit = ctx.timeoutMs ?? DRAW_TIMEOUT_MS;
    let stopped = false;
    let timer = 0;
    const late = new Promise((resolve) => { timer = win.setTimeout(() => { stopped = true; resolve(); }, limit); });
    const run = pool(list, PARALLEL, async ({ uid, spec }) => {
      if (stopped || closed) return;
      let shot = null;
      try { shot = await ctx.renderImage(spec, { width: DRAWN_AT, waitMs: limit }); } catch { shot = null; }
      if (stopped || closed) return;
      if (shot) {
        const title = `p. ${spec.page}${spec.caption ? ` \u00b7 ${spec.caption}` : ""}`;
        faces.set(uid, { title, aspect: shot.aspect, render: (b) => clipFaceSvg(shot, b) });
      }
      pending -= 1;
      refresh();
    });
    await Promise.race([run, late]);
    win.clearTimeout?.(timer);
    stopped = true;
    pending = 0;
  };

  const draw = async (items) => {
    const list = wantedClippings(items);
    pending = list.length;
    loading = true;
    refresh();
    const pictures = items.filter((item) => item.kind === "image").map((item) => item.uid);
    if (pictures.length && ctx.imageHrefs) {
      try { for (const [uid, href] of (await ctx.imageHrefs(pictures)) || []) images.set(uid, href); } catch { /* titles */ }
    }
    for (const [uid, body] of await cardBodies(items, {
      measure,
      blockText,
      pullTree: (uid, depth, limit) => host?.pullTree?.(uid, depth, limit),
      pageOutline: (title, limit) => host?.pageOutline?.(title, limit),
    })) bodies.set(uid, body);
    await drawClippings(list);
  };
  // One drawing job at a time; a change of area or paper that brings new items on paper starts the next one.
  function ensure() {
    if (job || closed) return job;
    const items = onPaper().filter((item) => !tried.has(item.uid));
    for (const item of items) tried.add(item.uid);
    if (!items.length) { loading = false; return null; }
    job = draw(items).catch(() => { pending = 0; }).then(() => {
      job = null;
      if (!ensure()) refresh();
    });
    return job;
  }
  const update = () => { ensure(); refresh(); };
  const settled = async () => { while (job) await job; };
  ensure();
  refresh();

  return { el: ui.root, close, print, get ready() { return settled(); }, state, refresh: update, focus() { try { ui.cancel.focus(); } catch { /* stub */ } } };
}

// ---- PDF pages -------------------------------------------------------------

// ctx: { doc, host, pdfUid, url, page, pageCount() -> Promise<number>, renderImage, write(records), toast, onClose,
// print, now, random }
export function openPdfPrintDialog(ctx) {
  const { doc, host, pdfUid, url, toast = () => {} } = ctx;
  const saved = knownPrefs(readPrefs(ctx).pdf);
  const state = { from: 1, to: 1, paper: saved.paper || "letter", margin: saved.margin || "none", count: 0 };
  let closed = false;
  let busy = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ui.root.remove();
    ctx.onClose?.();
  };
  const ui = dialogShell(doc, "Print pages for markup", close);
  const picked = () => {
    const from = Math.min(state.count, Math.max(1, Math.round(Number(state.from)) || 1));
    const to = Math.min(state.count, Math.max(from, Math.round(Number(state.to)) || from));
    return { from, to, total: to - from + 1 };
  };
  const refresh = () => {
    if (closed) return;
    if (!state.count) { ui.print.disabled = true; return; }
    const { from, to, total } = picked();
    const tooMany = total > MAX_PDF_PAGES;
    ui.status.textContent = tooMany ? `Up to ${MAX_PDF_PAGES} pages at a time` : `${total} ${total === 1 ? "sheet" : "sheets"}, pages ${from}${to > from ? `–${to}` : ""} of ${state.count}`;
    ui.print.disabled = busy || tooMany;
    const shape = planPdfSheet({ pageW: 612, pageH: 792, paper: state.paper, margin: state.margin });
    const { size, image } = shape;
    ui.preview.innerHTML = `${pdfSheetSvg(shape, { id: 1, href: "" }).replace(/<image\b[^>]*\/>/, `<rect x="${image.x}" y="${image.y}" width="${image.w}" height="${image.h}" fill="none" stroke="#8b98a5" stroke-width="0.6"/><text x="${size.w / 2}" y="${size.h / 2}" font-size="14" text-anchor="middle" fill="#5f6b7c">PDF page</text>`)}`;
  };
  const from = ui.number("from", "From page", 1, 1, (v) => { state.from = v; refresh(); });
  const to = ui.number("to", "To page", 1, 1, (v) => { state.to = v; refresh(); });
  ui.select("paper", "Paper", paperOptions(), state.paper, (v) => { state.paper = v; refresh(); });
  ui.select("margin", "Margin", marginOptions(), state.margin, (v) => { state.margin = v; refresh(); });
  ui.status.textContent = "Opening the PDF…";
  ui.print.disabled = true;

  const print = async () => {
    if (busy || closed || !state.count) return false;
    const { from: first, to: last, total } = picked();
    if (total > MAX_PDF_PAGES) return false;
    busy = true;
    ui.print.disabled = true;
    try {
      const taken = new Set(sheetsOnBoard(host, pdfUid).map((r) => r.id));
      const madeAt = dateNow(ctx.now);
      const pages = [];
      const records = [];
      for (let n = first; n <= last; n += 1) {
        if (closed) return false;
        ui.status.textContent = `Drawing page ${n - first + 1} of ${total}…`;
        const shot = await ctx.renderImage({ pdfUid, page: n, frac: [0, 0, 1, 1] }, { width: PDF_DRAWN_AT, waitMs: DRAW_TIMEOUT_MS });
        if (!shot) { toast(`Couldn't draw page ${n}; nothing was printed`); return false; }
        const plan = planPdfSheet({ pageW: shot.aspect, pageH: 1, paper: state.paper, margin: state.margin });
        const id = newSheetId(taken, ctx.random);
        taken.add(id);
        // The page as published: highlights are the reader's, so a lift can tell them from new ink.
        pages.push({ svg: pdfSheetSvg(plan, { id, href: shot.href }), w: plan.size.w, h: plan.size.h });
        records.push(sheetRecord({
          id, kind: "pdf", page: { pdfUrl: url, pageIndex: n - 1, rect: [0, 0, 1, 1] }, box: plan.image,
          paper: plan.paper, w: plan.size.w, h: plan.size.h, made: madeAt, label: `${paperLabel(plan)} p. ${n}`,
          print: { theme: "light", background: "#ffffff", highlights: false, width: PDF_DRAWN_AT, margin: state.margin },
        }));
      }
      if (closed) return false;
      const res = await ctx.write(records);
      if (!res?.ok) { toast("Couldn't save the print record; nothing was printed"); return false; }
      writePrefs(ctx, "pdf", { paper: state.paper, margin: state.margin });
      close();
      const printed = await (ctx.print || printFrame)(doc, printHtml(pages, { title: "PDF pages" }));
      if (!printed) toast("The print dialog could not be opened");
      return printed;
    } catch {
      toast("Couldn't print the pages");
      return false;
    } finally {
      busy = false;
    }
  };
  ui.print.addEventListener("click", () => { void print(); });

  const ready = (async () => {
    let count = 0;
    try { count = Number(await ctx.pageCount()) || 0; } catch { count = 0; }
    if (closed) return;
    if (!count) { ui.status.textContent = "Open the PDF once, then print it"; return; }
    state.count = count;
    state.from = 1;
    state.to = Math.min(count, MAX_PDF_PAGES);
    from.max = String(count);
    to.max = String(count);
    from.value = "1";
    to.value = String(state.to);
    refresh();
  })();

  return { el: ui.root, close, print, ready, state, refresh, focus() { try { ui.cancel.focus(); } catch { /* stub */ } } };
}

// ---- text that reflows (MN-12) -----------------------------------------------

export const TEXT_LAYOUTS = Object.freeze([
  { key: "one", label: "One column, notes on the right", layout: { columns: 1, side: "right" } },
  { key: "outer", label: "One column, notes outside (two-sided)", layout: { columns: 1, side: "outer" } },
  { key: "two", label: "Two columns, notes beside each", layout: { columns: 2 } },
]);
// The most paragraphs a web article is read with for printing (the card itself keeps READABLE_CAP).
export const WEB_PRINT_CAP = 2000;

// What a text print reads, when the dialog opens. spec:
//   { kind: "web", cardUid, string, content }            a web card (its link and, as a fallback, its stored rows)
//   { kind: "epub", epubUid, chapterIndex, book, highlights }  the chapter open in the EPUB pane
//   { kind: "page", title }                               a Roam page
// deps: { host, fetch, fetchPage }. Returns { title, blocks, marks, source, more, note } or null. Never writes: a web
// article longer than its stored rows is fetched in full for this print only.
export async function loadTextSource(spec, { host = null, fetch: fetchImpl = globalThis.fetch?.bind?.(globalThis), fetchPage = fetchReadable } = {}) {
  if (spec?.kind === "web") {
    const link = parseWebCardSource(spec.string || "");
    if (!link) return null;
    let kids = spec.content || [];
    try {
      const tree = await host?.pullTree?.(spec.cardUid, 3, 400);
      const list = Array.isArray(tree) ? tree : tree?.[":block/children"] || tree?.children;
      if (Array.isArray(list)) kids = list;
    } catch { /* the stored copy on the item */ }
    const stored = readWebCardChildren(kids);
    let paragraphs = stored.paragraphs.map((p) => p.text);
    let title = link.title;
    let full = false;
    let proxyUrl = "";
    try { proxyUrl = String(host?.corsProxyUrl?.() || ""); } catch { proxyUrl = ""; }
    try {
      const got = await fetchPage(link.url, { fetch: fetchImpl, proxyUrl, extract: (html, base) => extractReadableHtml(html, base, { cap: WEB_PRINT_CAP, max: PARAGRAPH_MAX }) });
      if (got?.ok && got.readable?.paragraphs?.length > paragraphs.length) {
        paragraphs = got.readable.paragraphs;
        full = true;
      }
      title ||= got?.readable?.title || "";
    } catch { /* the stored rows */ }
    if (!paragraphs.length) return null;
    const made = webTextBlocks({ title: title || link.domain, paragraphs, highlights: stored.highlights });
    return { ...made, source: { kind: "web", uid: spec.cardUid, url: link.url, title: made.title, full }, more: false, note: full ? "" : "Printing the stored text" };
  }
  if (spec?.kind === "epub") {
    const chapter = await spec.book?.chapter?.(spec.chapterIndex);
    if (!chapter) return null;
    const ranges = [];
    for (const hl of spec.highlights || []) {
      if (chapterForHighlight(spec.book, hl) !== chapter.index) continue;
      const at = locateHighlightInChapter(chapter.text, hl);
      if (at) ranges.push({ start: at.start, end: at.end, color: hl.color });
    }
    const made = epubTextBlocks(chapter, ranges);
    const title = [spec.book?.title, made.title].filter(Boolean).join(" · ");
    return { ...made, title, source: { kind: "epub", uid: spec.epubUid, chapter: chapter.index, href: chapter.href, title }, more: false, note: "" };
  }
  if (spec?.kind === "page") {
    const title = String(spec.title || "");
    let outline = null;
    try { outline = host?.pageOutline?.(title, MAX_PAGE_BLOCKS, { heading: true }); } catch { outline = null; }
    if (!outline?.exists) return null;
    const resolve = (uid) => { try { return host?.blockString?.(uid) || ""; } catch { return ""; } };
    const made = pageTextBlocks({ title, blocks: outline.blocks, resolve });
    const count = (list) => (list || []).reduce((n, b) => n + 1 + count(b.children), 0);
    const more = made.more || count(outline.blocks) >= MAX_PAGE_BLOCKS;
    return { ...made, source: { kind: "page", uid: outline.uid, title, offsets: "visible" }, more, note: more ? `Only the first ${MAX_PAGE_BLOCKS.toLocaleString("en-US")} blocks print` : "" };
  }
  return null;
}

// MN-13: what a printed text sheet's source reads like now, for a lift: { kind, title, blocks: [{ id, text }] } plus
// what textWriteOps needs to write there (web: cardUid, highlightsUid, paragraphs; EPUB: epubUid, chapter, href,
// chapterTitle, containerUid, starts, chapterText; page: strings Map uid -> block string, resolve). An article printed
// from its stored rows is read from them again (no fetch). EPUB needs its book open (book: the open book or null).
// Reads only. null when the source is gone or cannot be read.
export async function liftTextSource(record, { host = null, fetch: fetchImpl = globalThis.fetch?.bind?.(globalThis), fetchPage = fetchReadable, book = null } = {}) {
  const src = record?.source;
  if (!src || typeof src !== "object") return null;
  if (src.kind === "web") {
    const cardUid = String(src.uid || "");
    let string = "";
    try { string = String(host?.blockString?.(cardUid) || ""); } catch { string = ""; }
    if (!string) return null;
    // An article printed from the stored rows reads from them again, so its paragraphs line up with what printed.
    const noFetch = async () => null;
    const now = await loadTextSource({ kind: "web", cardUid, string }, { host, fetch: fetchImpl, fetchPage: src.full ? fetchPage : noFetch });
    if (!now) return null;
    let kids = [];
    try {
      const tree = await host?.pullTree?.(cardUid, 3, 400);
      kids = (Array.isArray(tree) ? tree : tree?.[":block/children"] || tree?.children) || [];
    } catch { kids = []; }
    const stored = readWebCardChildren(kids);
    return { kind: "web", title: now.title, blocks: now.blocks, cardUid, highlightsUid: stored.highlightsUid || "", paragraphs: stored.paragraphs };
  }
  if (src.kind === "epub") {
    const epubUid = String(src.uid || "");
    if (!book || typeof book.chapter !== "function") return null;
    const chapter = await book.chapter(Number(src.chapter) || 0);
    if (!chapter) return null;
    const made = epubTextBlocks(chapter, []);
    const starts = new Map();
    (chapter.blocks || []).forEach((b, i) => starts.set(`b${i}`, Number(b?.start) || 0));
    let containerUid = "";
    try { containerUid = highlightsContainerOf(host?.outlineKids?.([epubUid])?.get?.(epubUid)); } catch { containerUid = ""; }
    return { kind: "epub", title: src.title || made.title, blocks: made.blocks, epubUid, chapter: chapter.index, href: chapter.href || src.href || "", chapterTitle: made.title || "", containerUid, starts, chapterText: String(chapter.text || "") };
  }
  if (src.kind === "page") {
    const title = String(src.title || "");
    let outline = null;
    try { outline = host?.pageOutline?.(title, MAX_PAGE_BLOCKS, { heading: true }); } catch { outline = null; }
    if (!outline?.exists) return null;
    const resolve = (uid) => { try { return host?.blockString?.(uid) || ""; } catch { return ""; } };
    const made = pageTextBlocks({ title, blocks: outline.blocks, resolve });
    const strings = new Map();
    const parents = new Map();
    const walk = (list, up) => {
      for (const b of list || []) {
        if (b?.uid) { strings.set(String(b.uid), String(b.string ?? "")); if (up) parents.set(String(b.uid), up); }
        walk(b?.children, b?.uid ? String(b.uid) : "");
      }
    };
    walk(outline.blocks, "");
    return { kind: "page", title: made.title, blocks: made.blocks, strings, parents, resolve };
  }
  return null;
}

// ctx: { doc, host, boardUid, load() -> Promise<{ title, blocks, marks, source, more, note }>, write(records),
// toast, onClose, print, now, random, measure }. Records go under the board (boardUid), like a poster's.
export function openTextPrintDialog(ctx) {
  const { doc, host, boardUid, toast = () => {} } = ctx;
  const saved = readPrefs(ctx).text || {};
  const state = {
    layout: TEXT_LAYOUTS.some((l) => l.key === saved.layout) ? saved.layout : "one",
    paper: TEXT_PAPERS.includes(saved.paper) ? saved.paper : "letter",
    from: 1, to: 1, count: 0,
  };
  const measure = ctx.measure || canvasMeasure(doc) || monoMeasure(0.5);
  let text = null;
  let plan = null;
  let closed = false;
  let busy = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ui.root.remove();
    ctx.onClose?.();
  };
  const ui = dialogShell(doc, "Print for markup", close);
  ui.root.classList.add("pxd-print-dialog--text");
  const layoutOf = () => ({ paper: state.paper, ...(TEXT_LAYOUTS.find((l) => l.key === state.layout) || TEXT_LAYOUTS[0]).layout });
  const picked = () => {
    const from = Math.min(state.count, Math.max(1, Math.round(Number(state.from)) || 1));
    const to = Math.min(state.count, Math.max(from, Math.round(Number(state.to)) || from));
    return { from, to, total: to - from + 1 };
  };
  const relayout = () => {
    if (!text) return;
    plan = layoutText({ title: text.title, blocks: text.blocks, layout: layoutOf(), measure });
    const was = state.count;
    // A range that covered the whole text keeps covering it when a new layout changes the sheet count.
    const whole = !was || (Number(state.from) <= 1 && Number(state.to) >= Math.min(was, MAX_TEXT_SHEETS));
    state.count = plan.total;
    if (whole) { state.from = 1; state.to = Math.min(plan.total, MAX_TEXT_SHEETS); }
    state.from = Math.min(state.from, state.count);
    state.to = Math.min(Math.max(state.to, state.from), state.count);
    from.max = String(state.count);
    to.max = String(state.count);
    from.value = String(state.from);
    to.value = String(state.to);
  };
  const refresh = () => {
    if (closed || !plan) return;
    const { from: first, to: last, total } = picked();
    const tooMany = total > MAX_TEXT_SHEETS;
    const range = `${total} ${total === 1 ? "sheet" : "sheets"}${state.count > 1 ? `, ${first}${last > first ? `–${last}` : ""} of ${state.count}` : ""}`;
    ui.status.textContent = tooMany ? `Up to ${MAX_TEXT_SHEETS} sheets at a time` : [range, text.note].filter(Boolean).join(" · ");
    ui.print.disabled = busy || tooMany || !state.count;
    ui.preview.innerHTML = textSheetSvg(plan, first - 1, { id: 1, title: text.title, marks: text.marks, measure });
  };
  ui.select("layout", "Layout", TEXT_LAYOUTS.map((l) => ({ value: l.key, label: l.label })), state.layout, (v) => { state.layout = v; relayout(); refresh(); });
  ui.select("paper", "Paper", PAPERS.filter((p) => TEXT_PAPERS.includes(p.key)).map((p) => ({ value: p.key, label: p.label })), state.paper, (v) => { state.paper = v; relayout(); refresh(); });
  const from = ui.number("from", "From sheet", 1, 1, (v) => { state.from = v; refresh(); });
  const to = ui.number("to", "To sheet", 1, 1, (v) => { state.to = v; refresh(); });
  ui.status.textContent = "Reading the text…";
  ui.print.disabled = true;

  const print = async () => {
    if (busy || closed || !plan || !state.count) return false;
    const { from: first, to: last, total } = picked();
    if (total > MAX_TEXT_SHEETS) return false;
    busy = true;
    ui.print.disabled = true;
    try {
      const taken = new Set(sheetsOnBoard(host, boardUid).map((r) => r.id));
      const madeAt = dateNow(ctx.now);
      const pages = [];
      const records = [];
      const paper = PAPERS.find((p) => p.key === plan.layout.paper)?.label || "Letter";
      for (let i = first - 1; i < last; i += 1) {
        const sheet = plan.sheets[i];
        const id = newSheetId(taken, ctx.random);
        taken.add(id);
        pages.push({ svg: textSheetSvg(plan, i, { id, title: text.title, marks: text.marks, measure }), w: sheet.w, h: sheet.h });
        records.push(sheetRecord({
          id, kind: "text", paper: plan.layout.paper, w: sheet.w, h: sheet.h, made: madeAt,
          label: `${paper} text ${i + 1} of ${plan.total}`,
          print: { margin: "narrow", family: TEXT_FAMILY },
          ...textRecordFields(plan, i, { source: text.source, title: text.title, marks: text.marks, measure }),
        }));
      }
      if (closed) return false;
      const res = await ctx.write(records);
      if (!res?.ok) { toast("Couldn't save the print record; nothing was printed"); return false; }
      writePrefs(ctx, "text", { layout: state.layout, paper: state.paper });
      close();
      const printed = await (ctx.print || printFrame)(doc, printHtml(pages, { title: text.title || "Text" }));
      if (!printed) toast("The print dialog could not be opened");
      return printed;
    } catch {
      toast("Couldn't print the text");
      return false;
    } finally {
      busy = false;
    }
  };
  ui.print.addEventListener("click", () => { void print(); });

  const ready = (async () => {
    try { text = await ctx.load(); } catch { text = null; }
    if (closed) return;
    if (!text?.blocks?.length) { ui.status.textContent = "Couldn't read any text to print"; return; }
    relayout();
    refresh();
  })();

  return { el: ui.root, close, print, ready, state, get plan() { return plan; }, refresh, focus() { try { ui.cancel.focus(); } catch { /* stub */ } } };
}
