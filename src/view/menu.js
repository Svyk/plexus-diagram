// Context menu component (spec 1.2 D). Renders a menu model (see menu-model.js) inside the root:
// .pxd-menu.pxd-chrome with .pxd-menu__item rows, separators, hints and hover / ArrowRight submenus.
// Coordinates passed to open() are client coordinates; the menu converts them to root space and clamps.
// One delegated click and pointerover listener serve the whole menu, so a close leaves nothing behind.
// R6 M1-a: rows carry icons and a second-line note; a submenu opens after a short hover and stays open while the
// pointer travels toward it (the safe path); typing filters every item, submenus included, and Enter runs the first
// match; a gallery item (item.gallery) shows a component from `galleries` in place of its rows.

import { motionAllowed } from "./motion.js";
import { isComposingKey } from "./editor-keys.js";
import { chromeObstacles, placeNearAnchor, pointAnchor } from "./avoid.js";
import { askAiIcon } from "./ask-icon.js";

const MARGIN = 4;
const HOP = 120;
const ROW_HEIGHT = 28;
const MENU_WIDTH = 200;
const STOP_EVENTS = ["pointerdown", "pointerup", "click", "dblclick", "wheel", "contextmenu", "keydown"];
// Hover: a submenu opens after OPEN_DELAY; a sibling hovered on the way to an open submenu waits AIM_DELAY.
export const OPEN_DELAY = 90;
export const AIM_DELAY = 260;
const CLOSE_EASE = 110;
const FILTER_CAP = 40;

// p inside the triangle (a, b, c), edges included.
export function inTriangle(p, a, b, c) {
  const side = (u, v, w) => (u.x - w.x) * (v.y - w.y) - (v.x - w.x) * (u.y - w.y);
  const d1 = side(p, a, b);
  const d2 = side(p, b, c);
  const d3 = side(p, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

// The pointer moved from `from` to `to`: is it heading into the submenu box `rect` (a client rect)?
export function aimsAt(from, to, rect) {
  if (!from || !to || !rect || !(rect.bottom > rect.top)) return false;
  const right = rect.left >= to.x - 1;
  const edge = right ? rect.left : rect.right;
  if (right ? to.x < from.x : to.x > from.x) return false;
  return inTriangle(to, from, { x: edge, y: rect.top - 6 }, { x: edge, y: rect.bottom + 6 });
}

// Every leaf with its parent labels, in menu order; parents with a gallery count as leaves' parents too.
export function menuLeaves(items, path = []) {
  const out = [];
  for (const item of items || []) {
    if (!item || item.separator) continue;
    if (item.children?.length) out.push(...menuLeaves(item.children, [...path, item]));
    else out.push({ item, path });
  }
  return out;
}

const words = (text) => String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Rank: label starts with the query, a label word starts with it, the label holds it, then a parent's label or
// the item's keywords match. Ties keep menu order. Disabled items stay, shown dimmed; Enter skips them.
export function filterMenu(items, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const ranked = [];
  menuLeaves(items).forEach((leaf, index) => {
    const label = String(leaf.item.label || "").toLowerCase().replace(/[…]/g, "");
    let rank = -1;
    if (label.startsWith(q)) rank = 0;
    else if (words(label).some((w) => w.startsWith(q))) rank = 1;
    else if (label.includes(q)) rank = 2;
    else if (leaf.path.some((p) => String(p.label || "").toLowerCase().startsWith(q))) rank = 3;
    else if (words(leaf.item.keywords).some((w) => w.startsWith(q)) || leaf.path.some((p) => words(p.keywords).some((w) => w.startsWith(q)))) rank = 4;
    if (rank >= 0) ranked.push({ ...leaf, rank, index });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.slice(0, FILTER_CAP);
}

// R10 UI polish: clamp a menu rect inside the visible board viewport, shifting upward before scrolling and only
// capping maxHeight when the menu is genuinely taller than the available board height.
export function clampMenuBox({ x = 0, y = 0, w = MENU_WIDTH, h = ROW_HEIGHT, viewport = null, margin = MARGIN, minHeight = ROW_HEIGHT * 3 } = {}) {
  const vl = Number(viewport?.left) || 0;
  const vt = Number(viewport?.top) || 0;
  const vr = Number(viewport?.right) || 0;
  const vb = Number(viewport?.bottom) || 0;
  const W = vr > vl ? vr - vl : 0;
  const H = vb > vt ? vb - vt : 0;
  let height = h;
  let maxHeight = null;
  let scroll = false;
  if (H && height > H - 2 * margin) {
    height = Math.max(minHeight, H - 2 * margin);
    maxHeight = Math.round(height);
    scroll = true;
  }
  let left = x;
  let top = y;
  if (W && left + w > vr - margin && x - w >= vl + margin) left = x - w;
  if (H && top + height > vb - margin && y - height >= vt + margin) top = y - height;
  if (W) left = Math.max(vl + margin, Math.min(left, vr - w - margin));
  if (H) top = Math.max(vt + margin, Math.min(top, vb - height - margin));
  return { left, top, height, maxHeight, scroll };
}

export function createMenu({ doc = globalThis.document, root, on = {}, timers = null, galleries = null, motion = null } = {}) {
  let menuEl = null;
  let offs = [];
  const entries = new Map(); // element -> { item, level }
  const levels = []; // levels[0] is the top list; deeper levels are open submenus
  let disposed = false;
  let model = [];
  let baseLevel = null;
  let query = "";
  let resultsEl = null;
  let hoverTimer = null;
  let lastOver = null;
  const trail = []; // the last pointer positions over the menu, newest last
  const galleryOffs = [];
  const T = timers || {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
  };
  // Without a timer the hover acts at once (tests that pass {} and any host without timers).
  const later = (fn, ms) => {
    if (typeof T.setTimeout !== "function") { fn(); return null; }
    return T.setTimeout(fn, ms);
  };
  const cancelHover = () => {
    if (hoverTimer != null && typeof T.clearTimeout === "function") T.clearTimeout(hoverTimer);
    hoverTimer = null;
  };

  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const on_ = (target, type, fn, capture) => {
    target.addEventListener(type, fn, capture);
    offs.push(() => target.removeEventListener(type, fn, capture));
  };

  const selectable = (level) => level.rows.filter((row) => !entries.get(row).item.disabled);
  const setActive = (level, row) => {
    for (const r of level.rows) r.classList.toggle("pxd-menu__item--active", r === row);
    level.active = row || null;
    if (row && level.depth === 0 && (menuEl?.classList?.contains("pxd-menu--scroll") || level.results)) row.scrollIntoView?.({ block: "nearest" });
  };
  const closeFrom = (depth) => {
    while (levels.length > depth) {
      const level = levels.pop();
      level.container.style.display = "none";
      level.container.classList?.remove("pxd-menu__sub--open");
      setActive(level, null);
    }
  };

  const placeSub = (sub, row) => {
    const rootRect = root.getBoundingClientRect();
    sub.classList.remove("pxd-menu__sub--left");
    sub.style.top = "0px";
    sub.style.right = "";
    const r = row.getBoundingClientRect();
    const w = sub.offsetWidth || MENU_WIDTH;
    const h = sub.offsetHeight || 0;
    if (menuEl?.classList?.contains("pxd-menu--scroll")) {
      // .pxd-root has contain:layout, so this position:fixed submenu is positioned against the board, not the window.
      // Cap it to the on-screen part of the board and scroll; otherwise the lower rows sit below the window.
      const innerWide = Number(doc.defaultView?.innerWidth) || 0;
      const rightEdge = rootRect.width ? (innerWide ? Math.min(rootRect.right, innerWide) : rootRect.right) : innerWide;
      const fitsRight = !rightEdge || r.right + w <= rightEdge - MARGIN;
      // The class marks the side; the fixed position below sets it, so its right: 100% must not stretch the width.
      if (!fitsRight) { sub.classList.add("pxd-menu__sub--left"); sub.style.right = "auto"; }
      const viewH = doc.defaultView?.innerHeight || 0;
      const viewTop = Math.max(rootRect.top || 0, 0);
      const viewBottom = viewH ? Math.min(rootRect.bottom || viewH, viewH) : (rootRect.bottom || 0);
      const visibleSpan = viewBottom > viewTop ? viewBottom - viewTop : (rootRect.height || 0);
      const available = visibleSpan ? Math.max(ROW_HEIGHT * 3, visibleSpan - 2 * MARGIN) : h;
      const used = h > available && available > 0 ? available : h;
      if (h > available && available > 0) {
        sub.style.maxHeight = `${Math.round(available)}px`;
        sub.style.overflowY = "auto";
        sub.style.overscrollBehavior = "contain";
      } else {
        sub.style.maxHeight = "";
        sub.style.overflowY = "";
        sub.style.overscrollBehavior = "";
      }
      const limitBottom = viewBottom || rootRect.bottom || 0;
      const topVp = visibleSpan ? Math.max(viewTop + MARGIN, Math.min(r.top, limitBottom - MARGIN - used)) : r.top;
      const leftVp = fitsRight ? r.right + 2 : r.left - w - 2;
      sub.style.left = `${Math.round(leftVp - (rootRect.left || 0))}px`;
      sub.style.top = `${Math.round(topVp - (rootRect.top || 0))}px`;
      return;
    }
    // Off the right edge of the board or the window: open to the left. Off the bottom: lift it to fit.
    const innerW = Number(doc.defaultView?.innerWidth) || 0;
    const innerH = Number(doc.defaultView?.innerHeight) || 0;
    const rightLimit = rootRect.width ? (innerW ? Math.min(rootRect.right, innerW) : rootRect.right) : innerW;
    const bottomLimit = rootRect.height ? (innerH ? Math.min(rootRect.bottom, innerH) : rootRect.bottom) : innerH;
    if (rightLimit && r.right + w > rightLimit - MARGIN) sub.classList.add("pxd-menu__sub--left");
    if (bottomLimit && h && r.top + h > bottomLimit - MARGIN) {
      sub.style.top = `${Math.round(Math.min(0, bottomLimit - MARGIN - (r.top + h)))}px`;
    }
  };

  const mountGallery = (entry) => {
    if (entry.galleryMounted) return;
    const factory = galleries?.[entry.item.gallery];
    if (typeof factory !== "function") return;
    entry.galleryMounted = true;
    let made = null;
    try {
      made = factory({
        pick: (id) => {
          if (!menuEl) return;
          const leaf = menuLeaves(entry.item.children || []).find((l) => l.item.id === id)?.item || { id, label: id };
          try { on.pick?.(id, leaf); } finally { close(); }
        },
        close: () => closeFrom(entry.level + 1),
      });
    } catch { made = null; }
    const node = made && typeof made === "object" && made.el ? made.el : made;
    if (node && typeof node === "object") entry.sub.container.append(node);
    if (typeof made?.dispose === "function") galleryOffs.push(() => made.dispose());
    entry.sub.gallery = node || null;
  };

  const openSub = (row) => {
    const entry = entries.get(row);
    if (!entry?.sub || entry.item.disabled) return null;
    closeFrom(entry.level + 1);
    if (entry.item.gallery) mountGallery(entry);
    entry.sub.container.style.display = "";
    entry.sub.container.classList.add("pxd-menu__sub--open");
    levels.push(entry.sub);
    placeSub(entry.sub.container, row);
    return entry.sub;
  };

  const iconFor = (item, row) => {
    if (!item.icon) return;
    const slot = el("span", "pxd-menu__icon", row);
    if (item.icon === "ask-ai") {
      const mark = askAiIcon(doc, 14);
      if (mark) slot.append(mark);
      return;
    }
    const glyph = el("span", `bp3-icon bp3-icon-${item.icon}`, slot);
    glyph.setAttribute("aria-hidden", "true");
  };

  const build = (items, parent, depth) => {
    const level = { container: parent, rows: [], active: null, depth };
    const withIcons = items.some((item) => item && !item.separator && item.icon);
    if (withIcons) parent.classList?.add("pxd-menu__list--icons");
    for (const item of items) {
      if (item.separator) { el("div", "pxd-menu__sep", parent); continue; }
      const gallery = Boolean(item.gallery && typeof galleries?.[item.gallery] === "function");
      let cls = "pxd-menu__item";
      if (item.disabled) cls += " pxd-menu__item--disabled";
      if (item.danger) cls += " pxd-menu__item--danger";
      if (item.checked) cls += " pxd-menu__item--checked";
      if (item.children?.length || gallery) cls += " pxd-menu__item--parent";
      if (item.note) cls += " pxd-menu__item--noted";
      const row = el("div", cls, parent);
      row.setAttribute("role", item.checked ? "menuitemradio" : "menuitem");
      row.setAttribute("aria-label", item.note ? `${item.label || item.id}. ${item.note}` : item.label || item.id);
      row.tabIndex = item.disabled ? -1 : 0;
      if (item.checked) row.setAttribute("aria-checked", "true");
      if (item.disabled) row.setAttribute("aria-disabled", "true");
      if (item.children?.length || gallery) row.setAttribute("aria-haspopup", "menu");
      row.setAttribute("data-id", item.id);
      row.dataset.id = item.id;
      if (withIcons && !item.icon) el("span", "pxd-menu__icon", row);
      iconFor(item, row);
      if (item.note || item.path) {
        const text = el("span", "pxd-menu__label pxd-menu__label--stack", row);
        el("span", "pxd-menu__text", text, item.label);
        if (item.path) el("span", "pxd-menu__path", text, item.path);
        if (item.note) el("span", "pxd-menu__note", text, item.note);
      } else {
        el("span", "pxd-menu__label", row, item.label);
      }
      if (item.hint) el("span", "pxd-menu__hint", row, item.hint);
      const entry = { item, level: depth, sub: null };
      entries.set(row, entry);
      level.rows.push(row);
      if (item.children?.length || gallery) {
        el("span", "pxd-menu__arrow", row, "›");
        const container = el("div", gallery ? "pxd-menu__sub pxd-menu__sub--gallery" : "pxd-menu__sub", row);
        container.style.display = "none";
        container.setAttribute("role", "menu");
        entry.sub = gallery
          ? { container, rows: [], active: null, depth: depth + 1, gallery: null }
          : build(item.children, container, depth + 1);
      }
    }
    return level;
  };

  // R3-6: the board's Motion setting (motion() gives its level) and the OS query.
  const motionOn = () => motionAllowed(typeof motion === "function" ? motion() : "full", doc.defaultView, { unknown: false });

  const close = () => {
    if (!menuEl) return;
    cancelHover();
    offs.splice(0).forEach((off) => off());
    galleryOffs.splice(0).forEach((off) => { try { off(); } catch { /* gallery gone */ } });
    const gone = menuEl;
    menuEl = null;
    // Close ease: a ghost that is no longer a menu (no .pxd-menu, no listeners) fades out, then leaves.
    if (motionOn() && typeof T.setTimeout === "function") {
      gone.classList.remove("pxd-menu");
      gone.classList.add("pxd-menu-ghost");
      gone.setAttribute("aria-hidden", "true");
      gone.removeAttribute?.("role");
      T.setTimeout(() => gone.remove(), CLOSE_EASE);
    } else {
      gone.remove();
    }
    entries.clear();
    levels.length = 0;
    baseLevel = null;
    resultsEl = null;
    query = "";
    lastOver = null;
    trail.length = 0;
    on.closed?.();
  };

  const pick = (row) => {
    const entry = entries.get(row);
    if (!entry || entry.item.disabled) return;
    if (entry.sub) {
      cancelHover();
      const sub = openSub(row);
      const first = sub ? selectable(sub)[0] || null : null;
      if (sub) setActive(sub, first);
      if (first) first.focus?.();
      else if (sub?.gallery) (sub.gallery.querySelector?.("button, [tabindex]") || sub.gallery).focus?.();
      return;
    }
    const { item } = entry;
    try { on.pick?.(item.id, item); } finally { close(); }
  };

  const current = () => levels[levels.length - 1];
  const move = (step) => {
    const level = current();
    const rows = selectable(level);
    if (!rows.length) return;
    const i = rows.indexOf(level.active);
    const next = i < 0 ? (step > 0 ? 0 : rows.length - 1) : (i + step + rows.length) % rows.length;
    setActive(level, rows[next]);
    rows[next].focus?.();
  };

  // ------------------------------------------------------------ type to filter
  const renderFilter = () => {
    if (!menuEl) return;
    cancelHover();
    closeFrom(1);
    resultsEl?.remove();
    resultsEl = null;
    for (const [row, entry] of [...entries]) if (entry.results) entries.delete(row);
    if (!query) {
      menuEl.classList.remove("pxd-menu--filtering");
      levels.length = 0;
      levels.push(baseLevel);
      setActive(baseLevel, null);
      return;
    }
    menuEl.classList.add("pxd-menu--filtering");
    resultsEl = el("div", "pxd-menu__results", menuEl);
    resultsEl.setAttribute("role", "group");
    const head = el("div", "pxd-menu__query", resultsEl);
    el("span", "pxd-menu__query-text", head, query);
    el("span", "pxd-menu__query-hint", head, "Enter runs the first · Esc clears");
    const matches = filterMenu(model, query);
    const items = matches.map((m) => {
      const out = { ...m.item };
      delete out.children;
      delete out.gallery;
      if (!out.icon) {
        const withIcon = [...m.path].reverse().find((p) => p.icon);
        if (withIcon) out.icon = withIcon.icon;
      }
      if (m.path.length) out.path = m.path.map((p) => p.label).join(" › ");
      return out;
    });
    const level = build(items.length ? items : [{ id: "menu-no-match", label: "No matches", disabled: true }], resultsEl, 0);
    level.results = true;
    for (const row of level.rows) entries.get(row).results = true;
    levels.length = 0;
    levels.push(level);
    const first = selectable(level)[0] || null;
    setActive(level, first);
  };

  const onTab = (event) => {
    if (!menuEl?.contains?.(doc.activeElement)) return;
    const level = current();
    const rows = selectable(level);
    const focused = doc.activeElement?.closest?.(".pxd-menu__item");
    const from = rows.indexOf(level.active) >= 0 ? rows.indexOf(level.active) : rows.indexOf(focused);
    const nextIndex = event.shiftKey ? from - 1 : from + 1;
    if (from >= 0 && nextIndex >= 0 && nextIndex < rows.length) {
      event.preventDefault?.();
      event.stopPropagation?.();
      setActive(level, rows[nextIndex]);
      rows[nextIndex].focus?.();
      return;
    }
    close();
  };

  const NAV = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", " ", "Home", "End", "Tab", "Backspace"];
  const onKey = (event) => {
    const key = event.key;
    // A gallery owns its own keys; Esc or ArrowLeft there goes back to the row.
    const inGallery = levels.length > 1 && current()?.gallery && current().gallery.contains?.(doc.activeElement);
    if (inGallery) {
      if (key === "Escape" || key === "ArrowLeft") {
        event.preventDefault?.();
        event.stopPropagation?.();
        const level = levels[levels.length - 2];
        const back = level?.active || null;
        closeFrom(levels.length - 1);
        back?.focus?.();
      }
      return undefined;
    }
    // R3-9: a key that confirms or edits an IME composition belongs to the composition, not to the filter or a pick.
    if (isComposingKey(event)) return undefined;
    const typed = typeof key === "string" && key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && (key !== " " || query);
    if (typed) {
      event.preventDefault?.();
      event.stopPropagation?.();
      query += key;
      renderFilter();
      return undefined;
    }
    if (!NAV.includes(key)) return undefined;
    if (key === "Tab") return onTab(event);
    if (key === "Backspace") {
      if (!query) return undefined;
      event.preventDefault?.();
      event.stopPropagation?.();
      query = query.slice(0, -1);
      renderFilter();
      return undefined;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    const level = current();
    if (key === "Escape") {
      if (query) { query = ""; renderFilter(); return undefined; }
      return close();
    }
    if (key === "ArrowDown") return move(1);
    if (key === "ArrowUp") return move(-1);
    if (key === "Home" || key === "End") {
      const rows = selectable(level);
      const row = key === "Home" ? rows[0] : rows[rows.length - 1];
      setActive(level, row);
      row?.focus?.();
      return undefined;
    }
    if (key === "ArrowRight") {
      if (level.active && entries.get(level.active)?.sub) pick(level.active);
      return undefined;
    }
    if (key === "ArrowLeft") {
      if (levels.length > 1) closeFrom(levels.length - 1);
      return undefined;
    }
    if (level.active) pick(level.active);
    return undefined;
  };

  const rowOf = (event) => event.target?.closest?.(".pxd-menu__item") || null;

  // Hover: same-frame highlight; a submenu opens after OPEN_DELAY. While a submenu is open and the pointer heads
  // into it across a sibling row, the switch waits AIM_DELAY and is checked again.
  const hover = (row) => {
    const entry = entries.get(row);
    if (!entry) return;
    const level = levels[entry.level];
    if (!level || !level.rows.includes(row)) return;
    lastOver = row;
    cancelHover();
    const open = levels[entry.level + 1];
    const openParent = open ? level.active : null;
    if (open && openParent === row) return;
    if (open && openParent && openParent !== row && trail.length >= 2) {
      const box = open.container.getBoundingClientRect?.();
      if (aimsAt(trail[0], trail[trail.length - 1], box)) {
        hoverTimer = later(() => { hoverTimer = null; if (lastOver === row && menuEl) hover(row); }, AIM_DELAY);
        if (hoverTimer != null) return;
      }
    }
    closeFrom(entry.level + 1);
    if (entry.item.disabled) { setActive(level, null); return; }
    setActive(level, row);
    if (entry.sub) {
      hoverTimer = later(() => {
        hoverTimer = null;
        if (!menuEl || lastOver !== row || levels[entry.level]?.active !== row) return;
        openSub(row);
      }, OPEN_DELAY);
    }
  };

  const api = {
    el: null,
    open({ x = 0, y = 0, items = [] } = {}) {
      if (disposed) return false;
      close();
      const list = Array.isArray(items) ? items : [];
      if (!list.some((item) => !item.separator)) return false;
      model = list;
      query = "";
      menuEl = el("div", "pxd-menu pxd-chrome", root);
      api.el = menuEl;
      menuEl.setAttribute("role", "menu");
      menuEl.style.left = "0px";
      menuEl.style.top = "0px";
      for (const type of STOP_EVENTS) on_(menuEl, type, (event) => event.stopPropagation());
      on_(menuEl, "contextmenu", (event) => event.preventDefault?.());
      baseLevel = build(list, menuEl, 0);
      levels.push(baseLevel);
      on_(menuEl, "click", (event) => {
        const row = rowOf(event);
        if (!row) return;
        event.preventDefault?.();
        pick(row);
      });
      // Same-frame pressed state; the pick itself runs on click.
      on_(menuEl, "pointerdown", (event) => {
        const row = rowOf(event);
        if (row && !entries.get(row)?.item.disabled) row.classList.add("pxd-menu__item--pressed");
      });
      on_(menuEl, "pointerup", () => {
        for (const row of entries.keys()) row.classList?.remove("pxd-menu__item--pressed");
      });
      on_(menuEl, "pointermove", (event) => {
        if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
        trail.push({ x: event.clientX, y: event.clientY });
        if (trail.length > 3) trail.shift();
      });
      on_(menuEl, "pointerover", (event) => {
        const row = rowOf(event);
        if (!row) return;
        hover(row);
      });
      const win = doc.defaultView || doc;
      on_(doc, "pointerdown", (event) => { if (menuEl && !menuEl.contains(event.target)) close(); }, true);
      on_(win, "keydown", onKey, true);

      const rootRect = root.getBoundingClientRect();
      const rows = list.filter((item) => !item.separator).length;
      const w = menuEl.offsetWidth || MENU_WIDTH;
      let h = menuEl.offsetHeight || rows * ROW_HEIGHT;
      // The board can be taller or wider than the window (a page card, a scrolled Roam page): the menu stays inside
      // the part of the board that is on screen.
      const innerW = Number(doc.defaultView?.innerWidth) || 0;
      const innerH = Number(doc.defaultView?.innerHeight) || 0;
      const rl = rootRect.left || 0;
      const rt = rootRect.top || 0;
      const vl = Math.max(rl, 0);
      const vt = Math.max(rt, 0);
      const vr = rootRect.width ? (innerW ? Math.min(rootRect.right, innerW) : rootRect.right) : 0;
      const vb = rootRect.height ? (innerH ? Math.min(rootRect.bottom, innerH) : rootRect.bottom) : 0;
      const W = vr > vl ? vr - vl : 0;
      const H = vb > vt ? vb - vt : 0;
      const clamped = clampMenuBox({ x, y, w, h, viewport: { left: vl, top: vt, right: vr, bottom: vb } });
      h = clamped.height;
      if (clamped.scroll) {
        menuEl.classList.add("pxd-menu--scroll");
        menuEl.style.maxHeight = `${clamped.maxHeight}px`;
      }
      const vpLeft = clamped.left;
      const vpTop = clamped.top;
      const left = vpLeft - rl;
      const top = vpTop - rt;
      menuEl.style.left = `${Math.round(left)}px`;
      menuEl.style.top = `${Math.round(top)}px`;
      // RE-2 + R10 UI polish: a menu that overlaps chrome tries a short hop, but never if that hop pushes it past
      // the visible board/viewport bottom or forces scrolling when the menu actually fits in the board.
      const box = { left: vpLeft, top: vpTop, right: vpLeft + w, bottom: vpTop + h };
      if (chromeObstacles(root, { win }).some((o) => box.left < o.right && box.right > o.left && box.top < o.bottom && box.bottom > o.top)) {
        const at = placeNearAnchor(menuEl, pointAnchor(x, y), root, { gap: 0 });
        const nl = Number.parseFloat(menuEl.style.left) + rl;
        const nt = Number.parseFloat(menuEl.style.top) + rt;
        const nh = at?.maxHeight ? Math.min(h, at.maxHeight) : h;
        const outOfBounds = (W && (nl < vl + MARGIN - 1 || nl + w > vr - MARGIN + 1))
          || (H && (nt < vt + MARGIN - 1 || nt + nh > vb - MARGIN + 1));
        const forcedScroll = Boolean(menuEl.style.maxHeight) && !clamped.scroll;
        if (outOfBounds || forcedScroll || !(Math.abs(nl - vpLeft) <= HOP && Math.abs(nt - vpTop) <= HOP)) {
          menuEl.style.left = `${Math.round(left)}px`;
          menuEl.style.top = `${Math.round(top)}px`;
          menuEl.style.maxHeight = clamped.scroll ? `${clamped.maxHeight}px` : "";
          menuEl.style.overflowY = "";
        } else if (clamped.scroll || (H && nt + h > vb - MARGIN)) {
          const capH = Math.max(ROW_HEIGHT * 3, Math.round(vb - MARGIN - nt));
          menuEl.classList.add("pxd-menu--scroll");
          menuEl.style.maxHeight = `${capH}px`;
          menuEl.style.overflowY = "auto";
        }
      }
      return true;
    },
    close,
    isOpen: () => Boolean(menuEl),
    query: () => query,
    focusFirst() {
      const level = current();
      const row = level ? selectable(level)[0] || null : null;
      if (!row) return;
      setActive(level, row);
      row.focus?.();
    },
    dispose() { close(); disposed = true; api.el = null; },
  };
  return api;
}
