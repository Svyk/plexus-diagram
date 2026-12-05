// Gallery, timeline, and derived-link graph. Read-only overlays. Nothing here writes the graph.

import { sharedEncThumbs } from "../host/enc-thumbs.js";
import { isEncryptedUploadUrl } from "../model/library.js";
import { isOutsideTextField, scrollOverlayArea } from "./quicklook.js";
import { cardLabel, derivedGraph, galleryItems, galleryLayout, graphLayout, printPages, timelineAxis } from "../model/section6.js";

const TITLES = { gallery: "Gallery", timeline: "Timeline", graph: "Graph" };
const SVG_NS = "http://www.w3.org/2000/svg";
const ENC_MAX_IN_FLIGHT = 3;
const ASPECT_DRIFT_TOLERANCE = 0.02;
const DEFAULT_CLICK_DELAY_MS = 200;

export function mountLater({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis,
  root,
  host,
  getBoard,
  rectOf,
  sizeOf,
  onClose,
  onOpenCard,
  onGoToCard,
  isQuickLookOpen,
  IntersectionObserver: InjectedIO,
  ResizeObserver: InjectedRO,
  encThumbs = sharedEncThumbs(),
  clickDelayMs = DEFAULT_CLICK_DELAY_MS,
} = {}) {
  const resolve = (uid) => host?.blockString?.(uid);
  if (typeof host?.pageTitleOf === "function") resolve.pageTitle = (uid) => host.pageTitleOf(uid);
  const urlApi = () => win?.URL || doc?.defaultView?.URL || globalThis.URL;
  const raf = (fn) => (win?.requestAnimationFrame || globalThis.requestAnimationFrame || ((cb) => setTimeout(cb, 0)))(fn);
  const caf = (id) => (win?.cancelAnimationFrame || globalThis.cancelAnimationFrame || clearTimeout)(id);
  const setTimer = (fn, ms) => (win?.setTimeout || globalThis.setTimeout)(fn, ms);
  const clearTimer = (id) => (win?.clearTimeout || globalThis.clearTimeout)(id);
  const getIO = () => (InjectedIO !== undefined ? InjectedIO : (win?.IntersectionObserver || globalThis.IntersectionObserver));
  const getRO = () => (InjectedRO !== undefined ? InjectedRO : (win?.ResizeObserver || globalThis.ResizeObserver));

  const box = doc.createElement("div");
  box.className = "pxd-later pxd-chrome";
  box.hidden = true;
  root?.append(box);
  const bar = doc.createElement("div");
  bar.className = "pxd-later__bar";
  const title = doc.createElement("span");
  title.className = "pxd-later__title";
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "pxd-btn pxd-later__close";
  close.textContent = "Close";
  close.setAttribute("aria-label", "Close");
  bar.append(title, close);
  const body = doc.createElement("div");
  body.className = "pxd-later__body";
  box.append(bar, body);

  let mode = null;
  const offs = [];
  const listen = (el, type, fn, opts) => {
    el.addEventListener(type, fn, opts);
    offs.push(() => el.removeEventListener(type, fn, opts));
  };
  const stop = (event) => event.stopPropagation?.();
  for (const type of ["pointerdown", "pointerup", "click", "dblclick", "wheel", "contextmenu"]) {
    listen(box, type, stop);
  }

  let galleryGen = 0;
  let galleryStage = null;
  let galleryTiles = [];
  let lastLayoutWidth = 0;
  let relayoutFrame = null;
  let clickTimer = null;
  let encIo = null;
  let resizeObs = null;
  let encInFlight = 0;
  const encQueue = [];
  const objectUrls = new Set();
  const encTileByEl = new Map();
  const failedKeys = new Set();
  const knownAspects = new Map();
  let prevGalleryKey = null;
  let docEscapeOff = null;
  let prevFocus = null;

  const tileKeyOf = (it) => `${it.uid}\0${it.url}`;

  const updateTileLabel = (st, label) => {
    if (st.name === label) return;
    st.name = label;
    st.el.title = label;
    st.el.setAttribute("title", label);
    st.img.alt = label;
    st.img.setAttribute("alt", label);
  };

  const NAV_KEYS = new Set([" ", "Spacebar", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
  const isSwallowedOverlayKey = (event) => {
    const key = String(event?.key || "");
    if (NAV_KEYS.has(key)) return true;
    if ((event?.metaKey || event?.ctrlKey) && !event?.altKey && key.toLowerCase() === "z") return true;
    if (event?.shiftKey && !event?.metaKey && !event?.ctrlKey && !event?.altKey && key === "F10") return true;
    return false;
  };

  const focusEl = (target) => {
    if (!target || typeof target.focus !== "function") return;
    try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch { /* stub */ } }
  };

  const tileListen = (st, el, type, fn) => {
    el.addEventListener(type, fn);
    st.offs.push(() => el.removeEventListener(type, fn));
  };

  const createObjectUrl = (blob) => {
    const u = urlApi()?.createObjectURL?.(blob);
    if (u) objectUrls.add(u);
    return u || "";
  };

  const revokeObjectUrl = (u) => {
    if (!u) return;
    objectUrls.delete(u);
    try { urlApi()?.revokeObjectURL?.(u); } catch { /* gone */ }
  };

  const revokeAllObjectUrls = () => {
    const api = urlApi();
    for (const u of objectUrls) {
      try { api?.revokeObjectURL?.(u); } catch { /* gone */ }
    }
    objectUrls.clear();
  };

  const cancelRelayout = () => {
    if (relayoutFrame !== null) {
      caf(relayoutFrame);
      relayoutFrame = null;
    }
  };

  const cancelClickTimer = () => {
    if (clickTimer !== null) {
      clearTimer(clickTimer);
      clickTimer = null;
    }
  };

  const disposeTile = (st) => {
    st.removed = true;
    try { encIo?.unobserve?.(st.el); } catch { /* gone */ }
    encTileByEl.delete(st.el);
    st.offs.splice(0).forEach((off) => off());
    if (st.thumbUrl) { revokeObjectUrl(st.thumbUrl); st.thumbUrl = null; }
    if (st.fullUrl) { revokeObjectUrl(st.fullUrl); st.fullUrl = null; }
    st.el.remove();
  };

  const teardownGallery = () => {
    galleryGen += 1;
    cancelRelayout();
    cancelClickTimer();
    try { encIo?.disconnect?.(); } catch { /* gone */ }
    encIo = null;
    encTileByEl.clear();
    failedKeys.clear();
    try { resizeObs?.disconnect?.(); } catch { /* gone */ }
    resizeObs = null;
    encQueue.length = 0;
    encInFlight = 0;
    for (const st of galleryTiles) {
      st.removed = true;
      st.offs.splice(0).forEach((off) => off());
    }
    revokeAllObjectUrls();
    galleryStage = null;
    galleryTiles = [];
    lastLayoutWidth = 0;
  };

  const detachDocEscape = () => {
    if (!docEscapeOff) return;
    docEscapeOff();
    docEscapeOff = null;
  };

  const closeState = () => {
    if (!mode) return false;
    const restore = prevFocus;
    prevFocus = null;
    const activeInside = Boolean(doc?.activeElement && box.contains(doc.activeElement));
    mode = null;
    box.hidden = true;
    box.classList.remove("pxd-later--gallery");
    teardownGallery();
    knownAspects.clear();
    prevGalleryKey = null;
    body.style.minWidth = "";
    body.style.minHeight = "";
    body.replaceChildren();
    detachDocEscape();
    if (restore && restore !== doc?.body && (!doc?.contains || doc.contains(restore))) {
      focusEl(restore);
    } else if (activeInside) {
      try { doc?.activeElement?.blur?.(); } catch { /* stub */ }
    }
    return true;
  };

  const onDocKeyDown = (event) => {
    if (!mode) return;
    if (isQuickLookOpen?.() || root?.querySelector?.(".pxd-quicklook")) return;
    if (event.key !== "Escape" && isOutsideTextField(event, box)) return;
    if (event.key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      closeState();
      onClose?.();
      return;
    }
    if (isSwallowedOverlayKey(event)) {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) scrollOverlayArea(body, event);
      event.preventDefault?.();
      event.stopPropagation?.();
    }
  };

  const attachDocEscape = () => {
    if (docEscapeOff) return;
    const keyTarget = win || doc;
    box.addEventListener("keydown", stop);
    box.addEventListener("keyup", stop);
    keyTarget?.addEventListener?.("keydown", onDocKeyDown, true);
    docEscapeOff = () => {
      box.removeEventListener("keydown", stop);
      box.removeEventListener("keyup", stop);
      keyTarget?.removeEventListener?.("keydown", onDocKeyDown, true);
    };
  };

  listen(close, "click", (event) => {
    stop(event);
    closeState();
    onClose?.();
  });

  const measureGalleryWidth = () => {
    const stageW = Number(galleryStage?.clientWidth) || 0;
    if (stageW > 0) return stageW;
    const bodyW = Number(body.clientWidth) || 0;
    if (bodyW > 0) {
      const cs = win?.getComputedStyle?.(body);
      const padX = (parseFloat(cs?.paddingLeft) || 0) + (parseFloat(cs?.paddingRight) || 0);
      return Math.max(0, bodyW - padX);
    }
    const boxW = Number(box.clientWidth) || 0;
    if (boxW > 0) return Math.max(0, boxW - 24);
    const rootW = Number(root?.clientWidth) || 0;
    if (rootW > 0) return Math.max(0, rootW - 48);
    return 0;
  };

  const applyGalleryLayout = () => {
    cancelRelayout();
    if (!galleryStage || mode !== "gallery") return;
    if (!galleryTiles.length) {
      body.replaceChildren();
      body.textContent = "No images on this board";
      galleryStage = null;
      return;
    }
    const width = measureGalleryWidth();
    lastLayoutWidth = width;
    const layout = galleryLayout(galleryTiles, width);
    galleryStage.style.height = `${layout.height}px`;
    for (let i = 0; i < galleryTiles.length; i += 1) {
      const st = galleryTiles[i];
      const pos = layout.tiles[i];
      st.el.style.left = `${pos.x}px`;
      st.el.style.top = `${pos.y}px`;
      st.el.style.width = `${pos.w}px`;
      st.el.style.height = `${pos.h}px`;
    }
  };

  const scheduleGalleryLayout = () => {
    if (relayoutFrame !== null || mode !== "gallery") return;
    relayoutFrame = raf(() => {
      relayoutFrame = null;
      if (mode === "gallery") applyGalleryLayout();
    });
  };

  const removeFailedTile = (st) => {
    if (!st || st.removed || st.gen !== galleryGen) return;
    failedKeys.add(tileKeyOf(st));
    disposeTile(st);
    const idx = galleryTiles.indexOf(st);
    if (idx >= 0) galleryTiles.splice(idx, 1);
    applyGalleryLayout();
  };

  const loadEncTile = async (st) => {
    if (st.removed || st.gen !== galleryGen || mode !== "gallery") return;
    if (typeof host?.getFile !== "function") {
      removeFailedTile(st);
      return;
    }
    let file = null;
    try {
      file = await host.getFile(st.url);
    } catch {
      file = null;
    }
    if (st.removed || st.gen !== galleryGen || mode !== "gallery") return;
    if (!file) {
      removeFailedTile(st);
      return;
    }
    void Promise.resolve(encThumbs?.putFromSource?.(st.url, file)).catch(() => {});
    const objUrl = createObjectUrl(file);
    if (!objUrl) {
      removeFailedTile(st);
      return;
    }
    st.fullUrl = objUrl;
    st.encDone = true;
    st.img.src = objUrl;
    st.img.setAttribute("src", objUrl);
    if (st.img.complete && Number(st.img.naturalWidth) > 0 && Number(st.img.naturalHeight) > 0) {
      st.onLoad();
    }
  };

  const pumpEncQueue = () => {
    while (encInFlight < ENC_MAX_IN_FLIGHT && encQueue.length > 0) {
      const st = encQueue.shift();
      if (!st || st.removed || st.gen !== galleryGen || mode !== "gallery") continue;
      encInFlight += 1;
      void loadEncTile(st).finally(() => {
        if (st.gen === galleryGen) {
          encInFlight = Math.max(0, encInFlight - 1);
          pumpEncQueue();
        }
      });
    }
  };

  const enqueueEncTile = (st) => {
    if (!st || st.removed || st.encQueued || st.encDone || st.gen !== galleryGen) return;
    st.encQueued = true;
    try { encIo?.unobserve?.(st.el); } catch { /* gone */ }
    encQueue.push(st);
    pumpEncQueue();
  };

  const ensureEncIo = (myGen) => {
    if (encIo) return encIo;
    const IO = getIO();
    if (typeof IO !== "function") return null;
    encIo = new IO((entries) => {
      if (mode !== "gallery" || myGen !== galleryGen) return;
      for (const entry of entries || []) {
        if (!entry?.isIntersecting) continue;
        const st = encTileByEl.get(entry.target);
        if (st) enqueueEncTile(st);
      }
    }, { root: body, rootMargin: "100% 0px 100% 0px", threshold: 0 });
    return encIo;
  };

  const mountTile = (it, myGen, stage) => {
    const tile = doc.createElement("button");
    tile.type = "button";
    tile.className = "pxd-later__tile";
    const label = it.name || "Image";
    tile.title = label;
    tile.setAttribute("title", label);
    tile.dataset.uid = it.uid;
    tile.setAttribute("data-uid", it.uid);

    const img = doc.createElement("img");
    img.className = "pxd-later__img";
    img.loading = "lazy";
    img.setAttribute("loading", "lazy");
    img.decoding = "async";
    img.setAttribute("decoding", "async");
    img.alt = label;
    img.setAttribute("alt", label);
    img.draggable = false;
    tile.append(img);
    stage.append(tile);

    const st = {
      uid: it.uid,
      url: it.url,
      name: label,
      aspect: knownAspects.get(it.url) ?? it.aspect,
      el: tile,
      img,
      gen: myGen,
      enc: isEncryptedUploadUrl(it.url),
      encQueued: false,
      encDone: false,
      thumbUrl: null,
      fullUrl: null,
      removed: false,
      onLoad: null,
      offs: [],
    };

    const onImgLoad = () => {
      if (st.removed || st.gen !== galleryGen) return;
      if (st.thumbUrl && st.fullUrl && st.img.src === st.fullUrl) {
        revokeObjectUrl(st.thumbUrl);
        st.thumbUrl = null;
      }
      const nw = Number(img.naturalWidth) || 0;
      const nh = Number(img.naturalHeight) || 0;
      if (nw > 0 && nh > 0) {
        const actual = nw / nh;
        knownAspects.set(st.url, actual);
        if (Math.abs(actual - st.aspect) / st.aspect > ASPECT_DRIFT_TOLERANCE) {
          st.aspect = actual;
          scheduleGalleryLayout();
        }
      }
    };
    st.onLoad = onImgLoad;

    const onImgError = () => {
      if (st.removed || st.gen !== galleryGen) return;
      if (st.enc && st.thumbUrl && !st.fullUrl) return;
      removeFailedTile(st);
    };

    tileListen(st, img, "load", onImgLoad);
    tileListen(st, img, "error", onImgError);

    tileListen(st, tile, "click", (event) => {
      if (st.removed) return;
      const detail = Number(event?.detail) || 0;
      if (detail >= 2) {
        cancelClickTimer();
        return;
      }
      if (detail === 1 && clickDelayMs > 0) {
        cancelClickTimer();
        clickTimer = setTimer(() => {
          clickTimer = null;
          if (mode === "gallery" && !st.removed) onOpenCard?.(st.uid);
        }, clickDelayMs);
        return;
      }
      cancelClickTimer();
      onOpenCard?.(st.uid);
    });

    tileListen(st, tile, "dblclick", (event) => {
      if (st.removed) return;
      event.preventDefault?.();
      cancelClickTimer();
      closeState();
      onClose?.();
      onGoToCard?.(st.uid);
    });

    tileListen(st, tile, "keydown", (event) => {
      if (st.removed) return;
      if (event.key === "Enter") {
        event.preventDefault?.();
        event.stopPropagation?.();
        cancelClickTimer();
        onOpenCard?.(st.uid);
      }
    });

    return st;
  };

  const startTileLoad = (st) => {
    if (!st.enc) {
      st.img.src = st.url;
      st.img.setAttribute("src", st.url);
      if (st.img.complete && Number(st.img.naturalWidth) > 0 && Number(st.img.naturalHeight) > 0) {
        st.onLoad();
      }
      return;
    }
    const cached = encThumbs?.get?.(st.url);
    if (cached) {
      const thumbUrl = createObjectUrl(cached);
      if (thumbUrl) {
        st.thumbUrl = thumbUrl;
        st.img.src = thumbUrl;
        st.img.setAttribute("src", thumbUrl);
      }
    }
    if (encIo) {
      encTileByEl.set(st.el, st);
      encIo.observe(st.el);
    } else {
      enqueueEncTile(st);
    }
  };

  const paintGallery = (board, { isRefresh = false } = {}) => {
    const items = galleryItems(board, resolve, { rectOf, sizeOf });
    const nextKey = items.map(tileKeyOf).join("\n");
    if (isRefresh && prevGalleryKey !== null && prevGalleryKey === nextKey) {
      const byKey = new Map(items.map((it) => [tileKeyOf(it), it]));
      for (const st of galleryTiles) {
        const it = byKey.get(tileKeyOf(st));
        if (it) updateTileLabel(st, it.name || "Image");
      }
      return;
    }

    if (isRefresh && galleryStage && items.length > 0) {
      const myGen = galleryGen;
      const byKey = new Map(galleryTiles.map((st) => [tileKeyOf(st), st]));
      const wantedKeys = new Set(items.map(tileKeyOf));
      for (const st of galleryTiles) {
        if (!wantedKeys.has(tileKeyOf(st))) disposeTile(st);
      }
      for (const key of [...failedKeys]) {
        if (!wantedKeys.has(key)) failedKeys.delete(key);
      }
      const nextTiles = [];
      const addedTiles = [];
      for (const it of items) {
        const key = tileKeyOf(it);
        const existing = byKey.get(key);
        if (existing) {
          updateTileLabel(existing, it.name || "Image");
          nextTiles.push(existing);
        } else if (!failedKeys.has(key)) {
          const st = mountTile(it, myGen, galleryStage);
          nextTiles.push(st);
          addedTiles.push(st);
        }
      }
      galleryTiles = nextTiles;
      prevGalleryKey = nextKey;
      applyGalleryLayout();
      if (addedTiles.some((st) => st.enc)) ensureEncIo(myGen);
      for (const st of addedTiles) startTileLoad(st);
      return;
    }

    teardownGallery();
    prevGalleryKey = nextKey;
    body.style.minWidth = "";
    body.style.minHeight = "";
    body.replaceChildren();

    if (!items.length) {
      body.textContent = "No images on this board";
      return;
    }

    const myGen = galleryGen;
    const stage = doc.createElement("div");
    stage.className = "pxd-later__gallery";
    body.append(stage);
    galleryStage = stage;

    if (items.some((it) => isEncryptedUploadUrl(it.url))) ensureEncIo(myGen);
    for (const it of items) galleryTiles.push(mountTile(it, myGen, stage));
    applyGalleryLayout();
    for (const st of galleryTiles) startTileLoad(st);

    const RO = getRO();
    if (typeof RO === "function") {
      try {
        resizeObs = new RO(() => {
          if (mode !== "gallery" || myGen !== galleryGen) return;
          const nextW = measureGalleryWidth();
          if (nextW > 0 && nextW !== lastLayoutWidth) applyGalleryLayout();
        });
        resizeObs.observe(body);
      } catch {
        resizeObs = null;
      }
    }
  };

  const paint = ({ isRefresh = false } = {}) => {
    const board = getBoard?.();
    if (!board || !mode) {
      teardownGallery();
      body.replaceChildren();
      return;
    }
    if (mode === "gallery") {
      paintGallery(board, { isRefresh });
      return;
    }
    teardownGallery();
    prevGalleryKey = null;
    body.style.minWidth = "";
    body.style.minHeight = "";
    body.replaceChildren();
    if (mode === "timeline") {
      const cards = [...board.items.values()].filter((item) => item.type === "card");
      const axis = timelineAxis(cards, { resolve });
      if (!axis.length) {
        body.textContent = "No dated cards. A card counts as dated when its title or text holds a date attribute (2026-10-03) or a daily page reference.";
        return;
      }
      for (const spot of axis) {
        const node = doc.createElement("div");
        node.className = "pxd-later__tick";
        node.style.left = `${Math.round(spot.x)}px`;
        node.textContent = spot.title || spot.uid;
        body.append(node);
      }
      return;
    }
    const graph = derivedGraph(board);
    const pos = graphLayout(graph.nodes, graph.links);
    if (!pos.size) {
      body.textContent = "No cards to graph";
      return;
    }
    let spread = Math.min(6, Math.max(1, pos.size * 0.26));
    {
      // PL-6: keep the whole graph inside the overlay when it has a measured size; below the floor it scrolls.
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of pos.values()) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
      const availW = (box.clientWidth || 0) - 24;
      const availH = (box.clientHeight || 0) - (bar.offsetHeight || 0) - 24;
      if (availW > 300 && x1 - x0 > 0) spread = Math.min(spread, (availW - 220) / (x1 - x0));
      if (availH > 200 && y1 - y0 > 0) spread = Math.min(spread, (availH - 80) / (y1 - y0));
      spread = Math.max(0.35, spread);
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pos.values()) {
      minX = Math.min(minX, p.x * spread);
      minY = Math.min(minY, p.y * spread);
      maxX = Math.max(maxX, p.x * spread);
      maxY = Math.max(maxY, p.y * spread);
    }
    const at = (p) => ({ x: Math.round(110 + p.x * spread - minX), y: Math.round(40 + p.y * spread - minY) });
    const width = Math.round(maxX - minX + 220);
    const height = Math.round(maxY - minY + 80);
    body.style.minWidth = `${width}px`;
    body.style.minHeight = `${height}px`;
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pxd-later__links");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    for (const [from, to] of graph.links) {
      const a = pos.get(from);
      const b = pos.get(to);
      if (!a || !b) continue;
      const pa = at(a);
      const pb = at(b);
      const line = doc.createElementNS(SVG_NS, "line");
      line.setAttribute("class", "pxd-later__link");
      line.setAttribute("x1", String(pa.x));
      line.setAttribute("y1", String(pa.y));
      line.setAttribute("x2", String(pb.x));
      line.setAttribute("y2", String(pb.y));
      svg.append(line);
    }
    body.append(svg);
    for (const [uid, p] of pos) {
      const node = doc.createElement("div");
      node.className = "pxd-later__node";
      const spot = at(p);
      node.style.left = `${spot.x}px`;
      node.style.top = `${spot.y}px`;
      node.style.transform = "translate(-50%, -50%)";
      node.textContent = cardLabel(board.items.get(uid), resolve) || uid;
      body.append(node);
    }
  };

  return {
    open(next) {
      if (!TITLES[next]) return false;
      const wasOpen = Boolean(mode);
      const switching = mode !== next;
      if (!wasOpen) prevFocus = doc?.activeElement || null;
      mode = next;
      title.textContent = TITLES[next];
      box.classList.toggle("pxd-later--gallery", mode === "gallery");
      box.hidden = false;
      if (switching) {
        knownAspects.clear();
        prevGalleryKey = null;
      }
      attachDocEscape();
      paint({ isRefresh: false });
      focusEl(close);
      return true;
    },
    close() {
      closeState();
    },
    refresh() {
      if (mode) paint({ isRefresh: true });
    },
    isOpen: () => Boolean(mode),
    mode: () => mode,
    dispose() {
      closeState();
      offs.splice(0).forEach((off) => off());
      box.remove();
    },
  };
}

export function mountPrintSheet(doc, board) {
  const sheet = doc.createElement("div");
  sheet.className = "pxd-print";
  for (const page of printPages(board)) {
    const section = doc.createElement("section");
    section.className = "pxd-print__page";
    section.dataset.uid = page.uid;
    const heading = doc.createElement("h1");
    heading.textContent = page.title;
    section.append(heading);
    sheet.append(section);
  }
  return sheet;
}
