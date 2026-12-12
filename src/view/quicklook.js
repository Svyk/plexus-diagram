// Quick Look: a read-only, centered preview of one card (Space / context menu). Everything Roam-rendered
// goes through host.renderString and is unmounted on close; the overlay swallows pointer, wheel and key
// events so the board underneath never reacts.

import { boardPreview } from "../model/board.js";
import { pictureOf, pictureResolver } from "../model/board-pictures.js";
import { isEncryptedUploadUrl } from "../model/library.js";
import { quickLookTitle, startPage } from "../model/card-face.js";
import { isDiagramString } from "../model/query-fold.js";
import { isDrawingString } from "../model/drawing-card.js";
import { parseBoardTitle, UNTITLED_BOARD } from "../model/schema.js";
import {
  KEY_ZOOM_STEP,
  canPan,
  fitScale,
  fitView,
  panBy,
  pictureTransform,
  resizeView,
  toggleFitActual,
  wheelZoomFactor,
  zoomAt,
} from "../model/picture-view.js";
import { flipStep } from "./pdf-flip.js";
import { minimapSvg } from "./minimap-svg.js";
import { detectPdfjs, firstPageAllowed } from "./pdf-first-page.js";

const DEPTH = 3;
const LIMIT = 24;
const STOP_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "keydown", "keyup", "contextmenu"];
const NAV_KEYS = new Set([" ", "Spacebar", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
const isSwallowedOverlayKey = (event) => {
  const key = String(event?.key || "");
  if (NAV_KEYS.has(key)) return true;
  if ((event?.metaKey || event?.ctrlKey) && !event?.altKey && key.toLowerCase() === "z") return true;
  if (event?.shiftKey && !event?.metaKey && !event?.ctrlKey && !event?.altKey && key === "F10") return true;
  return false;
};

// A text field (input, textarea, select, content-editable) the event came from, outside `container`.
export const isOutsideTextField = (event, container) => {
  const target = event?.target;
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toLowerCase();
  const text = tag === "input" || tag === "textarea" || tag === "select" || Boolean(target.isContentEditable)
    || (typeof target.getAttribute === "function" && target.getAttribute("contenteditable") === "true");
  if (!text) return false;
  return !(container && typeof container.contains === "function" && container.contains(target));
};

// Scrolls `area` for a nav key and says whether the key was a scroll key it handled. Up/Down 40 px, Page keys and
// Space 90% of the height (Shift+Space up), Home/End to the ends. Clamped like a browser would.
export function scrollOverlayArea(area, event) {
  const key = String(event?.key || "");
  const height = Number(area?.clientHeight) || 0;
  const max = Math.max(0, (Number(area?.scrollHeight) || 0) - height);
  const top = Number(area.scrollTop) || 0;
  const page = Math.round(height * 0.9);
  let next = null;
  if (key === "ArrowUp") next = top - 40;
  else if (key === "ArrowDown") next = top + 40;
  else if (key === "PageUp") next = top - page;
  else if (key === "PageDown") next = top + page;
  else if (key === " " || key === "Spacebar") next = top + (event.shiftKey ? -page : page);
  else if (key === "Home") next = 0;
  else if (key === "End") next = max;
  if (next === null) return false;
  area.scrollTop = Math.min(max, Math.max(0, next));
  return true;
}

const childUid = (c) => c?.[":block/uid"] ?? c?.uid ?? "";
const childString = (c) => c?.[":block/string"] ?? c?.string ?? "";
const childKids = (c) => c?.[":block/children"] ?? c?.children ?? [];

const hasClass = (el, cls) => Boolean(el?.classList?.contains?.(cls) || String(el?.className || "").split(/\s+/).includes(cls));

// True while a Roam Blueprint overlay (lightbox, dialog, alert) covers the board from outside `.pxd-root`.
export function hasOpenRoamOverlay(doc) {
  const container = doc?.body || doc;
  if (typeof container?.querySelectorAll !== "function") return false;
  const nodes = container.querySelectorAll(".bp3-overlay.bp3-overlay-open, .bp3-overlay-backdrop, .bp3-dialog, .bp3-alert");
  for (const el of nodes || []) {
    if (!el || el.closest?.(".pxd-root")) continue;
    if (hasClass(el, "bp3-toast-container") || el.closest?.(".bp3-toast-container")) continue;
    if (el.hidden || el.style?.display === "none") continue;
    const hostOverlay = el.closest?.(".bp3-overlay");
    if (hostOverlay && (hostOverlay.hidden || hostOverlay.style?.display === "none" || !hasClass(hostOverlay, "bp3-overlay-open"))) continue;
    if (hasClass(el, "bp3-overlay") && !el.querySelector?.(".bp3-overlay-backdrop, .bp3-dialog, .bp3-alert")) continue;
    return true;
  }
  return false;
}

// A PDF card previews its own page: pdf.js draws the card's current page to the Quick Look width, with a themed
// page pill (‹ N / M ›, arrow keys). Roam's reader (white toolbar, last page it showed, sideways scrollbar) is
// only the fallback for files pdf.js cannot open here (.enc uploads, no pdf.js).
export function createQuickLook({ doc = globalThis.document, root, host, timers, on = {}, win = doc?.defaultView || null, pdfLib = null } = {}) {
  let node = null;
  let pdfOff = null;
  let imageOff = null;
  let roots = [];
  let current = null;
  let prevFocus = null;
  let cancelPending = null;
  let disposed = false;
  const offs = [];

  const focusEl = (target) => {
    if (!target || typeof target.focus !== "function") return;
    try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch { /* stub */ } }
  };

  const keepFocusInside = () => {
    if (!node) return;
    const active = doc?.activeElement;
    if (!active || !node.contains(active) || active.disabled) focusEl(node);
  };

  const el = (tag, cls, parent, text) => {
    const n = doc.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    parent?.append(n);
    return n;
  };

  const renderRoot = (parent, string, cls) => {
    const n = el("div", cls, parent);
    roots.push(n);
    if (!string) return n;
    // R8 Q1-c: Roam's renderString throws on a diagram macro ("Failed to render"); a board shows its name.
    if (isDiagramString(string)) {
      n.textContent = parseBoardTitle(string) || UNTITLED_BOARD;
      return n;
    }
    // R9 F2: a drawing macro would start Roam's and roam-plexus's renderers inside the preview; it shows its name.
    if (isDrawingString(string)) {
      n.textContent = string.trim().replace(/^\{\{(\[\[)?excalidraw(\]\])?\}\}/, "").trim() || "Drawing";
      return n;
    }
    try {
      if (host?.renderString) host.renderString(n, string);
      else n.textContent = string;
    } catch {
      n.textContent = string;
    }
    return n;
  };

  const renderBlocks = (parent, blocks, depth, budget) => {
    for (const b of blocks || []) {
      if (budget.n >= LIMIT * 4) return;
      budget.n += 1;
      const row = el("div", "pxd-ql__block", parent);
      renderRoot(row, childString(b), "pxd-rs pxd-ql__text");
      const kids = childKids(b);
      if (kids.length && depth < DEPTH) renderBlocks(el("div", "pxd-ql__children", row), kids, depth + 1, budget);
    }
  };

  const unmountRoots = () => {
    for (const n of roots) { try { host?.unmount?.(n); } catch { /* not a roam root */ } }
    roots = [];
  };

  const close = () => {
    if (!node) return false;
    const restore = prevFocus;
    prevFocus = null;
    const activeInside = Boolean(doc?.activeElement && node.contains(doc.activeElement));
    try { pdfOff?.(); } catch { /* already closed */ }
    pdfOff = null;
    try { imageOff?.(); } catch { /* already closed */ }
    imageOff = null;
    cancelPending?.();
    cancelPending = null;
    unmountRoots();
    node.remove();
    node = null;
    current = null;
    offs.splice(0).forEach((off) => off());
    if (restore && restore !== doc?.body && (!doc?.contains || doc.contains(restore))) {
      focusEl(restore);
    } else if (activeInside) {
      try { doc?.activeElement?.blur?.(); } catch { /* stub */ }
    }
    on.close?.();
    return true;
  };

  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    offs.push(() => target.removeEventListener(type, fn, opts));
  };

  const engine = () => {
    if (pdfLib && typeof pdfLib.getDocument === "function") return pdfLib;
    const found = detectPdfjs(win);
    return found?.workerReady ? found.lib : null;
  };
  // Returns true when the pdf.js preview took the body.
  // `onFail` runs when the document cannot be loaded: the caller swaps in Roam's reader.
  const fillPdf = (body, item, onFail) => {
    let spec = null;
    try { spec = on.pdfOf?.(item) || null; } catch { spec = null; }
    const url = typeof spec?.url === "string" ? spec.url : "";
    const lib = engine();
    if (!lib || !firstPageAllowed(url)) return false;
    node.classList.add("pxd-quicklook--pdf");
    const stage = el("div", "pxd-ql__pdf", body);
    const canvas = el("canvas", "pxd-ql__canvas", stage);
    const pill = el("div", "pxd-ql__pill", node);
    pill.setAttribute("role", "toolbar");
    pill.setAttribute("aria-label", "Pages");
    const prev = el("button", "pxd-ql__step", pill, "‹");
    prev.type = "button";
    prev.setAttribute("aria-label", "Previous page");
    const pages = el("span", "pxd-ql__pages", pill, "");
    const next = el("button", "pxd-ql__step", pill, "›");
    next.type = "button";
    next.setAttribute("aria-label", "Next page");
    let pdf = null;
    let task = null;
    let render = null;
    let page = startPage(spec?.page, 0);
    let total = 0;
    let seq = 0;
    let live = true;
    const paint = () => {
      pages.textContent = total ? `${page} / ${total}` : "";
      prev.disabled = page <= 1;
      next.disabled = !total || page >= total;
      pill.classList.toggle("pxd-ql__pill--single", total <= 1);
    };
    const draw = async () => {
      const mine = ++seq;
      if (!pdf) return;
      let proxy = null;
      try { proxy = await pdf.getPage(page); } catch { return; }
      if (!live || mine !== seq || !proxy) return;
      let base = null;
      try { base = proxy.getViewport({ scale: 1 }); } catch { return; }
      const width = Number(stage.clientWidth) || 600;
      const dpr = Number(win?.devicePixelRatio) || 1;
      const scale = width / (Number(base?.width) || width);
      let view = null;
      try { view = proxy.getViewport({ scale: scale * dpr }); } catch { return; }
      canvas.width = Math.max(1, Math.round(view.width));
      canvas.height = Math.max(1, Math.round(view.height));
      canvas.style.width = `${Math.round(view.width / dpr)}px`;
      canvas.style.height = `${Math.round(view.height / dpr)}px`;
      try { render?.cancel?.(); } catch { /* done */ }
      try { render = proxy.render({ canvasContext: canvas.getContext("2d"), viewport: view }); } catch { return; }
      try { await (render?.promise || render); } catch { /* cancelled */ }
      if (mine === seq) stage.scrollTop = 0;
    };
    const step = (delta) => {
      const to = flipStep(page, total || 1, delta);
      if (to === page) return false;
      page = to;
      paint();
      void draw();
      return true;
    };
    for (const [button, delta] of [[prev, -1], [next, 1]]) {
      button.addEventListener("click", (event) => { event.stopPropagation(); step(delta); });
    }
    const onKey = (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (isOutsideTextField(event, node)) return;
      if (step(event.key === "ArrowLeft" ? -1 : 1)) { event.preventDefault?.(); event.stopPropagation?.(); }
    };
    const keyTarget = win || doc;
    keyTarget.addEventListener("keydown", onKey, true);
    pdfOff = () => {
      live = false;
      keyTarget.removeEventListener("keydown", onKey, true);
      try { render?.cancel?.(); } catch { /* done */ }
      try { task?.destroy?.(); } catch { /* done */ }
      try { pdf?.destroy?.(); } catch { /* done */ }
      render = null;
      task = null;
      pdf = null;
    };
    paint();
    (async () => {
      try { task = lib.getDocument({ url }); } catch { task = null; }
      let got = null;
      if (task) {
        try { got = await (task.promise || task); } catch { got = null; }
      }
      if (!live) return;
      if (!got) {
        try { pdfOff?.(); } catch { /* already closed */ }
        pdfOff = null;
        stage.remove();
        pill.remove();
        node?.classList.remove("pxd-quicklook--pdf");
        onFail?.();
        return;
      }
      pdf = got;
      total = Number(got.numPages) || 1;
      page = startPage(spec?.page, total);
      paint();
      await draw();
    })().catch(() => {});
    return true;
  };

  const fillImage = (body, item, pic, headEls) => {
    const { head, titleEl, dimsEl } = headEls;
    let refsEl = headEls.refsEl;
    let rawList = [];
    try { rawList = on.pictures?.() || []; } catch { rawList = []; }
    let list = Array.isArray(rawList) ? rawList.filter((p) => p && typeof p.url === "string" && p.url) : [];
    let index = list.findIndex((p) => p.uid === pic.uid);
    if (index < 0) {
      list = [pic];
      index = 0;
    }
    node.classList.add("pxd-quicklook--image");
    const stage = el("div", "pxd-ql__image", body);
    const foot = el("div", "pxd-ql__foot", node);
    foot.hidden = true;
    foot.setAttribute("hidden", "");

    let pill = null;
    let prev = null;
    let next = null;
    let pages = null;
    if (list.length > 1) {
      pill = doc.createElement("div");
      pill.className = "pxd-ql__pill";
      pill.setAttribute("role", "toolbar");
      pill.setAttribute("aria-label", "Pictures");
      prev = el("button", "pxd-ql__step", pill, "‹");
      prev.type = "button";
      prev.setAttribute("aria-label", "Previous picture");
      pages = el("span", "pxd-ql__pages", pill, "");
      next = el("button", "pxd-ql__step", pill, "›");
      next.type = "button";
      next.setAttribute("aria-label", "Next picture");
    }

    let live = true;
    let seq = 0;
    let objectUrl = null;
    let loadedBlob = null;
    let imgEl = null;
    let imgSize = null;
    let viewState = null;
    let drag = null;
    const viewOffs = [];
    const imgOffs = [];
    const footOffs = [];
    const dragOffs = [];

    const clearList = (arr) => arr.splice(0).forEach((off) => off());
    const track = (arr, target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      arr.push(() => target.removeEventListener(type, fn, opts));
    };
    const urlApi = () => win?.URL || globalThis.URL;
    const navApi = () => win?.navigator || globalThis.navigator;
    const revokeObjectUrl = () => {
      if (!objectUrl) return;
      try { urlApi()?.revokeObjectURL?.(objectUrl); } catch { /* gone */ }
      objectUrl = null;
    };
    const endDrag = () => {
      drag = null;
      stage.classList.remove("pxd-ql__image--dragging");
      clearList(dragOffs);
    };
    const stageSize = () => {
      const r = stage.getBoundingClientRect?.();
      const w = Number(r?.width) || Number(stage.clientWidth) || Math.round((Number(root?.clientWidth) || 800) * 0.9);
      const h = Number(r?.height) || Number(stage.clientHeight) || Math.round((Number(root?.clientHeight) || 600) * 0.9);
      return { width: Math.max(1, w), height: Math.max(1, h) };
    };
    const stagePoint = (event) => {
      const r = stage.getBoundingClientRect?.() || { left: 0, top: 0 };
      const sz = stageSize();
      const cx = Number(event?.clientX);
      const cy = Number(event?.clientY);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return { x: sz.width / 2, y: sz.height / 2 };
      return { x: cx - (Number(r.left) || 0), y: cy - (Number(r.top) || 0) };
    };
    const applyTransform = () => {
      if (!imgEl || !viewState || !imgSize) return;
      imgEl.style.transform = pictureTransform(viewState);
      stage.classList.toggle("pxd-ql__image--pan", canPan(viewState, imgSize, stageSize()));
    };
    const paintPill = () => {
      if (!pill) return;
      pages.textContent = `${index + 1} / ${list.length}`;
      prev.disabled = index <= 0;
      next.disabled = index >= list.length - 1;
    };
    const updateRefs = (entry) => {
      const targetItem = entry.uid === item.uid ? item : on.itemOf?.(entry.uid) || null;
      let refs = null;
      if (targetItem) {
        try { refs = on.getRefCount?.(targetItem); } catch { refs = null; }
      }
      if (typeof refs === "number" && refs > 0) {
        if (!refsEl) refsEl = el("span", "pxd-ql__refs", head, String(refs));
        else refsEl.textContent = String(refs);
      } else if (refsEl) {
        refsEl.remove();
        refsEl = null;
      }
    };
    const copyText = async (text, toastMsg) => {
      const clip = navApi()?.clipboard;
      if (typeof clip?.writeText !== "function") return false;
      try {
        await clip.writeText(text);
        on.toast?.(toastMsg);
        return true;
      } catch {
        return false;
      }
    };
    const canvasToPng = (canvas) => new Promise((resolve, reject) => {
      if (typeof canvas?.toBlob !== "function") { reject(new Error("no toBlob")); return; }
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("toBlob failed"))), "image/png");
    });
    const toPngBlob = async (blob) => {
      if (String(blob?.type || "").toLowerCase() === "image/png") return blob;
      const decode = win?.createImageBitmap || globalThis.createImageBitmap;
      if (typeof decode === "function") {
        let bmp = null;
        try {
          bmp = await decode(blob);
          const w = Number(bmp?.width) || 0;
          const h = Number(bmp?.height) || 0;
          if (w > 0 && h > 0) {
            const canvas = doc.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("no 2d context");
            ctx.drawImage(bmp, 0, 0);
            return await canvasToPng(canvas);
          }
        } catch {
          // createImageBitmap rejects image/svg+xml in Chromium/Electron; fall through to the rendered <img>.
        } finally {
          try { bmp?.close?.(); } catch { /* done */ }
        }
      }
      if (imgEl) {
        const w = Number(imgEl.naturalWidth) || imgSize?.width || 0;
        const h = Number(imgEl.naturalHeight) || imgSize?.height || 0;
        if (w > 0 && h > 0) {
          const canvas = doc.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("no 2d context");
          ctx.drawImage(imgEl, 0, 0, w, h);
          return await canvasToPng(canvas);
        }
      }
      throw new Error("cannot decode image");
    };
    const copyImage = async (url, cachedBlob) => {
      try {
        const clip = navApi()?.clipboard;
        const Item = win?.ClipboardItem || globalThis.ClipboardItem;
        if (typeof clip?.write !== "function" || typeof Item !== "function") {
          throw new Error("no image clipboard");
        }
        let blob = null;
        if (isEncryptedUploadUrl(url)) {
          blob = cachedBlob || (typeof host?.getFile === "function" ? await host.getFile(url) : null);
        } else {
          const fetchFn = win?.fetch || globalThis.fetch;
          if (typeof fetchFn === "function") {
            try {
              const res = await fetchFn(url, { mode: "cors" });
              if (res?.ok) blob = await res.blob();
            } catch {
              blob = null;
            }
          }
          if (!blob && typeof on.proxyImage === "function") {
            blob = await on.proxyImage(url);
          }
          if (!blob && typeof fetchFn !== "function") throw new Error("no fetch");
        }
        if (!blob) throw new Error("no bytes");
        const png = await toPngBlob(blob);
        await clip.write([new Item({ "image/png": png })]);
        on.toast?.("Copied image");
        return true;
      } catch {
        on.toast?.("Could not copy this picture");
        return false;
      }
    };
    const renderFoot = (entry, record) => {
      clearList(footOffs);
      foot.replaceChildren();
      const okRecord = record && typeof record === "object" && !record.failed ? record : null;
      const rawPalette = Array.isArray(okRecord?.palette) ? okRecord.palette : [];
      const hexes = [];
      for (const p of rawPalette) {
        const hex = typeof p === "string" ? p.trim() : typeof p?.hex === "string" ? p.hex.trim() : "";
        if (hex && !hexes.includes(hex)) hexes.push(hex);
        if (hexes.length >= 5) break;
      }
      if (hexes.length) {
        const wrap = el("div", "pxd-ql__swatches", foot);
        for (const hex of hexes) {
          const sw = el("button", "pxd-ql__swatch", wrap);
          sw.type = "button";
          sw.style.background = hex;
          sw.setAttribute("data-hex", hex);
          sw.setAttribute("title", hex);
          sw.setAttribute("aria-label", `Copy ${hex}`);
          track(footOffs, sw, "click", (event) => {
            event.stopPropagation?.();
            void copyText(hex, `Copied ${hex}`);
          });
        }
      }
      const actions = el("div", "pxd-ql__actions", foot);
      const text = typeof okRecord?.text === "string" && okRecord.text.trim() ? okRecord.text : "";
      if (text) {
        const textBtn = el("button", "pxd-btn pxd-ql__copy-text", actions, "Copy text");
        textBtn.type = "button";
        track(footOffs, textBtn, "click", (event) => {
          event.stopPropagation?.();
          void copyText(text, "Copied text");
        });
      }
      if (typeof on.moreLike === "function" && !record?.failed) {
        const likeBtn = el("button", "pxd-btn pxd-ql__more-like", actions, "More like this");
        likeBtn.type = "button";
        track(footOffs, likeBtn, "click", (event) => {
          event.stopPropagation?.();
          close();
          on.moreLike(entry);
        });
      }
      const imgBtn = el("button", "pxd-btn pxd-ql__copy-image", actions, "Copy image");
      imgBtn.type = "button";
      track(footOffs, imgBtn, "click", (event) => {
        event.stopPropagation?.();
        void copyImage(entry.url, entry.url === list[index]?.url ? loadedBlob : null);
      });
      if (pill) foot.append(pill);
      const hasContent = foot.childElementCount > 0;
      foot.hidden = !hasContent;
      if (hasContent) foot.removeAttribute("hidden");
      else foot.setAttribute("hidden", "");
      keepFocusInside();
    };
    let fitted = true;
    let inFallback = false;
    let fallbackBox = null;
    const isFitted = (state, img, stg) => Boolean(state && img && Math.abs(state.scale - fitScale(img, stg)) < 1e-4);
    const clearFallback = () => {
      inFallback = false;
      if (fallbackBox) {
        unmountRoots();
        fallbackBox.remove();
        fallbackBox = null;
      }
      stage.hidden = false;
      stage.removeAttribute("hidden");
    };
    const itemForEntry = (entry) => (entry.uid === item.uid ? item : on.itemOf?.(entry.uid))
      || { uid: entry.uid, kind: "image", type: "card", string: `![${entry.name}](${entry.url})`, content: [], target: { kind: "self", uid: entry.uid } };
    const fallback = (entry) => {
      if (!live) return;
      inFallback = true;
      const targetItem = itemForEntry(entry);
      if (list.length <= 1) {
        try { imageOff?.(); } catch { /* already closed */ }
        imageOff = null;
        stage.remove();
        foot.remove();
        pill?.remove();
        dimsEl?.remove();
        node?.classList.remove("pxd-quicklook--image");
        if (node) {
          current = targetItem;
          fillRoam(body, targetItem);
        }
        return;
      }
      endDrag();
      clearList(imgOffs);
      clearList(footOffs);
      revokeObjectUrl();
      loadedBlob = null;
      imgEl = null;
      imgSize = null;
      viewState = null;
      stage.classList.remove("pxd-ql__image--pan");
      stage.replaceChildren();
      stage.hidden = true;
      stage.setAttribute("hidden", "");
      dimsEl.textContent = "";
      dimsEl.hidden = true;
      dimsEl.setAttribute("hidden", "");
      unmountRoots();
      fallbackBox?.remove();
      fallbackBox = el("div", "pxd-ql__fallback", body);
      foot.replaceChildren();
      if (pill) {
        foot.append(pill);
        foot.hidden = false;
        foot.removeAttribute("hidden");
      } else {
        foot.hidden = true;
        foot.setAttribute("hidden", "");
      }
      keepFocusInside();
      if (node) {
        current = targetItem;
        fillRoam(fallbackBox, targetItem);
      }
    };
    const show = (nextIndex) => {
      index = nextIndex;
      const mine = ++seq;
      const entry = list[index];
      current = itemForEntry(entry);
      clearFallback();
      endDrag();
      clearList(imgOffs);
      revokeObjectUrl();
      loadedBlob = null;
      imgEl = null;
      imgSize = null;
      viewState = null;
      fitted = true;
      stage.classList.remove("pxd-ql__image--pan");
      stage.replaceChildren();
      titleEl.textContent = entry.name || "Image";
      dimsEl.textContent = "";
      dimsEl.hidden = true;
      dimsEl.setAttribute("hidden", "");
      updateRefs(entry);
      paintPill();
      renderFoot(entry, null);
      if (typeof on.imageInfo === "function") {
        Promise.resolve()
          .then(() => on.imageInfo(entry.url))
          .then((rec) => {
            if (!live || mine !== seq || inFallback) return;
            if (rec) renderFoot(entry, rec);
          })
          .catch(() => {});
      }
      const mountImg = (src) => {
        if (!live || mine !== seq) return;
        const img = doc.createElement("img");
        img.className = "pxd-ql__img";
        img.alt = entry.name || "";
        img.draggable = false;
        img.style.visibility = "hidden";
        imgEl = img;
        const onLoad = () => {
          if (!live || mine !== seq) return;
          const nw = Number(img.naturalWidth) || 0;
          const nh = Number(img.naturalHeight) || 0;
          const sz = stageSize();
          if (nw > 0 && nh > 0) {
            dimsEl.textContent = `${nw} \u00d7 ${nh}`;
            dimsEl.hidden = false;
            dimsEl.removeAttribute("hidden");
            imgSize = { width: nw, height: nh };
            viewState = fitView(imgSize, sz);
            fitted = true;
            applyTransform();
          } else {
            const rw = Number(img.clientWidth) || Number(img.getBoundingClientRect?.()?.width) || sz.width || 300;
            const rh = Number(img.clientHeight) || Number(img.getBoundingClientRect?.()?.height) || sz.height || 150;
            if (rw > 0 && rh > 0) {
              img.style.width = `${rw}px`;
              img.style.height = `${rh}px`;
              imgSize = { width: rw, height: rh };
              viewState = fitView(imgSize, sz);
              fitted = true;
              applyTransform();
            }
          }
          img.style.visibility = "";
        };
        const onError = () => {
          if (!live || mine !== seq) return;
          fallback(entry);
        };
        track(imgOffs, img, "load", onLoad);
        track(imgOffs, img, "error", onError);
        img.src = src;
        img.setAttribute("src", src);
        stage.append(img);
        if (img.complete && Number(img.naturalWidth) > 0 && Number(img.naturalHeight) > 0) onLoad();
      };
      if (isEncryptedUploadUrl(entry.url)) {
        if (typeof host?.getFile !== "function") {
          fallback(entry);
          return;
        }
        Promise.resolve()
          .then(() => host.getFile(entry.url))
          .then((file) => {
            if (!live || mine !== seq) return;
            if (!file) { fallback(entry); return; }
            const objUrl = urlApi()?.createObjectURL?.(file);
            if (!objUrl) { fallback(entry); return; }
            objectUrl = objUrl;
            loadedBlob = file;
            mountImg(objUrl);
          })
          .catch(() => {
            if (!live || mine !== seq) return;
            fallback(entry);
          });
      } else {
        mountImg(entry.url);
      }
    };
    const step = (delta) => {
      const to = index + delta;
      if (to < 0 || to >= list.length) return false;
      show(to);
      return true;
    };

    const pointerTarget = win || doc;
    track(viewOffs, stage, "wheel", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!viewState || !imgSize) return;
      const sz = stageSize();
      const factor = wheelZoomFactor(event.deltaY, Boolean(event.ctrlKey));
      viewState = zoomAt(viewState, viewState.scale * factor, stagePoint(event), imgSize, sz);
      fitted = isFitted(viewState, imgSize, sz);
      applyTransform();
    }, { passive: false });
    track(viewOffs, stage, "dblclick", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!viewState || !imgSize) return;
      const sz = stageSize();
      viewState = toggleFitActual(viewState, stagePoint(event), imgSize, sz);
      fitted = isFitted(viewState, imgSize, sz);
      applyTransform();
    });
    track(viewOffs, stage, "pointerdown", (event) => {
      if (event.button != null && event.button !== 0) return;
      if (!viewState || !imgSize || !canPan(viewState, imgSize, stageSize())) return;
      event.preventDefault?.();
      endDrag();
      drag = { id: event.pointerId, lastX: Number(event.clientX) || 0, lastY: Number(event.clientY) || 0 };
      stage.classList.add("pxd-ql__image--dragging");
      track(dragOffs, pointerTarget, "pointermove", (moveEv) => {
        if (!drag) return;
        if (drag.id != null && moveEv.pointerId != null && moveEv.pointerId !== drag.id) return;
        const cx = Number(moveEv.clientX) || 0;
        const cy = Number(moveEv.clientY) || 0;
        const dx = cx - drag.lastX;
        const dy = cy - drag.lastY;
        drag.lastX = cx;
        drag.lastY = cy;
        viewState = panBy(viewState, dx, dy, imgSize, stageSize());
        applyTransform();
      });
      track(dragOffs, pointerTarget, "pointerup", endDrag);
      track(dragOffs, pointerTarget, "pointercancel", endDrag);
    });
    if (pill) {
      for (const [button, delta] of [[prev, -1], [next, 1]]) {
        track(viewOffs, button, "click", (event) => { event.stopPropagation?.(); step(delta); });
      }
    }
    const keyTarget = win || doc;
    track(viewOffs, keyTarget, "keydown", (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isOutsideTextField(event, node)) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (list.length > 1) step(event.key === "ArrowLeft" ? -1 : 1);
        event.preventDefault?.();
        event.stopPropagation?.();
        return;
      }
      if (!viewState || !imgSize) return;
      const sz = stageSize();
      const mid = { x: sz.width / 2, y: sz.height / 2 };
      if (event.key === "+" || event.key === "=") {
        viewState = zoomAt(viewState, viewState.scale * KEY_ZOOM_STEP, mid, imgSize, sz);
        fitted = isFitted(viewState, imgSize, sz);
        applyTransform();
        event.preventDefault?.();
        event.stopPropagation?.();
      } else if (event.key === "-" || event.key === "_") {
        viewState = zoomAt(viewState, viewState.scale / KEY_ZOOM_STEP, mid, imgSize, sz);
        fitted = isFitted(viewState, imgSize, sz);
        applyTransform();
        event.preventDefault?.();
        event.stopPropagation?.();
      } else if (event.key === "0") {
        viewState = fitView(imgSize, sz);
        fitted = true;
        applyTransform();
        event.preventDefault?.();
        event.stopPropagation?.();
      }
    }, true);
    if (win) {
      track(viewOffs, win, "resize", () => {
        if (!viewState || !imgSize) return;
        const sz = stageSize();
        viewState = resizeView(viewState, imgSize, sz, { fitted });
        fitted = fitted || isFitted(viewState, imgSize, sz);
        applyTransform();
      });
    }

    imageOff = () => {
      live = false;
      endDrag();
      clearList(imgOffs);
      clearList(footOffs);
      clearList(viewOffs);
      revokeObjectUrl();
      loadedBlob = null;
      imgEl = null;
      imgSize = null;
      viewState = null;
    };

    show(index);
    return true;
  };

  // R9 B3: a roam-plexus drawing or shape from the library shows a picture from on.libraryPicture. Never fillRoam:
  // renderString on a drawing macro would start Roam's and roam-plexus's own renderers inside the preview.
  // R9 F2: a drawing (a library result, a drawing card, or a block whose text is a drawing) or a library shape card
  // shows its picture; none of them is ever handed to renderString or renderBlock.
  const libPictureOf = (item) => {
    if (item.libPicture) return item.libPicture;
    const uid = item.target?.uid;
    if (typeof uid !== "string" || !uid) return null;
    if (item.kind === "drawing-ref") return { kind: "drawing", uid };
    if (item.kind !== "block") return null;
    if (item.shapeRef) return { kind: "shape", uid };
    let s = "";
    try { s = host?.blockString?.(uid); } catch { s = ""; }
    return isDrawingString(s) ? { kind: "drawing", uid } : null;
  };
  const fillLibPicture = (body, item, lib) => {
    const mine = node;
    node.classList.add("pxd-quicklook--libpic");
    const wait = el("div", "pxd-ql__placeholder", body, "Loading preview");
    const paint = (src) => {
      if (!node || node !== mine || current !== item) return;
      wait.remove();
      if (typeof src === "string" && src) {
        const img = el("img", "pxd-ql__libpic", body);
        img.alt = item.title || "";
        img.draggable = false;
        img.style.display = "block";
        img.style.maxWidth = "100%";
        img.style.maxHeight = "70vh";
        img.style.margin = "0 auto";
        img.style.objectFit = "contain";
        img.src = src;
        return;
      }
      el("div", "pxd-ql__summary", body, item.title || "");
      el("div", "pxd-ql__placeholder", body, "No preview");
    };
    let got = null;
    try { got = on.libraryPicture ? on.libraryPicture(lib) : null; } catch { got = null; }
    Promise.resolve(got).then(paint, () => paint(null));
  };
  const fill = (body, item, pic, headEls, lib) => {
    if (lib) { fillLibPicture(body, item, lib); return; }
    if (pic && fillImage(body, item, pic, headEls)) return;
    if (item.kind === "pdf" && fillPdf(body, item, () => { if (node && current === item) fillRoam(body, item); })) return;
    fillRoam(body, item);
  };
  const fillRoam = (body, item) => {
    if (item.kind === "pdf") node.classList.add("pxd-quicklook--pdf-roam");
    const blocksInto = (result) => {
      if (!node || !body.parentElement) return;
      const budget = { n: 0 };
      renderBlocks(body, result || [], 1, budget);
    };
    const settle = (result, apply) => {
      if (result && typeof result.then === "function") {
        result.then((r) => { if (node && current === item) apply(r); }).catch(() => {});
      } else apply(result);
    };
    if (item.kind === "board") {
      let count = 0;
      // R8 LB-c: a board from the library brings the count its cell already read (the map's rule).
      if (Number.isFinite(item.qlCount)) count = item.qlCount;
      else try { count = boardPreview(item)?.count ?? 0; } catch { count = 0; }
      el("div", "pxd-ql__summary", body, `${count} ${count === 1 ? "item" : "items"}`);
      if (Array.isArray(item.qlMap) && item.qlMap.length) {
        const rects = item.qlMap.filter((b) => Number.isFinite(b?.x) && Number.isFinite(b?.y) && b.w > 0 && b.h > 0);
        if (rects.length) {
          const x0 = Math.min(...rects.map((b) => b.x));
          const y0 = Math.min(...rects.map((b) => b.y));
          const x1 = Math.max(...rects.map((b) => b.x + b.w));
          const y1 = Math.max(...rects.map((b) => b.y + b.h));
          const map = minimapSvg(doc, { v: [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)], items: rects, size: 240, pad: 20 });
          map.setAttribute("class", "pxd-view-map pxd-ql__map");
          body.append(map);
        }
      }
    } else if (item.kind === "page") {
      settle(host?.pagePreview?.(item.title, DEPTH, LIMIT), (p) => {
        if (!p?.exists) { el("div", "pxd-ql__placeholder", body, "Empty page"); return; }
        blocksInto(p.blocks);
      });
    } else if (item.kind === "block") {
      const ref = item.target?.uid;
      const s = host?.blockString?.(ref);
      if (typeof s === "string" && s.trim()) renderRoot(body, s, "pxd-rs pxd-ql__string");
      settle(host?.pullTree?.(ref, DEPTH, LIMIT), (t) => {
        if (!(typeof s === "string" && s.trim()) && !(t || []).length) el("div", "pxd-ql__placeholder", body, "Empty card");
        blocksInto(t);
      });
    } else {
      if (item.string?.trim()) renderRoot(body, item.string, "pxd-rs pxd-ql__string");
      const kids = item.content?.length ? item.content : null;
      if (kids) blocksInto(kids);
      else settle(host?.pullTree?.(item.uid, DEPTH, LIMIT), (t) => {
        if (!item.string?.trim() && !(t || []).length) el("div", "pxd-ql__placeholder", body, "Empty card");
        blocksInto(t);
      });
    }
  };

  const open = (item) => {
    if (disposed || !item || hasOpenRoamOverlay(doc)) return false;
    close();
    prevFocus = doc?.activeElement || null;
    current = item;
    node = el("div", "pxd-quicklook pxd-chrome", root);
    node.tabIndex = -1;
    node.setAttribute("tabindex", "-1");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Quick Look");
    for (const type of STOP_EVENTS) listen(node, type, (event) => event.stopPropagation());
    const head = el("div", "pxd-ql__head", node);
    const lib = libPictureOf(item);
    const pic = lib ? null : pictureOf(item, pictureResolver(host));
    let shown = "";
    try { shown = !pic && item.kind === "pdf" ? on.titleOf?.(item) || "" : ""; } catch { shown = ""; }
    const titleEl = el("div", "pxd-ql__title", head, pic ? pic.name : item.kind === "board" ? item.title : item.kind === "pdf" ? quickLookTitle(item, shown) : (item.title || item.string || ""));
    const dimsEl = pic ? el("span", "pxd-ql__dims", head, "") : null;
    if (dimsEl) { dimsEl.hidden = true; dimsEl.setAttribute("hidden", ""); }
    let refs = null;
    try { refs = on.getRefCount?.(item); } catch { refs = null; }
    const refsEl = typeof refs === "number" && refs > 0 ? el("span", "pxd-ql__refs", head, String(refs)) : null;
    const body = el("div", "pxd-ql__body", node);
    fill(body, item, pic, { head, titleEl, dimsEl, refsEl }, lib);
    listen(doc, "pointerdown", (event) => {
      if (node && !node.contains(event.target)) close();
    }, true);
    const scrollAreaOf = () => {
      if (!node) return null;
      const fallback = node.querySelector(".pxd-ql__fallback");
      if (fallback) return fallback;
      if (node.classList.contains("pxd-quicklook--image")) return null;
      if (node.classList.contains("pxd-quicklook--pdf")) return node.querySelector(".pxd-ql__pdf");
      return node.querySelector(".pxd-ql__body");
    };
    listen(doc, "keydown", (event) => {
      if (!node) return;
      if (event.key !== "Escape" && isOutsideTextField(event, node)) return;
      if (event.key === "Escape") {
        event.preventDefault?.();
        event.stopPropagation?.();
        close();
        return;
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey && String(event.key).toLowerCase() === "q") {
        event.preventDefault?.();
        event.stopPropagation?.();
        close();
        return;
      }
      if (isSwallowedOverlayKey(event)) {
        const area = scrollAreaOf();
        if (area && !event.metaKey && !event.ctrlKey && !event.altKey) scrollOverlayArea(area, event);
        event.preventDefault?.();
        event.stopPropagation?.();
      }
    }, true);
    focusEl(node);
    return true;
  };

  return {
    open,
    close,
    toggle(item) { if (node) { close(); return false; } return open(item); },
    isOpen: () => Boolean(node),
    dispose() { close(); disposed = true; },
  };
}
