// R7 A1-b: `+ N more` unfolds the tile in place. One overlay element sits over the tile's own rectangle and grows from
// it (clip, 160 ms; none under reduced motion): the header (glyph, name, count) stays where the tile's is, the chip grid
// continues in the same look, deeper boards follow as groups under their parent's name, and the footer line stays at
// the bottom. Built once per unfold from the index (no Roam read); the filter rebuilds the body from memory.
//
// Depth reads as groups, not per-chip indent: the first grid is the tile's own chips continued (direct boards, in the
// tile's order), so unfolding only reveals more of what was there; each board that holds boards then gets a small
// group header with its boards in the same column grid, indented with a guide line by depth. Per-chip indent inside a
// multi-column grid breaks the columns, which reads worse at 100 boards.

export const UNFOLD_MAX = 300;
export const UNFOLD_MS = 160;
export const UNFOLD_MIN_W = 340;
export const UNFOLD_MAX_W = 760;
export const UNFOLD_CHIP_MIN_W = 150;
export const UNFOLD_MAX_SHARE = 0.7;
const HEAD_H = 34;
const CHIP_H = 24;
const GAP = 5;
const PAD = 8;
const FOOT_H = 24;
const GROUP_HEAD_H = 22;
const MARGIN = 8;

const lower = (s) => String(s ?? "").toLowerCase();
// Sizes come from the layout and the canvas box; a hidden map can report 0 or NaN. Everything below works on finite numbers.
const fin = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// The first grid (direct boards) and one group per board that holds boards, in tree order. `items` are
// [{ uid, depth, parent }] in tree order (nestedTree plus each entry's parent).
export function unfoldSections(items) {
  const list = Array.isArray(items) ? items : [];
  const kids = new Map();
  for (const it of list) {
    if (it.depth <= 1) continue;
    if (!kids.has(it.parent)) kids.set(it.parent, []);
    kids.get(it.parent).push(it.uid);
  }
  const top = list.filter((it) => it.depth <= 1).map((it) => it.uid);
  const groups = [];
  for (const it of list) if (kids.has(it.uid)) groups.push({ owner: it.uid, depth: it.depth, kids: kids.get(it.uid) });
  return { top, groups };
}

// Filter words against names: the matches, and every board above a match so it stays visible.
export function unfoldVisible(items, query, nameOf = (it) => it.name) {
  const words = lower(query).split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const byUid = new Map((items || []).map((it) => [it.uid, it]));
  const matches = new Set();
  const visible = new Set();
  for (const it of items || []) {
    const name = lower(nameOf(it));
    if (!words.every((w) => name.includes(w))) continue;
    matches.add(it.uid);
    let up = it;
    while (up && !visible.has(up.uid)) {
      visible.add(up.uid);
      up = byUid.get(up.parent);
    }
  }
  return { matches, visible };
}

export function unfoldCols(w) {
  return Math.max(2, Math.min(12, Math.floor((fin(w, UNFOLD_MIN_W) - 2 * PAD + GAP) / (UNFOLD_CHIP_MIN_W + GAP)) || 2));
}

// The unfolded height from the sections (no layout read).
export function unfoldHeight(sections, cols, { less = true } = {}) {
  const rows = (n) => Math.ceil(n / cols);
  let h = HEAD_H + PAD + rows(sections.top.length) * (CHIP_H + GAP);
  for (const g of sections.groups) h += GROUP_HEAD_H + rows(g.kids.length) * (CHIP_H + GAP);
  if (less) h += CHIP_H + GAP;
  return h + PAD + FOOT_H;
}

// Where the unfolded tile goes: over the tile, growing down and right; shifted left or flipped up when there is no
// room; at most UNFOLD_MAX_SHARE of the view tall (it scrolls inside). A tile smaller than UNFOLD_MIN_W on screen gets a
// readable fixed width anchored to its corner. `clip` is the tile's rectangle inside it, where the growth starts.
export function placeUnfold({ tile: rawTile, view, height: rawHeight, top: rawTop = 0 }) {
  const tile = { x: fin(rawTile?.x), y: fin(rawTile?.y), w: Math.max(0, fin(rawTile?.w)), h: Math.max(0, fin(rawTile?.h)) };
  const height = Math.max(0, fin(rawHeight));
  const top = fin(rawTop);
  const vw = Math.max(1, fin(view?.w, 1));
  const vh = Math.max(1, fin(view?.h, 1));
  const w = Math.max(1, Math.round(Math.min(Math.max(tile.w, UNFOLD_MIN_W), UNFOLD_MAX_W, vw - 2 * MARGIN)));
  const maxH = Math.round(vh * UNFOLD_MAX_SHARE);
  const h = Math.round(Math.min(height, maxH));
  let x = tile.x;
  if (x + w > vw - MARGIN) x = vw - MARGIN - w;
  if (x < MARGIN) x = MARGIN;
  let y = Math.max(tile.y, top + MARGIN);
  if (y + h > vh - MARGIN) {
    const flipped = tile.y + tile.h - h;
    y = flipped >= top + MARGIN ? flipped : Math.max(top + MARGIN, vh - MARGIN - h);
  }
  x = Math.round(x);
  y = Math.round(y);
  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  const clip = {
    top: clamp(tile.y - y, h),
    left: clamp(tile.x - x, w),
    right: clamp(x + w - (tile.x + tile.w), w),
    bottom: clamp(y + h - (tile.y + tile.h), h),
  };
  return { x, y, w, h, scroll: height > maxH, clip, cols: unfoldCols(w) };
}

const insetOf = (c) => `inset(${c.top}px ${c.right}px ${c.bottom}px ${c.left}px round 8px)`;

// `owner` { uid, name, dim, count, foot }; `items` [{ uid, depth, parent, name, dim, color, cards, sub }] in tree order;
// `tile` and `view` in the Atlas root's pixels. Callbacks: onOpen(uid), onMenu(uid, { x, y }), onRename(uid, title)
// -> Promise<boolean>, onFolded().
export function createUnfold({
  doc,
  root,
  before = null,
  tile,
  view,
  top = 0,
  owner,
  items,
  filterMin = 12,
  motion = true,
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  onOpen = () => {},
  onMenu = () => {},
  onRename = null,
  onFolded = () => {},
} = {}) {
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const all = (items || []).slice();
  const byUid = new Map(all.map((it) => [it.uid, it]));
  let query = "";
  let folded = false;
  let foldOff = null;
  let renaming = null;
  let active = null;

  const dim = el("div", "pxd-atlas__unfold-dim");
  const box = el("div", "pxd-atlas__unfold");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", `Boards inside ${owner.name}`);
  box.dataset.owner = owner.uid;
  const head = el("div", "pxd-atlas__unfold-head", box);
  el("span", "pxd-atlas__unfold-glyph", head).setAttribute("aria-hidden", "true");
  const nameEl = el("span", `pxd-atlas__unfold-name${owner.dim ? " pxd-atlas__unfold-name--dim" : ""}`, head, owner.name);
  let input = null;
  if (all.length > filterMin) {
    input = el("input", "pxd-atlas__unfold-filter", head);
    input.type = "text";
    input.setAttribute("placeholder", "Filter boards");
    input.setAttribute("aria-label", "Filter boards");
    input.setAttribute("spellcheck", "false");
    input.addEventListener("input", () => { query = input.value; build(); });
  }
  const countEl = el("span", "pxd-atlas__unfold-count", head, String(owner.count));
  const body = el("div", "pxd-atlas__unfold-body", box);
  body.setAttribute("role", "listbox");
  body.setAttribute("aria-label", "Boards");
  const footEl = el("div", "pxd-atlas__unfold-foot", box, owner.foot || "");
  let pendingItems = null;

  let chips = [];
  let place = null;

  function chip(parent, it, matched) {
    const b = el("button", `pxd-atlas__unfold-chip${matched ? " pxd-atlas__unfold-chip--match" : ""}`, parent);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("role", "option");
    b.dataset.uid = it.uid;
    const dot = el("span", `pxd-atlas__unfold-dot${it.color ? " pxd-atlas__unfold-dot--color" : ""}`, b);
    if (it.color) dot.style.setProperty?.("--pxd-unfold-dot", `var(--pxd-${it.color}-line)`);
    dot.setAttribute("aria-hidden", "true");
    el("span", `pxd-atlas__unfold-chip-name${it.dim ? " pxd-atlas__unfold-chip-name--dim" : ""}`, b, it.name);
    if (it.sub > 0) el("span", "pxd-atlas__unfold-sub", b, `▸ ${it.sub}`);
    if (Number.isFinite(it.cards) && it.cards >= 0) el("span", "pxd-atlas__unfold-cards", b, String(it.cards));
    b.title = it.sub > 0 ? `${it.name} (${it.sub} boards inside)` : it.name;
    chips.push(b);
    return b;
  }

  function sections() {
    const seen = unfoldVisible(all, query, (it) => it.name);
    const shown = seen ? all.filter((it) => seen.visible.has(it.uid)) : all;
    return { secs: unfoldSections(shown.slice(0, UNFOLD_MAX)), matches: seen?.matches || null, cut: Math.max(0, shown.length - UNFOLD_MAX) };
  }

  function build() {
    const keep = active;
    body.replaceChildren();
    chips = [];
    const { secs, matches, cut } = sections();
    const cols = place?.cols || unfoldCols(Math.max(tile.w, UNFOLD_MIN_W));
    const grid = (parent, uids) => {
      const g = el("div", "pxd-atlas__unfold-grid", parent);
      g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      for (const uid of uids) chip(g, byUid.get(uid), Boolean(matches?.has(uid)));
      return g;
    };
    if (secs.top.length) grid(body, secs.top);
    for (const g of secs.groups) {
      const it = byUid.get(g.owner);
      const wrap = el("div", "pxd-atlas__unfold-group", body);
      wrap.dataset.owner = g.owner;
      wrap.style.setProperty?.("--pxd-unfold-depth", String(Math.max(0, g.depth - 1)));
      const gh = el("div", "pxd-atlas__unfold-ghead", wrap);
      const dot = el("span", `pxd-atlas__unfold-dot${it?.color ? " pxd-atlas__unfold-dot--color" : ""}`, gh);
      if (it?.color) dot.style.setProperty?.("--pxd-unfold-dot", `var(--pxd-${it.color}-line)`);
      el("span", "pxd-atlas__unfold-gname", gh, `Inside ${it?.name || "board"}`);
      grid(wrap, g.kids);
    }
    if (!chips.length) el("div", "pxd-atlas__unfold-empty", body, "No boards match");
    if (cut > 0) el("div", "pxd-atlas__unfold-cut", body, `${cut} more; type to filter`);
    const less = el("button", "pxd-atlas__unfold-less", body, "Show less");
    less.type = "button";
    less.tabIndex = -1;
    setActive(chips.find((c) => c.dataset.uid === keep) ? keep : chips[0]?.dataset.uid ?? null, { focus: false });
  }

  function setActive(uid, { focus = true } = {}) {
    active = uid;
    for (const c of chips) {
      const on = c.dataset.uid === uid;
      c.classList.toggle("pxd-atlas__unfold-chip--active", on);
      c.setAttribute("aria-selected", on ? "true" : "false");
      c.tabIndex = on ? 0 : -1;
      if (on && focus) {
        try { c.focus({ preventScroll: true }); } catch { c.focus?.(); }
        try { c.scrollIntoView?.({ block: "nearest" }); } catch { /* layout */ }
      }
    }
  }

  // Two-dimensional arrows over the visible chips, from their boxes (read on a key press only).
  function step(dir) {
    if (!chips.length) return;
    const at = Math.max(0, chips.findIndex((c) => c.dataset.uid === active));
    if (dir === "left" || dir === "right") {
      const next = chips[Math.max(0, Math.min(chips.length - 1, at + (dir === "right" ? 1 : -1)))];
      setActive(next.dataset.uid);
      return;
    }
    const rect = (c) => { try { return c.getBoundingClientRect(); } catch { return null; } };
    const from = rect(chips[at]);
    const down = dir === "down";
    let best = null;
    let bestScore = Infinity;
    if (from && (from.width || from.height)) {
      const cx = from.left + from.width / 2;
      for (let i = 0; i < chips.length; i += 1) {
        if (i === at) continue;
        const r = rect(chips[i]);
        if (!r) continue;
        const dy = down ? r.top - from.top : from.top - r.top;
        if (dy <= 1) continue;
        const score = dy * 4 + Math.abs(r.left + r.width / 2 - cx);
        if (score < bestScore) { bestScore = score; best = chips[i]; }
      }
    } else {
      // No layout (tests, a hidden box): one row is `cols` chips.
      const cols = place?.cols || 2;
      best = chips[at + (down ? cols : -cols)] || null;
    }
    if (best) setActive(best.dataset.uid);
  }

  function rename(uid) {
    if (typeof onRename !== "function") return false;
    const c = chips.find((x) => x.dataset.uid === uid);
    if (!c) return false;
    endRename(true);
    setActive(uid, { focus: false });
    const it = byUid.get(uid);
    const field = el("input", "pxd-atlas__unfold-rename", c);
    field.type = "text";
    field.setAttribute("aria-label", "Board name");
    field.setAttribute("placeholder", "Untitled");
    field.setAttribute("spellcheck", "false");
    field.value = it?.dim ? "" : it?.name || "";
    field.addEventListener("blur", () => { if (renaming?.field === field) endRename(true); });
    renaming = { uid, field, original: field.value };
    c.classList.add("pxd-atlas__unfold-chip--renaming");
    try { field.focus({ preventScroll: true }); } catch { field.focus?.(); }
    try { field.select?.(); } catch { /* selection */ }
    return true;
  }
  function endRename(commit) {
    const r = renaming;
    if (!r) return false;
    renaming = null;
    const clean = String(r.field.value ?? "").replace(/\s+/g, " ").trim();
    const c = r.field.parentElement;
    try { r.field.remove(); } catch { /* gone */ }
    c?.classList?.remove("pxd-atlas__unfold-chip--renaming");
    if (commit && clean && clean !== r.original) {
      const it = byUid.get(r.uid);
      void Promise.resolve(onRename(r.uid, clean)).then((ok) => {
        if (!ok || !it) return;
        it.name = clean;
        it.dim = false;
        const span = c?.querySelector?.(".pxd-atlas__unfold-chip-name");
        if (span) { span.textContent = clean; span.classList.remove("pxd-atlas__unfold-chip-name--dim"); }
      }).catch(() => {});
    }
    setActive(r.uid);
    if (pendingItems) {
      const p = pendingItems;
      pendingItems = null;
      setItems(p.items, p.owner);
    }
    return true;
  }

  // R7 A3: new items from the index (a rename, a background refresh) while it stays open: the filter, the active chip,
  // the keyboard and the scroll stay. A rename in progress keeps its field; the items apply when it ends.
  function setItems(next, nextOwner = null) {
    if (folded) return;
    if (renaming) { pendingItems = { items: next, owner: nextOwner }; return; }
    all.length = 0;
    all.push(...(next || []));
    byUid.clear();
    for (const it of all) byUid.set(it.uid, it);
    if (nextOwner) {
      nameEl.textContent = nextOwner.name;
      nameEl.classList.toggle("pxd-atlas__unfold-name--dim", Boolean(nextOwner.dim));
      countEl.textContent = String(nextOwner.count);
      footEl.textContent = nextOwner.foot || "";
    }
    const chipFocused = chips.includes(doc.activeElement);
    const top = box.scrollTop;
    build();
    box.scrollTop = top;
    if (chipFocused) {
      const c = chips.find((x) => x.dataset.uid === active);
      try { c?.focus?.({ preventScroll: true }); } catch { c?.focus?.(); }
    }
  }

  // R8 M1-a/M1-b: counts read since it opened (a chip that had none, a count that moved): the text changes in place, no
  // chip is rebuilt, so focus, hover, the filter and the scroll stay. A chip shows a count once its board is read.
  function setCounts(next, nextOwner = null) {
    if (folded) return;
    for (const n of next || []) {
      const it = byUid.get(n?.uid);
      if (!it) continue;
      it.cards = n.cards;
    }
    for (const c of chips) {
      const it = byUid.get(c.dataset.uid);
      if (!it) continue;
      const want = Number.isFinite(it.cards) && it.cards >= 0 ? String(it.cards) : null;
      let span = c.querySelector(".pxd-atlas__unfold-cards");
      if (want == null) { span?.remove(); continue; }
      if (span) { if (span.textContent !== want) span.textContent = want; continue; }
      span = el("span", "pxd-atlas__unfold-cards", null, want);
      const field = c.querySelector(".pxd-atlas__unfold-rename");
      if (field) c.insertBefore(span, field);
      else c.append(span);
    }
    if (nextOwner) {
      const count = String(nextOwner.count);
      if (countEl.textContent !== count) countEl.textContent = count;
      const foot = nextOwner.foot || "";
      if (footEl.textContent !== foot) footEl.textContent = foot;
    }
  }

  // R8 M1-b: the map's canvas changed size (a sidebar opened, the window resized) and the camera moved the tile: the box
  // goes back over its tile at once (no ease), keeping its columns, filter, active chip and scroll.
  function relocate(nextTile, nextView) {
    if (folded || !place || !nextTile || !nextView) return;
    const cols = place.cols;
    const top0 = box.scrollTop;
    const next = placeUnfold({ tile: nextTile, view: nextView, top, height: unfoldHeight(sections().secs, cols) });
    place = { ...next, cols };
    box.style.transform = `translate(${place.x}px, ${place.y}px)`;
    box.style.width = `${place.w}px`;
    box.style.height = `${place.h}px`;
    box.classList.toggle("pxd-atlas__unfold--scroll", Boolean(place.scroll));
    box.scrollTop = top0;
  }

  // Keys while unfolded. true: the key was the unfold's.
  function onKey(ev) {
    if (folded) return false;
    const t = ev.target;
    const key = ev.key;
    if (renaming && t === renaming.field) {
      ev.stopPropagation?.();
      if (ev.isComposing || ev.keyCode === 229) return true;
      if (key === "Enter") {
        ev.preventDefault?.();
        if (String(renaming.field.value ?? "").trim()) endRename(true);
        else renaming.field.setAttribute("aria-invalid", "true");
      } else if (key === "Escape") {
        ev.preventDefault?.();
        endRename(false);
      }
      return true;
    }
    if (ev.isComposing || ev.keyCode === 229) {
      if (box.contains(t)) { ev.stopPropagation?.(); return true; }
      return false;
    }
    const arrows = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    const inField = t === input;
    if (key === "Escape") {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      fold();
      return true;
    }
    if (key === "Enter") {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (t?.classList?.contains?.("pxd-atlas__unfold-less")) fold();
      else if (active) pick(active);
      return true;
    }
    if (arrows[key] && (!inField || key === "ArrowDown" || key === "ArrowUp")) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      step(arrows[key]);
      return true;
    }
    // R8 M1-b: the menu key (or Shift+F10) opens the active chip's menu, as a right-click does.
    if ((key === "ContextMenu" || (key === "F10" && ev.shiftKey)) && !inField && active) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      const c = chips.find((x) => x.dataset.uid === active);
      let r = null;
      try { r = c?.getBoundingClientRect?.() || null; } catch { r = null; }
      onMenu(active, { x: r ? r.left + Math.min(24, r.width / 2) : 0, y: r ? r.top + r.height : 0 });
      return true;
    }
    if (key === "F2" && !inField) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (active) rename(active);
      return true;
    }
    if (box.contains(t)) { ev.stopPropagation?.(); return true; }
    return false;
  }

  function pick(uid) {
    if (!uid) return;
    fold({ animate: false });
    onOpen(uid);
  }

  box.addEventListener("click", (ev) => {
    if (folded || renaming?.field === ev.target) return;
    if (ev.target?.closest?.(".pxd-atlas__unfold-less")) { fold(); return; }
    const c = ev.target?.closest?.(".pxd-atlas__unfold-chip");
    if (c && box.contains(c)) pick(c.dataset.uid);
  });
  box.addEventListener("contextmenu", (ev) => {
    ev.preventDefault?.();
    ev.stopPropagation?.();
    const c = ev.target?.closest?.(".pxd-atlas__unfold-chip");
    if (!c || folded) return;
    setActive(c.dataset.uid, { focus: false });
    onMenu(c.dataset.uid, { x: ev.clientX, y: ev.clientY });
  });
  // The press look of a tile: the chip under the pointer shows it until the release.
  box.addEventListener("pointerdown", (ev) => {
    ev.stopPropagation?.();
    const c = ev.target?.closest?.(".pxd-atlas__unfold-chip");
    if (c && ev.button === 0) c.classList.add("pxd-atlas__unfold-chip--pressed");
  });
  const unpress = () => { for (const c of chips) c.classList.remove("pxd-atlas__unfold-chip--pressed"); };
  box.addEventListener("pointerup", unpress);
  box.addEventListener("pointerleave", unpress);
  box.addEventListener("wheel", (ev) => { ev.stopPropagation?.(); }, { passive: true });

  function mount() {
    build();
    const secs = sections().secs;
    const cols0 = unfoldCols(Math.max(tile.w, UNFOLD_MIN_W));
    place = placeUnfold({ tile, view, top, height: unfoldHeight(secs, cols0) });
    if (place.cols !== cols0) {
      build();
      place = { ...placeUnfold({ tile, view, top, height: unfoldHeight(secs, place.cols) }), cols: place.cols };
    }
    box.style.transform = `translate(${place.x}px, ${place.y}px)`;
    box.style.width = `${place.w}px`;
    box.style.height = `${place.h}px`;
    if (place.scroll) box.classList.add("pxd-atlas__unfold--scroll");
    if (before && before.parentNode === root) {
      root.insertBefore(dim, before);
      root.insertBefore(box, before);
    } else {
      root.append(dim);
      root.append(box);
    }
    if (motion) {
      box.style.clipPath = insetOf(place.clip);
      box.classList.add("pxd-atlas__unfold--grow");
      // Two frames: the start clip paints, then the transition runs to the full box.
      later(() => { if (!folded) box.style.clipPath = "inset(0px 0px 0px 0px round 8px)"; }, 16);
    }
    const first = input || chips.find((c) => c.dataset.uid === active);
    try { first?.focus?.({ preventScroll: true }); } catch { first?.focus?.(); }
  }

  function fold({ animate = true } = {}) {
    if (folded) return false;
    folded = true;
    endRename(false);
    const done = () => {
      foldOff = null;
      try { box.remove(); } catch { /* gone */ }
      try { dim.remove(); } catch { /* gone */ }
      onFolded();
    };
    dim.classList.add("pxd-atlas__unfold-dim--out");
    if (motion && animate && place) {
      box.style.clipPath = insetOf(place.clip);
      foldOff = later(done, UNFOLD_MS);
    } else done();
    return true;
  }

  mount();

  return {
    el: box,
    dim,
    owner: owner.uid,
    isOpen: () => !folded,
    place: () => (place ? { ...place, clip: { ...place.clip } } : null),
    active: () => active,
    chips: () => chips.map((c) => c.dataset.uid),
    setActive: (uid) => setActive(uid),
    // R7 A2: the tile's focus ring, drawn on the box's own edge while it is unfolded (the canvas ring around the tile
    // showed past the box's corner). Inside the edge, so the grow clip never cuts it.
    setFocus(on) { box.classList.toggle("pxd-atlas__unfold--focus", Boolean(on)); },
    rename,
    setItems,
    setCounts,
    relocate,
    filter(text) {
      query = String(text ?? "");
      if (input) input.value = query;
      build();
    },
    onKey,
    fold,
    // Ends without the reverse ease (the view closing).
    dispose() {
      if (foldOff) { foldOff(); foldOff = null; }
      if (!folded) fold({ animate: false });
      else {
        try { box.remove(); } catch { /* gone */ }
        try { dim.remove(); } catch { /* gone */ }
      }
    },
  };
}
