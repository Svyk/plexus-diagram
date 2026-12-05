// Add panel picture grid (WO-13): masonry layout maths and tile lifecycle for picture-only search results.
// Rows stay direct children of the results element; CSS grid auto-rows + per-tile row spans place each tile
// under the shortest column without column wrappers or per-row layout reads.

export const GRID_STORAGE_KEY = "plexus-diagram:panel-grid";
export const GRID_CLASS = "pxd-panel__list--grid";
export const SQUARE_CLASS = "pxd-panel__row--square";
export const SMALL_CLASS = "pxd-panel__row--small";
export const BROKEN_CLASS = "pxd-panel__row--broken";
export const SMALL_SHARE = 0.75;
export const GRID_GAP = 6;
export const GRID_ROW_UNIT = 4;
export const GRID_RATIO_MIN = 0.5;
export const GRID_RATIO_MAX = 2.5;

export function gridColumns(width) {
  const w = Number(width) || 0;
  if (w >= 680) return 4;
  if (w >= 480) return 3;
  return 2;
}

export function columnWidth(listWidth, cols = gridColumns(listWidth), gap = GRID_GAP) {
  const n = Math.max(1, Math.floor(Number(cols) || 2));
  const w = Math.max(0, Number(listWidth) || 0);
  if (w <= 0) return 0;
  return Math.max(1, (w - gap * (n - 1)) / n);
}

export function tileRatio(size) {
  const w = Number(size?.w);
  const h = Number(size?.h);
  if (!(w > 0 && h > 0)) return 1;
  return Math.min(GRID_RATIO_MAX, Math.max(GRID_RATIO_MIN, h / w));
}

export function tileSpan(colW, size, { gap = GRID_GAP, rowUnit = GRID_ROW_UNIT } = {}) {
  const width = Math.max(1, Number(colW) || 0);
  const height = width * tileRatio(size);
  return Math.max(1, Math.round((height + gap) / (rowUnit + gap)));
}

export function tileTitle({ name = "", page = "", snippet = "" } = {}) {
  const head = String(name || "").trim();
  const rawPage = String(page || "").trim();
  const cleanPage = /^in\s+/i.test(rawPage) ? rawPage.replace(/^in\s+/i, "").trim() : rawPage;
  const same = head && cleanPage && head.toLowerCase() === cleanPage.toLowerCase();
  const first = same ? head : (head && cleanPage ? `${head} · in ${cleanPage}` : (head || (cleanPage ? `in ${cleanPage}` : "")));
  const snip = String(snippet || "").replace(/\s+/g, " ").trim();
  return first && snip ? `${first}\n${snip}` : (first || snip);
}

function resolveStorage(doc) {
  try {
    const winStore = doc?.defaultView?.localStorage;
    if (winStore) return winStore;
  } catch {
    return null;
  }
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadGridPref(doc) {
  const store = resolveStorage(doc);
  if (!store) return true;
  try {
    const raw = store.getItem?.(GRID_STORAGE_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch { /* storage blocked */ }
  return true;
}

export function saveGridPref(doc, on) {
  const store = resolveStorage(doc);
  if (!store) return;
  try {
    store.setItem?.(GRID_STORAGE_KEY, on ? "1" : "0");
  } catch { /* storage blocked */ }
}

export function createPanelGrid({
  doc = globalThis.document,
  panel,
  results,
  toggleBtn,
  toggleIcon,
  loadEncryptedThumb,
  releaseRowThumb,
  getActiveRow = null,
  defaultWidth = 340,
} = {}) {
  let pref = loadGridPref(doc);
  let imageCount = 0;
  let otherAnonCount = 0;
  let gridActive = false;
  let cachedWidth = 0;
  let cachedCols = 2;
  let cachedColW = 0;
  let observer = null;
  let disposed = false;

  const rowInfo = new Map();
  const activeTiles = new Map();
  const otherRows = new Set();

  const canGrid = () => imageCount > 0 && otherRows.size + otherAnonCount === 0;

  const paintToggle = () => {
    const show = canGrid();
    toggleBtn.style.display = show ? "" : "none";
    const inGrid = show && gridActive;
    const label = inGrid ? "Show as list" : "Show as grid";
    toggleBtn.setAttribute("title", label);
    toggleBtn.title = label;
    toggleBtn.setAttribute("aria-label", label);
    toggleIcon.className = inGrid ? "bp3-icon bp3-icon-list" : "bp3-icon bp3-icon-grid-view";
  };

  const measureLayout = () => {
    const measured = Number(results.clientWidth) || Number(results.getBoundingClientRect?.().width) || 0;
    const width = measured > 0 ? measured : Math.max(120, (parseFloat(panel?.style?.width) || defaultWidth) - 16);
    cachedWidth = width;
    cachedCols = gridColumns(width);
    cachedColW = columnWidth(width, cachedCols);
    results.style.setProperty("--pxd-grid-cols", String(cachedCols));
  };

  const clearBroken = (rowEl) => {
    rowEl.classList.remove(BROKEN_CLASS);
    rowEl.removeAttribute("data-grid-name");
  };

  const paintSmall = (info) => {
    const small = Boolean(info.size) && cachedColW > 0 && info.size.w < SMALL_SHARE * cachedColW;
    info.rowEl.classList.toggle(SMALL_CLASS, small);
  };

  const dropTileSrc = (state) => {
    const { rowEl, img, encUrl } = state.info;
    if (!img) return;
    if (state.dropped && !img.getAttribute("src")) return;
    state.dropped = true;
    if (encUrl) releaseRowThumb?.(rowEl);
    img.removeAttribute("src");
  };

  const restoreTileSrc = (state) => {
    if (!state.dropped) return;
    const { rowEl, img, encUrl, plainSrc } = state.info;
    if (!img) return;
    state.dropped = false;
    clearBroken(rowEl);
    if (encUrl) {
      if (!img.getAttribute("src")) loadEncryptedThumb?.(rowEl, img, encUrl);
    } else if (plainSrc) {
      img.setAttribute("src", plainSrc);
    }
  };

  const ensureObserver = () => {
    if (observer || disposed) return observer;
    const IO = doc?.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof IO !== "function") return null;
    observer = new IO((entries) => {
      if (!gridActive || disposed) return;
      for (const entry of entries || []) {
        const state = activeTiles.get(entry?.target);
        if (!state) continue;
        if (entry.isIntersecting) restoreTileSrc(state);
        else dropTileSrc(state);
      }
    }, { root: results, rootMargin: "200% 0px 200% 0px", threshold: 0 });
    return observer;
  };

  const disconnectObserver = ({ restore = false } = {}) => {
    if (observer) {
      try { observer.disconnect(); } catch { /* stub */ }
      observer = null;
    }
    if (restore) {
      for (const state of activeTiles.values()) restoreTileSrc(state);
    }
    activeTiles.clear();
  };

  const applyTileToDom = (info, obs) => {
    const { rowEl, img, size, title } = info;
    const span = tileSpan(cachedColW, size);
    rowEl.style.gridRowEnd = `span ${span}`;
    rowEl.classList.toggle(SQUARE_CLASS, !size);
    paintSmall(info);
    if (!img || img.dataset?.encFailed === "1" || (img.hasAttribute?.("src") === true && img.complete === true && Number(img.naturalWidth) === 0)) {
      rowEl.classList.add(BROKEN_CLASS);
      rowEl.setAttribute("data-grid-name", info.label);
    }
    if (img) {
      img.removeAttribute("width");
      img.removeAttribute("height");
    }
    if (title) rowEl.setAttribute("title", title);
    const state = { info, dropped: false };
    activeTiles.set(rowEl, state);
    if (img) obs?.observe?.(rowEl);
  };

  const unapplyTileFromDom = (info) => {
    const { rowEl, img, hadTitle, origTitle, origW, origH } = info;
    rowEl.style.gridRowEnd = "";
    rowEl.style.removeProperty?.("grid-row-end");
    rowEl.classList.remove(SQUARE_CLASS);
    rowEl.classList.remove(SMALL_CLASS);
    clearBroken(rowEl);
    if (img && origW != null) img.setAttribute("width", origW);
    if (img && origH != null) img.setAttribute("height", origH);
    if (hadTitle) rowEl.setAttribute("title", origTitle);
    else rowEl.removeAttribute("title");
  };

  const enterGrid = () => {
    if (gridActive || !canGrid() || !pref) return;
    gridActive = true;
    results.classList.add(GRID_CLASS);
    addErrorListener();
    measureLayout();
    const obs = ensureObserver();
    for (const info of rowInfo.values()) applyTileToDom(info, obs);
    paintToggle();
  };

  const leaveGrid = ({ restore = true } = {}) => {
    if (!gridActive) {
      paintToggle();
      return;
    }
    gridActive = false;
    removeErrorListener();
    disconnectObserver({ restore });
    results.classList.remove(GRID_CLASS);
    results.style.removeProperty?.("--pxd-grid-cols");
    for (const info of rowInfo.values()) unapplyTileFromDom(info);
    cachedWidth = 0;
    paintToggle();
  };

  const addTile = (rowEl, { img = null, size = null, name = "", page = "", snippet = "", encUrl = "" } = {}) => {
    if (disposed || !rowEl) return;
    if (imageCount === 0 && otherRows.size === 0 && otherAnonCount === 0) {
      for (const child of results.children) {
        if (child === rowEl) continue;
        if (child.classList?.contains?.("pxd-panel__row") && !child.classList.contains("pxd-panel__row--image")) {
          otherRows.add(child);
        }
      }
    }
    const hadTitle = rowEl.hasAttribute?.("title") === true;
    const origTitle = hadTitle ? rowEl.getAttribute("title") : null;
    const origW = img?.hasAttribute?.("width") ? img.getAttribute("width") : null;
    const origH = img?.hasAttribute?.("height") ? img.getAttribute("height") : null;
    const plainSrc = (!img || encUrl) ? "" : (img.getAttribute("src") || "");
    const known = size && Number(size.w) > 0 && Number(size.h) > 0 ? { w: Number(size.w), h: Number(size.h) } : null;
    const info = {
      rowEl,
      img,
      size: known,
      title: tileTitle({ name, page, snippet }),
      label: tileTitle({ name, page: "", snippet: "" }) || tileTitle({ name, page }),
      hadTitle,
      origTitle,
      origW,
      origH,
      plainSrc,
      encUrl: String(encUrl || ""),
    };
    rowInfo.set(rowEl, info);
    imageCount += 1;
    if (!canGrid()) {
      if (gridActive) leaveGrid({ restore: true });
      else paintToggle();
      return;
    }
    if (!pref) {
      paintToggle();
      return;
    }
    if (!gridActive) {
      enterGrid();
      return;
    }
    applyTileToDom(info, ensureObserver());
  };

  const noteOther = (rowEl = null) => {
    if (disposed) return;
    if (rowEl) {
      if (otherRows.has(rowEl)) return;
      otherRows.add(rowEl);
    } else {
      otherAnonCount += 1;
    }
    if (gridActive) leaveGrid({ restore: true });
    else paintToggle();
  };

  const removeRow = (rowEl) => {
    if (disposed || !rowEl) return;
    const info = rowInfo.get(rowEl);
    if (info) {
      if (observer) {
        try { observer.unobserve?.(rowEl); } catch { /* stub */ }
      }
      activeTiles.delete(rowEl);
      rowInfo.delete(rowEl);
      imageCount = Math.max(0, imageCount - 1);
      unapplyTileFromDom(info);
      if (!canGrid()) {
        if (gridActive) leaveGrid({ restore: false });
        else paintToggle();
      }
      return;
    }
    if (otherRows.delete(rowEl)) {
      if (canGrid()) {
        if (pref && !gridActive) enterGrid();
        else paintToggle();
      } else {
        paintToggle();
      }
    }
  };

  const toggle = () => {
    if (disposed || !canGrid()) return;
    pref = !pref;
    saveGridPref(doc, pref);
    if (pref) enterGrid();
    else leaveGrid({ restore: true });
    const active = typeof getActiveRow === "function" ? getActiveRow() : null;
    if (active && results.contains?.(active)) {
      try { active.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ }
    }
  };

  const markBroken = (rowEl) => {
    if (disposed || !rowEl) return;
    const info = rowInfo.get(rowEl);
    if (!info || !gridActive) return;
    rowEl.classList.add(BROKEN_CLASS);
    rowEl.setAttribute("data-grid-name", info.label);
  };

  const isTileDropped = (rowEl) => Boolean(activeTiles.get(rowEl)?.dropped);

  const click = (event) => {
    const t = event?.target;
    if (t === toggleBtn || toggleBtn.contains?.(t)) {
      toggle();
      return true;
    }
    return false;
  };

  const relayout = () => {
    if (!gridActive || disposed) return;
    const prevWidth = cachedWidth;
    const prevCols = cachedCols;
    measureLayout();
    if (cachedWidth === prevWidth && cachedCols === prevCols) return;
    for (const info of rowInfo.values()) {
      const span = tileSpan(cachedColW, info.size);
      info.rowEl.style.gridRowEnd = `span ${span}`;
      paintSmall(info);
    }
  };

  const onImageError = (event) => {
    if (!gridActive || disposed) return;
    const img = event?.target;
    if (!img || img.hasAttribute?.("src") !== true) return;
    const rowEl = img.closest?.(".pxd-panel__row--image");
    const info = rowEl ? rowInfo.get(rowEl) : null;
    if (!info || info.img !== img) return;
    rowEl.classList.add(BROKEN_CLASS);
    rowEl.setAttribute("data-grid-name", info.label);
  };

  let errorOn = false;
  const addErrorListener = () => {
    if (errorOn) return;
    errorOn = true;
    results.addEventListener("error", onImageError, true);
  };
  const removeErrorListener = () => {
    if (!errorOn) return;
    errorOn = false;
    results.removeEventListener("error", onImageError, true);
  };

  const clear = () => {
    disconnectObserver({ restore: false });
    for (const info of rowInfo.values()) {
      info.rowEl.classList.remove(SMALL_CLASS);
      clearBroken(info.rowEl);
    }
    rowInfo.clear();
    otherRows.clear();
    imageCount = 0;
    otherAnonCount = 0;
    gridActive = false;
    removeErrorListener();
    cachedWidth = 0;
    results.classList.remove(GRID_CLASS);
    results.style.removeProperty?.("--pxd-grid-cols");
    paintToggle();
  };

  const dispose = () => {
    disposed = true;
    clear();
  };

  paintToggle();

  return {
    addTile,
    noteOther,
    removeRow,
    markBroken,
    isTileDropped,
    toggle,
    click,
    relayout,
    clear,
    dispose,
    isGrid: () => gridActive,
    canGrid,
  };
}
