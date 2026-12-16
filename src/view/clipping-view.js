// Live clipping faces (poster round, P2). A card that refers to a PDF source pin draws the pin's page
// rectangle with pdf.js, with the page's highlights painted on top. A placeholder paints first; the render
// runs in the background budget once the face is on screen. Nothing here writes the graph: reshaping and
// highlighting are handed to the caller.

import { createDocCache } from "../host/doc-cache.js";
import { sharedBgBudget } from "../bg-budget.js";
import { pdfMacroUrl } from "../model/pdf.js";
import {
  CLIP_BUCKET, CLIP_MAX_PX,
  clipRect, clipSelectionBox, clipAspect, highlightShapes, paintKey, paintList, renderPlan, renderStep, reshapeRect,
} from "../model/clipping.js";
import { ANNOT_HEX, pdfAnnotationsOnPage } from "../model/pdf-annot-read.js";
import { clipAnnotations, clipViewBox, inkStrokeWidth } from "../model/clipping-ink.js";
import { markAt as markUnder, markIndexOf } from "../model/mark-ends.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const IMAGE_CAP = 40;
const PARALLEL = 2;
const CLICK_SLOP = 4;
const EDGES = ["left", "right", "top", "bottom"];

const stop = (event) => { event.preventDefault?.(); event.stopPropagation?.(); };

export function createClippings({
  doc = globalThis.document,
  host,
  getLib = () => globalThis.pdfjsLib,
  bg = null,
  onOpen = null,
  onReshape = null,
  onHighlight = null,
  onResult = null,
  onMarks = null,
} = {}) {
  const win = doc?.defaultView || globalThis;
  const budget = () => bg || sharedBgBudget();
  const docs = createDocCache({ cap: 4 });
  const images = new Map(); // key -> { canvas, pageSize }
  const clips = new Set();
  const byFace = new WeakMap(); // face element -> clip, for the arrow-end hit test
  const shown = new Map(); // card uid -> highlight uids its clipping last painted; kept when the face unmounts
  const pages = new Map(); // page title -> { pageUid, shapes, off, clips }
  const queue = [];
  let running = 0;
  let disposed = false;
  const stats = { renders: 0, reused: 0, paints: 0 };

  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };

  const sourceOf = (pdfUid) => {
    try { return host?.blockString?.(pdfUid) || ""; } catch { return ""; }
  };
  const isEncrypted = (url) => /\.enc(?:[?#]|$)/i.test(url);
  // Roam's own file.get decrypts an encrypted upload; without it such a file cannot be drawn here.
  const drawable = (url) => Boolean(url) && (!isEncrypted(url) || (typeof host?.getFile === "function" && host?.canGetFile?.() !== false));

  function supports(spec) {
    // pdf.js may not be loaded yet: the face waits for it, so it must not depend on it here.
    return Boolean(spec) && drawable(pdfMacroUrl(sourceOf(spec.pdfUid)));
  }

  const openDoc = (url) => docs.acquire(url, async () => {
    const lib = getLib();
    let params = { url };
    let encrypted = isEncrypted(url);
    if (!encrypted) { try { encrypted = host?.graphEncrypted?.() === true && /firebasestorage/i.test(url); } catch { encrypted = false; } }
    if (encrypted) {
      const file = await host.getFile(url);
      if (!file) return null;
      params = { data: new Uint8Array(await file.arrayBuffer()) };
    }
    const task = lib.getDocument(params);
    const pdf = task?.promise ? await task.promise : await task;
    return typeof pdf?.getPage === "function" ? pdf : null;
  });

  // ---- highlights -------------------------------------------------------
  const readShapes = (page) => {
    let tree = [];
    try { tree = page.pageUid ? host?.pdfHighlightTree?.(page.pageUid) || [] : []; } catch { tree = []; }
    page.shapes = highlightShapes(tree);
    page.tree = tree;
    page.annots = new Map();
  };
  const annotsOf = (clip) => {
    const page = clip.page;
    if (!page) return { strokes: [], notes: [] };
    const n = clip.spec.page;
    if (!page.annots.has(n)) page.annots.set(n, pdfAnnotationsOnPage(page.tree, n));
    return clipAnnotations(page.annots.get(n), clip.spec.frac);
  };
  // Pen strokes and note markers, above the highlights.
  const paintAnnots = (clip) => {
    const { strokes, notes } = annotsOf(clip);
    const faceWidth = Number(clip.face.clientWidth) || widthOf(clip);
    const width = strokes.length ? inkStrokeWidth({ faceWidth, frac: clip.spec.frac, pageWidth: clip.pageSize?.w }) : 1;
    const key = `${width}|${strokes.map((s) => `${s.uid}:${s.color}:${s.d}`).join("|")}|${notes.map((n) => `${n.uid}:${n.color}:${n.x},${n.y}:${n.title}`).join("|")}`;
    if (key === clip.annotKey) return;
    clip.annotKey = key;
    clip.annots.replaceChildren();
    if (strokes.length) {
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", "pxd-clip__ink");
      svg.setAttribute("viewBox", clipViewBox(clip.spec.frac));
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      for (const stroke of strokes) {
        const path = doc.createElementNS(SVG_NS, "path");
        path.setAttribute("d", stroke.d);
        path.setAttribute("stroke", ANNOT_HEX[stroke.color]);
        path.setAttribute("stroke-width", String(width));
        svg.append(path);
      }
      clip.annots.append(svg);
    }
    for (const note of notes) {
      const pin = el("div", "pxd-clip__pin", clip.annots);
      pin.setAttribute("data-uid", note.uid);
      pin.setAttribute("title", note.title);
      pin.style.background = ANNOT_HEX[note.color];
      pin.style.left = `${note.x * 100}%`;
      pin.style.top = `${note.y * 100}%`;
    }
  };
  const paintMarks = (clip) => {
    if (clip.dead) return;
    paintAnnots(clip);
    const list = paintList(clip.page?.shapes, clip.spec.page, clip.spec.frac);
    clip.list = list;
    shown.set(clip.cardUid, list.map((b) => b.uid));
    const key = paintKey(list);
    if (key === clip.markKey) return;
    clip.markKey = key;
    if (onMarks) { try { onMarks(clip.cardUid); } catch { /* host */ } }
    stats.paints += 1;
    clip.marks.replaceChildren();
    for (const box of list) {
      const node = el("div", `pxd-clip__mark${box.area ? " pxd-clip__mark--area" : ""}`, clip.marks);
      node.setAttribute("data-color", box.color);
      node.setAttribute("data-uid", box.uid);
      node.style.left = `${box.x * 100}%`;
      node.style.top = `${box.y * 100}%`;
      node.style.width = `${box.w * 100}%`;
      node.style.height = `${box.h * 100}%`;
    }
  };
  const leavePage = (clip) => {
    const page = clip.page;
    clip.page = null;
    if (!page) return;
    page.clips.delete(clip);
    if (page.clips.size) return;
    pages.delete(page.title);
    try { page.off?.(); } catch { /* already off */ }
    page.off = null;
  };
  // One watch per PDF page that has a clipping on screen, shared by all of them. The reader's own watch lives
  // only while the reader is open, and a highlight can also change on Roam's PDF page or by sync.
  const joinPage = (clip, cover) => {
    const title = cover?.pageTitle || cover?.title || "";
    const pageUid = cover?.pageUid || "";
    if (!pageUid || !title) return;
    if (clip.page?.title === title) return;
    leavePage(clip);
    let page = pages.get(title);
    if (!page) {
      page = { title, pageUid, shapes: [], tree: [], annots: new Map(), off: null, clips: new Set() };
      pages.set(title, page);
      readShapes(page);
      if (typeof host?.watchPage === "function") {
        try { page.off = host.watchPage(title, () => refreshPage(page.title)); } catch { page.off = null; }
      }
    }
    page.clips.add(clip);
    clip.page = page;
  };
  function refreshPage(title) {
    const page = pages.get(title);
    if (!page || disposed) return;
    readShapes(page);
    for (const clip of page.clips) paintMarks(clip);
  }
  // One cover lookup per PDF in a pass, however many clippings it has.
  const findPage = (clip, seen, fresh = false) => {
    const id = clip.spec.pdfUid;
    let cover = seen.get(id);
    if (cover === undefined) {
      try { cover = host?.pdfCover?.(sourceOf(id), { fresh }) || null; } catch { cover = null; }
      seen.set(id, cover);
    }
    joinPage(clip, cover);
    paintMarks(clip);
  };
  // A highlight just written may be the page's first: look for the page again.
  function refresh(pdfUid = "") {
    retryWaiting();
    const seen = new Map();
    const read = new Set();
    for (const clip of clips) {
      if (pdfUid && clip.spec.pdfUid !== pdfUid) continue;
      if (!clip.shown) continue;
      if (clip.page) {
        if (!read.has(clip.page)) { read.add(clip.page); readShapes(clip.page); }
        paintMarks(clip);
      } else findPage(clip, seen, true);
    }
  }

  // ---- rendering --------------------------------------------------------
  const widthOf = (clip) => {
    let w = 0;
    try { w = Number(clip.face.getBoundingClientRect?.()?.width) || 0; } catch { w = 0; }
    return w || Number(clip.face.clientWidth) || 360;
  };
  const show = (clip, image) => {
    const canvas = clip.canvas;
    canvas.width = image.canvas.width;
    canvas.height = image.canvas.height;
    canvas.getContext?.("2d")?.drawImage?.(image.canvas, 0, 0);
    clip.pageSize = image.pageSize;
    clip.step = image.step;
    clip.face.style.aspectRatio = String(clipAspect(image.pageSize, clip.spec.frac));
    clip.face.classList.add("pxd-clip--drawn");
    paintMarks(clip);
  };
  // Roam loads pdf.js only once a PDF has been shown. Until then the face says so and tries again, a few times
  // on its own and whenever the camera settles or the reader changes; a click opens the reader, which loads it.
  const RETRY_MS = [500, 1000, 2000, 4000, 8000, 16000];
  const libReady = () => typeof getLib()?.getDocument === "function";
  const stopWait = (clip) => {
    if (clip.timer) win.clearTimeout?.(clip.timer);
    clip.timer = 0;
    clip.waiting = false;
  };
  const wait = (clip) => {
    clip.waiting = true;
    clip.note.textContent = `p. ${clip.spec.page} (click to load the PDF)`;
    const ms = RETRY_MS[clip.tries];
    if (ms === undefined || clip.timer || typeof win.setTimeout !== "function") return;
    clip.tries += 1;
    clip.timer = win.setTimeout(() => { clip.timer = 0; if (!clip.dead && clip.shown) schedule(clip); }, ms);
  };
  const retryWaiting = () => {
    if (!libReady()) return;
    for (const clip of clips) {
      if (!clip.waiting || !clip.shown) continue;
      stopWait(clip);
      clip.note.textContent = `p. ${clip.spec.page}`;
      schedule(clip);
    }
  };
  async function draw(clip) {
    if (!libReady()) { wait(clip); return true; }
    stopWait(clip);
    const url = pdfMacroUrl(sourceOf(clip.spec.pdfUid));
    if (!drawable(url)) return false;
    const step = renderStep(widthOf(clip), win.devicePixelRatio || 1);
    if (clip.step >= step) return true;
    const key = `${url}|${clip.spec.page}|${clip.spec.frac.join(",")}|${step}`;
    const hit = images.get(key);
    if (hit) {
      images.delete(key);
      images.set(key, hit);
      stats.reused += 1;
      show(clip, hit);
      return true;
    }
    const lease = await openDoc(url);
    if (!lease) return false;
    try {
      const page = await lease.doc.getPage(clip.spec.page);
      const base = page.getViewport({ scale: 1 });
      const plan = renderPlan(base.width, base.height, clip.spec.frac, step);
      if (!plan || clip.dead) return false;
      const canvas = doc.createElement("canvas");
      canvas.width = plan.w;
      canvas.height = plan.h;
      const ctx = canvas.getContext?.("2d");
      if (!ctx) return false;
      ctx.fillStyle = "#fff";
      ctx.fillRect?.(0, 0, plan.w, plan.h);
      const task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: plan.scale }), transform: [1, 0, 0, 1, -plan.left, -plan.top] });
      if (task?.promise) await task.promise;
      const image = { canvas, pageSize: { w: base.width, h: base.height }, step };
      images.set(key, image);
      while (images.size > IMAGE_CAP) images.delete(images.keys().next().value);
      stats.renders += 1;
      if (!clip.dead) show(clip, image);
      return true;
    } finally {
      lease.release();
    }
  }
  // Poster P3: the clipping as a picture for print, `width` px wide: { href, aspect, marks, strokes, notes,
  // pageWidth } or null when it cannot be drawn. Waits for pdf.js up to `waitMs`. Writes and watches nothing.
  async function renderImage(spec, { width = 1200, waitMs = 0 } = {}) {
    for (let waited = 0; !libReady(); waited += 250) {
      if (disposed || waited >= waitMs) return null;
      await new Promise((resolve) => win.setTimeout(resolve, 250));
    }
    const url = pdfMacroUrl(sourceOf(spec.pdfUid));
    if (disposed || !drawable(url)) return null;
    const lease = await openDoc(url);
    if (!lease) return null;
    try {
      const page = await lease.doc.getPage(spec.page);
      const base = page.getViewport({ scale: 1 });
      const plan = renderPlan(base.width, base.height, spec.frac, Math.min(CLIP_MAX_PX, Math.max(CLIP_BUCKET, Math.round(width))));
      if (!plan) return null;
      const canvas = doc.createElement("canvas");
      canvas.width = plan.w;
      canvas.height = plan.h;
      const ctx = canvas.getContext?.("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#fff";
      ctx.fillRect?.(0, 0, plan.w, plan.h);
      const task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: plan.scale }), transform: [1, 0, 0, 1, -plan.left, -plan.top] });
      if (task?.promise) await task.promise;
      const href = canvas.toDataURL?.("image/jpeg", 0.92) || "";
      if (!href.startsWith("data:")) return null;
      let tree = [];
      try {
        const cover = host?.pdfCover?.(sourceOf(spec.pdfUid)) || null;
        if (cover?.pageUid) tree = host?.pdfHighlightTree?.(cover.pageUid) || [];
      } catch { tree = []; }
      const annots = clipAnnotations(pdfAnnotationsOnPage(tree, spec.page), spec.frac);
      return {
        href,
        aspect: clipAspect({ w: base.width, h: base.height }, spec.frac),
        marks: paintList(highlightShapes(tree), spec.page, spec.frac),
        strokes: annots.strokes,
        notes: annots.notes,
        frac: spec.frac,
        pageWidth: base.width,
      };
    } finally {
      lease.release();
    }
  }

  // Poster P4: one page's size at scale 1 and its text items, for the words under a lifted highlight:
  // { width, height, transform, items } or null. Writes and watches nothing.
  async function pageText(pdfUid, pageNumber, { waitMs = 0 } = {}) {
    for (let waited = 0; !libReady(); waited += 250) {
      if (disposed || waited >= waitMs) return null;
      await new Promise((resolve) => win.setTimeout(resolve, 250));
    }
    const url = pdfMacroUrl(sourceOf(pdfUid));
    if (disposed || !drawable(url)) return null;
    const lease = await openDoc(url);
    if (!lease) return null;
    try {
      const page = await lease.doc.getPage(pageNumber);
      const view = page.getViewport({ scale: 1 });
      let items = [];
      try { items = (await page.getTextContent())?.items || []; } catch { items = []; }
      return { width: view.width, height: view.height, transform: Array.from(view.transform || []), items };
    } finally {
      lease.release();
    }
  }

  async function pageCount(pdfUid, { waitMs = 0 } = {}) {
    for (let waited = 0; !libReady(); waited += 250) {
      if (disposed || waited >= waitMs) return 0;
      await new Promise((resolve) => win.setTimeout(resolve, 250));
    }
    const url = pdfMacroUrl(sourceOf(pdfUid));
    if (disposed || !drawable(url)) return 0;
    const lease = await openDoc(url);
    if (!lease) return 0;
    try { return Number(lease.doc.numPages) || 0; } finally { lease.release(); }
  }

  const pump = () => {
    while (!disposed && running < PARALLEL && queue.length) {
      const clip = queue.shift();
      clip.queued = false;
      if (clip.dead) continue;
      running += 1;
      void draw(clip).then((ok) => {
        if (!ok && !clip.dead && !clip.step) clip.note.textContent = `p. ${clip.spec.page} (cannot draw this PDF)`;
      }, () => {
        if (!clip.dead && !clip.step) clip.note.textContent = `p. ${clip.spec.page} (cannot draw this PDF)`;
      }).finally(() => {
        running -= 1;
        try { onResult?.(); } catch { /* host */ }
        pump();
      });
    }
  };
  let job = null;
  let jobPending = false;
  const schedule = (clip) => {
    if (clip.dead || clip.queued) return;
    clip.queued = true;
    queue.push(clip);
    if (jobPending) return;
    jobPending = true;
    job = budget().run(() => {
      jobPending = false;
      const seen = new Map();
      for (const c of clips) if (c.shown && !c.dead && !c.page) findPage(c, seen);
      pump();
      return true;
    }, { view: true, label: "clippings", quiet: 120 });
  };
  // Zoom settled: draw again any face on screen that now needs more pixels.
  function sharpen() {
    retryWaiting();
    for (const clip of clips) {
      if (clip.shown && clip.step && renderStep(widthOf(clip), win.devicePixelRatio || 1) > clip.step) schedule(clip);
    }
  }

  // ---- selecting text ----------------------------------------------------
  const leaveText = (clip) => {
    clip.textOn = false;
    clip.picked = null;
    clip.face.classList.remove("pxd-clip--text");
    clip.text.replaceChildren();
    clip.markBtn.hidden = true;
    clip.textBtn.setAttribute("aria-pressed", "false");
  };
  async function enterText(clip) {
    if (clip.textOn) { leaveText(clip); return; }
    clip.textOn = true;
    clip.textBtn.setAttribute("aria-pressed", "true");
    clip.face.classList.add("pxd-clip--text");
    const url = pdfMacroUrl(sourceOf(clip.spec.pdfUid));
    const lease = drawable(url) ? await openDoc(url) : null;
    if (!lease) { leaveText(clip); return; }
    try {
      const page = await lease.doc.getPage(clip.spec.page);
      const view = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      if (clip.dead || !clip.textOn) return;
      clip.pageSize = { w: view.width, h: view.height };
      const frac = clipRect(clip.spec.frac);
      const height = Number(clip.face.clientHeight) || 0;
      const width = Number(clip.face.clientWidth) || 0;
      clip.text.replaceChildren();
      for (const item of content?.items || []) {
        const str = String(item?.str || "");
        if (!str.trim()) continue;
        const [px, py] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
        const h = Number(item.height) || Math.hypot(item.transform[2], item.transform[3]);
        const box = { x: px / view.width, y: (py - h) / view.height, w: Number(item.width) / view.width, h: (h * 1.2) / view.height };
        if (box.x + box.w < frac.x || box.x > frac.x + frac.w || box.y + box.h < frac.y || box.y > frac.y + frac.h) continue;
        const span = el("span", "pxd-clip__span", clip.text);
        span.textContent = str;
        span.style.left = `${((box.x - frac.x) / frac.w) * 100}%`;
        span.style.top = `${((box.y - frac.y) / frac.h) * 100}%`;
        if (height) span.style.fontSize = `${(box.h / frac.h) * height * 0.82}px`;
        const want = (box.w / frac.w) * width;
        const has = Number(span.scrollWidth) || 0;
        if (want > 0 && has > 0) span.style.transform = `scaleX(${want / has})`;
      }
    } finally {
      lease.release();
    }
  }
  const readSelection = (clip) => {
    const sel = doc.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { clip.markBtn.hidden = true; clip.picked = null; return; }
    const range = sel.getRangeAt(0);
    if (!clip.text.contains(range.commonAncestorContainer)) return;
    const face = clip.face.getBoundingClientRect();
    if (!(face.width > 0 && face.height > 0)) return;
    const rects = [...range.getClientRects()].map((r) => ({
      x: (r.left - face.left) / face.width, y: (r.top - face.top) / face.height, w: r.width / face.width, h: r.height / face.height,
    }));
    const bbox = clipSelectionBox(rects, clip.spec.frac, clip.pageSize);
    clip.picked = bbox ? { bbox, text: String(sel.toString()).replace(/\s+/g, " ").trim(), pageSize: clip.pageSize } : null;
    clip.markBtn.hidden = !clip.picked;
  };

  // ---- resizing the rectangle --------------------------------------------
  const startReshape = (clip, edge, event) => {
    stop(event);
    const box = clip.face.getBoundingClientRect();
    const frac = clip.spec.frac.slice();
    const x0 = Number(event.clientX);
    const y0 = Number(event.clientY);
    let next = null;
    const move = (e) => {
      stop(e);
      const delta = edge === "left" || edge === "right"
        ? ((Number(e.clientX) - x0) / box.width) * frac[2]
        : ((Number(e.clientY) - y0) / box.height) * frac[3];
      next = reshapeRect(frac, edge, delta);
      clip.ghost.hidden = false;
      clip.ghost.style.left = `${((next[0] - frac[0]) / frac[2]) * 100}%`;
      clip.ghost.style.top = `${((next[1] - frac[1]) / frac[3]) * 100}%`;
      clip.ghost.style.width = `${(next[2] / frac[2]) * 100}%`;
      clip.ghost.style.height = `${(next[3] / frac[3]) * 100}%`;
    };
    const end = (e) => {
      clip.drag?.();
      if (e?.type !== "pointerup" || !next || next.join() === frac.join()) return;
      const scaleX = box.width ? clip.face.clientWidth / box.width : 1;
      try {
        onReshape?.({
          cardUid: clip.cardUid, pinUid: clip.pinUid, spec: clip.spec, frac: next,
          // the face's world-unit size before and after, so the card can follow the new rectangle
          face: { w: box.width * scaleX, h: box.height * scaleX }, pageSize: clip.pageSize,
        });
      } catch { /* host */ }
    };
    const key = (e) => { if (e.key === "Escape") { stop(e); clip.drag?.(); } };
    clip.drag = () => {
      clip.drag = null;
      clip.ghost.hidden = true;
      win.removeEventListener?.("pointermove", move, true);
      win.removeEventListener?.("pointerup", end, true);
      win.removeEventListener?.("pointercancel", end, true);
      win.removeEventListener?.("keydown", key, true);
    };
    win.addEventListener?.("pointermove", move, true);
    win.addEventListener?.("pointerup", end, true);
    win.addEventListener?.("pointercancel", end, true);
    win.addEventListener?.("keydown", key, true);
  };

  function mount(parent, { cardUid, pinUid, spec }) {
    const face = el("div", "pxd-clip", parent);
    face.setAttribute("data-pin", pinUid);
    face.setAttribute("data-page", String(spec.page));
    face.setAttribute("aria-label", spec.caption ? `Clipping, page ${spec.page}: ${spec.caption}` : `Clipping, page ${spec.page}`);
    face.style.aspectRatio = String(clipAspect(null, spec.frac));
    const note = el("div", "pxd-clip__note", face);
    note.textContent = `p. ${spec.page}`;
    const canvas = el("canvas", "pxd-clip__page", face);
    const marks = el("div", "pxd-clip__marks", face);
    const annots = el("div", "pxd-clip__annots", face);
    const text = el("div", "pxd-clip__text", face);
    const ghost = el("div", "pxd-clip__ghost", face);
    ghost.hidden = true;
    const bar = el("div", "pxd-clip__bar pxd-chrome", face);
    const button = (label, title) => {
      const node = el("button", "pxd-clip__btn", bar);
      node.type = "button";
      node.textContent = label;
      node.setAttribute("aria-label", title);
      for (const type of ["pointerdown", "mousedown", "dblclick"]) node.addEventListener(type, (e) => e.stopPropagation());
      return node;
    };
    const textBtn = button("Select text", "Select text on this clipping");
    textBtn.setAttribute("aria-pressed", "false");
    const markBtn = button("Highlight", "Highlight the selected text in the PDF");
    markBtn.hidden = true;
    const clip = {
      cardUid, pinUid, spec, face, canvas, marks, annots, text, ghost, note, textBtn, markBtn,
      page: null, list: null, markKey: "", annotKey: "", waiting: false, tries: 0, timer: 0, step: 0, shown: false, queued: false, dead: false, textOn: false, picked: null, pageSize: null, drag: null,
    };
    for (const edge of EDGES) {
      const handle = el("div", `pxd-clip__handle pxd-clip__handle--${edge}`, face);
      handle.setAttribute("aria-hidden", "true");
      handle.addEventListener("pointerdown", (event) => { if ((event.button ?? 0) === 0) startReshape(clip, edge, event); });
      for (const type of ["mousedown", "click", "dblclick"]) handle.addEventListener(type, (e) => e.stopPropagation());
    }
    textBtn.addEventListener("click", (event) => { stop(event); void enterText(clip).catch(() => leaveText(clip)); });
    markBtn.addEventListener("click", (event) => {
      stop(event);
      const picked = clip.picked;
      if (!picked) return;
      leaveText(clip);
      try { doc.getSelection?.()?.removeAllRanges?.(); } catch { /* stub */ }
      try { onHighlight?.({ cardUid: clip.cardUid, pinUid: clip.pinUid, spec: clip.spec, ...picked }); } catch { /* host */ }
    });
    // In text mode the pointer belongs to the text; otherwise the card keeps it (select, move).
    for (const type of ["pointerdown", "mousedown", "dblclick"]) {
      text.addEventListener(type, (event) => { if (clip.textOn) event.stopPropagation(); });
    }
    text.addEventListener("mouseup", () => readSelection(clip));
    face.addEventListener("keydown", (event) => { if (event.key === "Escape" && clip.textOn) { stop(event); leaveText(clip); } });
    let down = null;
    face.addEventListener("pointerdown", (event) => {
      down = (event.button ?? 0) === 0 && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !clip.textOn
        ? { x: Number(event.clientX), y: Number(event.clientY) } : null;
    });
    face.addEventListener("click", (event) => {
      const from = down;
      down = null;
      if (!from || event.target?.closest?.(".pxd-clip__bar, .pxd-clip__handle")) return;
      if (Math.hypot(Number(event.clientX) - from.x, Number(event.clientY) - from.y) > CLICK_SLOP) return;
      stop(event);
      try { onOpen?.(clip.pinUid, event, clip.cardUid); } catch { /* host */ }
    });
    clips.add(clip);
    byFace.set(face, clip);
    const IO = win.IntersectionObserver;
    let observer = null;
    if (typeof IO === "function") {
      try {
        observer = new IO((entries) => {
          const on = entries.some((e) => e.isIntersecting);
          clip.shown = on;
          if (on) schedule(clip);
        }, { rootMargin: "120px" });
        observer.observe(face);
      } catch { observer = null; }
    }
    if (!observer) { clip.shown = true; schedule(clip); }
    return {
      el: face,
      destroy() {
        if (clip.dead) return;
        clip.dead = true;
        clip.drag?.();
        stopWait(clip);
        try { observer?.disconnect(); } catch { /* gone */ }
        leavePage(clip);
        clips.delete(clip);
        face.remove?.();
      },
    };
  }

  // Margin notes BE: the highlight under a client point on a face (the marks take no pointer events), or "".
  function markAt(face, clientX, clientY) {
    const clip = face ? byFace.get(face) : null;
    if (!clip || clip.dead || !clip.list?.length) return "";
    let r = null;
    try { r = face.getBoundingClientRect?.(); } catch { r = null; }
    if (!r || !(r.width > 0) || !(r.height > 0)) return "";
    return markUnder(clip.list, (Number(clientX) - r.left) / r.width, (Number(clientY) - r.top) / r.height);
  }
  // highlight uid -> [clipping card uids] for every clipping that has painted its highlights, also one whose face has
  // unmounted since (a card scrolled out of a big board keeps its links). Reads nothing.
  function markIndex() {
    return markIndexOf([...shown].map(([cardUid, uids]) => ({ cardUid, uids })));
  }

  return {
    supports,
    markAt,
    markIndex,
    renderImage,
    pageCount,
    pageText,
    mount,
    refresh,
    refreshPage,
    sharpen,
    stats: () => ({ ...stats, clips: clips.size, pages: pages.size }),
    dispose() {
      disposed = true;
      job?.();
      job = null;
      jobPending = false;
      queue.length = 0;
      for (const clip of [...clips]) { clip.dead = true; clip.drag?.(); stopWait(clip); leavePage(clip); }
      clips.clear();
      shown.clear();
      images.clear();
      docs.clear();
    },
  };
}
