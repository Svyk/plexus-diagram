// HEP-8: First-class Gallery view overlay for boards, followed sections, and query cards.
// Read-only: zero graph writes. Covers load lazily via IntersectionObserver only for visible tiles.

import { sharedEncThumbs } from "../host/enc-thumbs.js";
import { galleryCards, gallerySources } from "../model/gallery.js";

const TIMES_QUERY = "[:find ?u ?c ?e :in $ [?u ...] :where [?b :block/uid ?u] [(get-else $ ?b :create/time 0) ?c] [(get-else $ ?b :edit/time 0) ?e]]";
const SORT_OPTIONS = [
  ["title", "Title"],
  ["created", "Created"],
  ["edited", "Edited"],
];

export function mountGallery({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis,
  root,
  host = null,
  getBoard,
  coverSource = null,
  plexusCover = null,
  encThumbs = sharedEncThumbs(),
  queryUidsFor = null,
  onQuickLook = null,
  onGoToCard = null,
  onClose = null,
  IntersectionObserver: InjectedIO,
  ResizeObserver: InjectedRO,
} = {}) {
  const urlApi = () => win?.URL || doc?.defaultView?.URL || globalThis.URL;
  const getIO = () => (InjectedIO !== undefined ? InjectedIO : (win?.IntersectionObserver || globalThis.IntersectionObserver));
  const getRO = () => (InjectedRO !== undefined ? InjectedRO : (win?.ResizeObserver || globalThis.ResizeObserver));

  const box = doc.createElement("div");
  box.className = "pxd-gallery pxd-chrome";
  root?.append(box);

  const bar = doc.createElement("div");
  bar.className = "pxd-gallery__bar";
  box.append(bar);

  const sourceLabel = doc.createElement("span");
  sourceLabel.className = "pxd-gallery__label";
  sourceLabel.textContent = "Show";
  bar.append(sourceLabel);

  const sourceSelect = doc.createElement("select");
  sourceSelect.className = "pxd-gallery__source";
  sourceSelect.setAttribute("aria-label", "Filter by source");
  bar.append(sourceSelect);

  const sortLabel = doc.createElement("span");
  sortLabel.className = "pxd-gallery__label";
  sortLabel.textContent = "Sort";
  bar.append(sortLabel);

  const sortSelect = doc.createElement("select");
  sortSelect.className = "pxd-gallery__sort";
  sortSelect.setAttribute("aria-label", "Sort cards");
  for (const [value, text] of SORT_OPTIONS) {
    const opt = doc.createElement("option");
    opt.value = value;
    opt.textContent = text;
    sortSelect.append(opt);
  }
  bar.append(sortSelect);

  const dirBtn = doc.createElement("button");
  dirBtn.type = "button";
  dirBtn.className = "pxd-btn pxd-gallery__dir";
  dirBtn.setAttribute("aria-label", "Sort direction");
  bar.append(dirBtn);

  const countEl = doc.createElement("span");
  countEl.className = "pxd-gallery__count";
  bar.append(countEl);

  const grid = doc.createElement("div");
  grid.className = "pxd-gallery__grid";
  box.append(grid);

  const offs = [];
  const paintOffs = [];
  const listen = (el, type, fn, bucket = offs) => {
    el?.addEventListener?.(type, fn);
    bucket.push(() => el?.removeEventListener?.(type, fn));
  };
  const stop = (event) => event.stopPropagation?.();
  for (const type of ["pointerdown", "pointerup", "click", "dblclick", "wheel", "contextmenu"]) {
    listen(box, type, stop);
  }

  let open = false;
  let scope = "all";
  let sectionUid = null;
  let queryCardUid = null;
  let explicitQueryUids = null;
  let sort = "title";
  let dir = "asc";
  let gen = 0;
  let io = null;
  const tileByEl = new Map();
  const objectUrls = new Set();
  const timeMeta = new Map();

  const createObjectUrl = (blob) => {
    const u = urlApi()?.createObjectURL?.(blob);
    if (u) objectUrls.add(u);
    return u || "";
  };

  const revokeAllObjectUrls = () => {
    const api = urlApi();
    for (const u of objectUrls) {
      try { api?.revokeObjectURL?.(u); } catch { /* gone */ }
    }
    objectUrls.clear();
  };

  const disconnectIo = () => {
    try { io?.disconnect?.(); } catch { /* gone */ }
    io = null;
    tileByEl.clear();
  };

  const updateDirBtn = () => {
    dirBtn.textContent = dir === "desc" ? "↓" : "↑";
    dirBtn.setAttribute("data-dir", dir);
    dirBtn.setAttribute("aria-label", dir === "desc" ? "Sort descending" : "Sort ascending");
  };
  updateDirBtn();

  const place = () => {
    const toolbar = root?.querySelector?.(".pxd-toolbar");
    if (!toolbar || typeof toolbar.getBoundingClientRect !== "function" || typeof root.getBoundingClientRect !== "function") return;
    const top = toolbar.getBoundingClientRect().bottom - root.getBoundingClientRect().top;
    if (top > 0) box.style.top = `${Math.ceil(top)}px`;
  };

  const readTimes = (board, extraUids = []) => {
    if (typeof host?.q !== "function") return;
    const missing = [];
    const seen = new Set();
    const want = (uid) => {
      if (!uid || seen.has(uid) || timeMeta.has(uid)) return;
      seen.add(uid);
      missing.push(uid);
    };
    if (board?.items) {
      for (const item of board.items.values()) {
        if (item?.type !== "card") continue;
        want(item.uid);
        if (item.target?.uid) want(item.target.uid);
      }
    }
    for (const uid of extraUids || []) want(uid);
    if (!missing.length) return;
    let rows = [];
    try { rows = host.q(TIMES_QUERY, missing) || []; } catch { rows = []; }
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 3) continue;
      const uid = String(row[0] || "");
      if (!uid) continue;
      const created = Number(row[1]) || 0;
      const edited = Number(row[2]) || 0;
      timeMeta.set(uid, { created: created > 0 ? created : null, edited: edited > 0 ? edited : null });
    }
    for (const uid of missing) {
      if (!timeMeta.has(uid)) timeMeta.set(uid, { created: null, edited: null });
    }
  };

  const resolveBlock = (uid) => {
    try { return host?.blockString?.(uid) ?? ""; } catch { return ""; }
  };

  const loadTileCover = async (st) => {
    if (!open || st.loaded || st.gen !== gen) return;
    st.loaded = true;
    try { io?.unobserve?.(st.el); } catch { /* gone */ }
    tileByEl.delete(st.el);
    const { cover, coverEl } = st;
    if (!cover || cover.kind === "text") return;

    const mountImg = (src, alt) => {
      if (!src || !open || st.gen !== gen) return false;
      const img = doc.createElement("img");
      img.className = "pxd-gallery__img";
      img.alt = alt || st.card.title || "";
      img.setAttribute("alt", img.alt);
      img.decoding = "async";
      img.draggable = false;
      img.src = src;
      img.setAttribute("src", src);
      coverEl.replaceChildren(img);
      coverEl.classList.add("pxd-gallery__cover--ready");
      return true;
    };

    if (cover.kind === "image") {
      if (!cover.encrypted) {
        mountImg(cover.url, cover.alt);
        return;
      }
      const cached = encThumbs?.get?.(cover.url);
      if (cached) {
        const thumbUrl = createObjectUrl(cached);
        if (thumbUrl) mountImg(thumbUrl, cover.alt);
      }
      if (typeof host?.getFile !== "function") return;
      let file = null;
      try { file = await host.getFile(cover.url); } catch { file = null; }
      if (!file || !open || st.gen !== gen) return;
      void Promise.resolve(encThumbs?.putFromSource?.(cover.url, file)).catch(() => {});
      const fullUrl = createObjectUrl(file);
      if (fullUrl) mountImg(fullUrl, cover.alt);
      return;
    }

    if (cover.kind === "pdf" && coverSource) {
      let src = null;
      try { src = await coverSource.peek?.(cover.url); } catch { src = null; }
      if (!src && open && st.gen === gen && typeof coverSource.make === "function" && coverSource.allow?.(cover.url) !== false && coverSource.busy?.() !== true) {
        try {
          const made = await coverSource.make(cover.url, cover.string || `((${cover.blockUid}))`);
          if (made && typeof made.src === "string") src = made.src;
        } catch { src = null; }
      }
      if (src) mountImg(src, st.card.title);
      return;
    }

    if ((cover.kind === "drawing" || cover.kind === "shape") && cover.coverKey && plexusCover) {
      let src = null;
      try { src = await plexusCover.peek?.(cover.coverKey); } catch { src = null; }
      if (!src && open && st.gen === gen && typeof plexusCover.make === "function" && plexusCover.busy?.() !== true) {
        try {
          const made = await plexusCover.make(cover.coverKey);
          if (made && typeof made.src === "string") src = made.src;
        } catch { src = null; }
      }
      if (src) mountImg(src, st.card.title);
    }
  };

  const ensureIo = (myGen) => {
    if (io) return io;
    const IO = getIO();
    if (typeof IO !== "function") return null;
    io = new IO((entries) => {
      if (!open || myGen !== gen) return;
      for (const entry of entries || []) {
        if (!entry?.isIntersecting) continue;
        const st = tileByEl.get(entry.target);
        if (st) void loadTileCover(st);
      }
    }, { root: box, rootMargin: "200px 0px 200px 0px", threshold: 0 });
    return io;
  };

  const activeSourceValue = () => {
    if (scope === "section" && sectionUid) return `section:${sectionUid}`;
    if (scope === "query" && queryCardUid) return `query:${queryCardUid}`;
    return "all";
  };

  const paint = () => {
    if (!open) return;
    gen += 1;
    const myGen = gen;
    disconnectIo();
    revokeAllObjectUrls();
    paintOffs.splice(0).forEach((off) => off());

    const board = getBoard?.() || null;
    const sources = gallerySources(board, { resolve: resolveBlock });
    const wantedValue = activeSourceValue();
    const hasWanted = sources.some((s) => s.id === wantedValue);
    if (!hasWanted && wantedValue !== "all") {
      scope = "all";
      sectionUid = null;
      queryCardUid = null;
      explicitQueryUids = null;
    }

    sourceSelect.replaceChildren();
    for (const s of sources) {
      const opt = doc.createElement("option");
      opt.value = s.id;
      opt.textContent = s.count != null ? `${s.label} (${s.count})` : s.label;
      if (s.id === activeSourceValue()) opt.selected = true;
      sourceSelect.append(opt);
    }
    sourceSelect.value = activeSourceValue();
    sortSelect.value = sort;
    updateDirBtn();

    let resolvedQueryUids = null;
    if (scope === "query") {
      if (Array.isArray(explicitQueryUids)) resolvedQueryUids = explicitQueryUids;
      else if (queryCardUid && typeof queryUidsFor === "function") {
        try { resolvedQueryUids = queryUidsFor(queryCardUid) || []; } catch { resolvedQueryUids = []; }
      } else {
        resolvedQueryUids = [];
      }
    }

    if (sort === "created" || sort === "edited") readTimes(board, resolvedQueryUids);

    const cards = galleryCards(board, {
      scope,
      sectionUid,
      queryCardUid,
      queryUids: resolvedQueryUids,
      sort,
      dir,
      resolve: resolveBlock,
      meta: timeMeta,
    });

    countEl.textContent = `${cards.length} ${cards.length === 1 ? "card" : "cards"}`;
    grid.replaceChildren();

    if (!cards.length) {
      const empty = doc.createElement("div");
      empty.className = "pxd-gallery__empty";
      empty.textContent = scope === "query"
        ? "No matching query results"
        : scope === "section"
          ? "No cards in this section"
          : "No cards on this board";
      grid.append(empty);
      return;
    }

    const observer = ensureIo(myGen);
    for (const card of cards) {
      const tile = doc.createElement("article");
      tile.className = `pxd-gallery__tile${card.color ? ` pxd-c-${card.color}` : ""}`;
      tile.setAttribute("data-uid", card.uid);
      tile.setAttribute("data-cover-kind", card.cover.kind);
      tile.tabIndex = 0;
      tile.setAttribute("role", "button");
      tile.setAttribute("aria-label", card.title);

      const coverEl = doc.createElement("div");
      coverEl.className = `pxd-gallery__cover pxd-gallery__cover--${card.cover.kind}`;
      if (card.cover.kind === "text") {
        const excerpt = doc.createElement("div");
        excerpt.className = "pxd-gallery__excerpt";
        excerpt.textContent = card.cover.excerpt || card.title;
        coverEl.append(excerpt);
      } else {
        const badge = doc.createElement("span");
        badge.className = "pxd-gallery__placeholder";
        badge.textContent = card.cover.kind === "pdf" ? "PDF" : card.cover.kind === "drawing" ? "Drawing" : card.cover.kind === "shape" ? "Shape" : "Image";
        coverEl.append(badge);
      }
      tile.append(coverEl);

      const metaRow = doc.createElement("div");
      metaRow.className = "pxd-gallery__meta";
      const titleEl = doc.createElement("div");
      titleEl.className = "pxd-gallery__title";
      titleEl.textContent = card.title;
      metaRow.append(titleEl);

      if (card.onBoard) {
        const jump = doc.createElement("button");
        jump.type = "button";
        jump.className = "pxd-btn pxd-gallery__jump";
        jump.setAttribute("aria-label", `Go to ${card.title} on board`);
        jump.textContent = "↗";
        listen(jump, "click", (event) => {
          event.preventDefault?.();
          event.stopPropagation?.();
          onGoToCard?.(card);
        }, paintOffs);
        metaRow.append(jump);
      }
      tile.append(metaRow);

      listen(tile, "click", (event) => {
        if (event?.shiftKey) {
          event.preventDefault?.();
          onGoToCard?.(card);
          return;
        }
        onQuickLook?.(card);
      }, paintOffs);

      listen(tile, "keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault?.();
          event.stopPropagation?.();
          if (event.shiftKey) onGoToCard?.(card);
          else onQuickLook?.(card);
        }
      }, paintOffs);

      grid.append(tile);

      if (card.cover.kind !== "text") {
        const st = { el: tile, coverEl, card, cover: card.cover, gen: myGen, loaded: false };
        if (observer) {
          tileByEl.set(tile, st);
          observer.observe(tile);
        } else {
          void loadTileCover(st);
        }
      }
    }
  };

  listen(sourceSelect, "change", () => {
    const val = String(sourceSelect.value || "all");
    explicitQueryUids = null;
    if (val.startsWith("section:")) {
      scope = "section";
      sectionUid = val.slice("section:".length);
      queryCardUid = null;
    } else if (val.startsWith("query:")) {
      scope = "query";
      queryCardUid = val.slice("query:".length);
      sectionUid = null;
    } else {
      scope = "all";
      sectionUid = null;
      queryCardUid = null;
    }
    paint();
  });

  listen(sortSelect, "change", () => {
    const next = String(sortSelect.value || "title");
    if (next === sort) return;
    sort = next;
    dir = next === "title" ? "asc" : "desc";
    paint();
  });

  listen(dirBtn, "click", () => {
    dir = dir === "asc" ? "desc" : "asc";
    paint();
  });

  let resizeObs = null;
  const toolbar = root?.querySelector?.(".pxd-toolbar");
  const RO = getRO();
  if (toolbar && typeof RO === "function") {
    try {
      resizeObs = new RO(() => { if (open) place(); });
      resizeObs.observe(toolbar);
    } catch { resizeObs = null; }
  }

  return {
    el: box,
    open(opts = {}) {
      open = true;
      if (opts && typeof opts === "object" && opts.preserve !== true) {
        if (opts.scope) scope = opts.scope;
        else if (opts.sectionUid) scope = "section";
        else if (opts.queryCardUid || Array.isArray(opts.queryUids)) scope = "query";
        else scope = "all";
        sectionUid = opts.sectionUid || null;
        queryCardUid = opts.queryCardUid || null;
        explicitQueryUids = Array.isArray(opts.queryUids) ? opts.queryUids.slice() : null;
        if (opts.sort) sort = opts.sort;
        if (opts.dir) dir = opts.dir;
      }
      place();
      paint();
    },
    close() {
      if (!open) return;
      open = false;
      gen += 1;
      disconnectIo();
      revokeAllObjectUrls();
      paintOffs.splice(0).forEach((off) => off());
      grid.replaceChildren();
    },
    refresh() {
      if (!open) return;
      paint();
    },
    isOpen: () => open,
    state: () => ({ open, scope, sectionUid, queryCardUid, sort, dir }),
    dispose() {
      open = false;
      gen += 1;
      disconnectIo();
      revokeAllObjectUrls();
      timeMeta.clear();
      try { resizeObs?.disconnect?.(); } catch { /* stub */ }
      resizeObs = null;
      paintOffs.splice(0).forEach((off) => off());
      offs.splice(0).forEach((off) => off());
      box.remove();
      void onClose;
    },
  };
}
