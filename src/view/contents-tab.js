// HEP-6. The Contents tab as a folding outline of the board: sections with their sub-sections and cards, nested boards
// and loose cards, then trails and saved views. A filter field at the top narrows it as you type. A row click flies the
// camera there; the row in view stays lit while you pan and zoom. A card row dragged onto a section row (or onto the
// "Top level" strip) moves the card there through the canvas move, one undo step. Opening, folding and filtering
// write nothing. Folds live in memory per board for the session.
//
// Section, landmark, trail and view rows keep the panel's pxd-panel__outline-row class (the outline entries the
// Contents tab always had); card rows are pxd-contents__row only.

import { flattenContents } from "../model/contents.js";

export const CONTENTS_MIME = "application/x-plexus-contents";
const ICONS = Object.freeze({ card: "▫", board: "▦", landmark: "◆" });
const foldMemory = new Map();
const FOLD_BOARDS_MAX = 40;

function foldsFor(key) {
  const k = String(key || "");
  let set = foldMemory.get(k);
  if (!set) {
    set = new Set();
    foldMemory.set(k, set);
    while (foldMemory.size > FOLD_BOARDS_MAX) foldMemory.delete(foldMemory.keys().next().value);
  }
  return set;
}

// Test hook: forget every board's folds.
export function resetContentsFolds() {
  foldMemory.clear();
}

export function mountContentsTab({ doc = globalThis.document, pane, list, on = {}, listen } = {}) {
  const offs = [];
  const bind = typeof listen === "function"
    ? listen
    : (el, type, fn, opts) => { el.addEventListener(type, fn, opts); offs.push(() => el.removeEventListener(type, fn, opts)); };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append?.(node);
    return node;
  };
  const host = list || el("div", "pxd-panel__list pxd-panel__outline", pane);
  const bar = el("div", "pxd-contents__bar");
  pane?.insertBefore?.(bar, host);
  const filter = el("input", "pxd-contents__filter", bar);
  filter.type = "search";
  filter.placeholder = "Filter contents";
  filter.setAttribute("aria-label", "Filter contents");
  const rootStrip = el("div", "pxd-contents__root", bar, "Top level");
  rootStrip.setAttribute("aria-hidden", "true");
  rootStrip.style.display = "none";
  host.classList?.add?.("pxd-contents");
  host.setAttribute?.("role", "tree");

  let lastSig = null;
  let lastQuery = "";
  let parents = new Map();
  let rowsByUid = new Map();
  let activeUid = null;
  let dragUid = null;
  let dropOn = null;

  const boardKey = () => { try { return on.boardKey?.() || ""; } catch { return ""; } };
  const folded = () => foldsFor(boardKey());
  const query = () => String(filter.value || "").trim();

  const readTree = () => {
    let data = null;
    try { data = on.getContentsTree?.({ filter: query() }) || null; } catch { data = null; }
    return data && Array.isArray(data.tree) ? data : { tree: [], footer: [], total: 0, shown: 0, sig: "" };
  };

  const paintRow = (n, parent, inTree = true) => {
    const legacy = n.kind !== "card" && n.kind !== "board";
    const r = el("div", `pxd-contents__row pxd-contents__row--${n.kind}${legacy ? ` pxd-panel__outline-row pxd-panel__outline-row--${n.kind}` : ""}${n.via ? " pxd-contents__row--via" : ""}`, parent);
    r.dataset.uid = n.uid;
    r.setAttribute("data-uid", n.uid);
    r.dataset.kind = n.kind;
    r.setAttribute("data-kind", n.kind);
    const depth = n.kind === "trail" || n.kind === "view" ? 0 : Math.max(0, Number(n.depth) || 0);
    r.dataset.depth = String(depth);
    r.setAttribute("data-depth", String(depth));
    r.setAttribute("tabindex", "0");
    r.setAttribute("role", n.kind === "trail" || n.kind === "view" ? "button" : "treeitem");
    r.style.paddingLeft = `${8 + depth * 14}px`;
    const kids = Array.isArray(n.children) && n.children.length > 0;
    if (n.kind === "section") {
      const chev = el("button", "pxd-btn pxd-contents__chev", r, "▸");
      chev.type = "button";
      chev.dataset.fold = n.uid;
      chev.setAttribute("data-fold", n.uid);
      const open = kids && (Boolean(lastQuery) || !folded().has(n.uid));
      chev.setAttribute("aria-label", open ? "Fold" : "Unfold");
      if (!kids) chev.classList.add("pxd-contents__chev--empty");
      if (open) chev.classList.add("pxd-contents__chev--open");
      r.setAttribute("aria-expanded", open ? "true" : "false");
    }
    if (n.kind === "section" || n.kind === "trail" || n.kind === "view") {
      if (n.kind === "section" || n.glyph === undefined) {
        const dot = el("span", `pxd-panel__outline-dot${n.color ? ` pxd-c-${n.color}` : ""}`, r);
        dot.setAttribute("aria-hidden", "true");
      }
    } else {
      const icon = el("span", `pxd-contents__icon${n.color ? ` pxd-c-${n.color}` : ""}`, r, ICONS[n.kind] || ICONS.card);
      icon.setAttribute("aria-hidden", "true");
    }
    if (n.kind === "landmark" || (n.kind === "section" && n.glyph !== undefined)) {
      const g = el("span", "pxd-panel__outline-glyph", r, n.glyph || "◆");
      g.setAttribute("aria-hidden", "true");
    }
    el("span", "pxd-panel__outline-title pxd-contents__title", r, n.title || "Untitled");
    if (n.kind !== "view" && Number.isFinite(n.count) && n.count > 0) el("span", "pxd-panel__outline-count", r, String(n.count));
    if (n.kind === "card" || n.kind === "landmark" || n.kind === "board") {
      r.draggable = true;
      r.setAttribute("draggable", "true");
    }
    rowsByUid.set(n.uid, r);
    if (inTree) parents.set(n.uid, n.parentUid || null);
    return r;
  };

  const render = (force = false) => {
    const data = readTree();
    const q = query();
    const sig = `${q}\u0003${[...folded()].sort().join(",")}\u0003${data.sig || ""}`;
    if (!force && sig === lastSig && host.childNodes?.length) { markActive(); return false; }
    lastSig = sig;
    lastQuery = q;
    host.replaceChildren();
    parents = new Map();
    rowsByUid = new Map();
    if (!data.tree.length && !data.footer.length) {
      el("div", "pxd-panel__empty", host, q ? "Nothing matches" : "Nothing on this board yet");
      return true;
    }
    if (data.tree.length) {
      el("div", "pxd-panel__outline-head", host, "Sections");
      for (const n of flattenContents(data.tree, { folded: folded(), filtering: Boolean(q) })) paintRow(n, host);
    }
    const trails = data.footer.filter((f) => f.kind === "trail");
    const views = data.footer.filter((f) => f.kind === "view");
    if (trails.length) { el("div", "pxd-panel__outline-head", host, "Trails"); for (const f of trails) paintRow(f, host, false); }
    if (views.length) { el("div", "pxd-panel__outline-head", host, "Views"); for (const f of views) paintRow(f, host, false); }
    activeUid = null;
    markActive();
    return true;
  };

  // The row that stays lit: the item nearest the view's center, or the nearest unfolded section above it.
  const markActive = () => {
    let res = null;
    try { res = on.contentsActive?.() || null; } catch { res = null; }
    let uid = res?.uid || null;
    if (uid && !rowsByUid.has(uid)) {
      uid = null;
      for (const up of res.chain || []) if (rowsByUid.has(up)) { uid = up; break; }
    }
    if (uid === activeUid) return uid;
    if (activeUid) {
      const prev = rowsByUid.get(activeUid);
      prev?.classList.remove("pxd-contents__row--active");
      prev?.removeAttribute?.("aria-current");
    }
    activeUid = uid;
    if (uid) {
      const row = rowsByUid.get(uid);
      row?.classList.add("pxd-contents__row--active");
      row?.setAttribute?.("aria-current", "true");
    }
    return uid;
  };

  const toggleFold = (uid, open = null) => {
    const set = folded();
    const isOpen = !set.has(uid);
    const next = open === null ? !isOpen : open;
    if (next === isOpen) return false;
    if (next) set.delete(uid); else set.add(uid);
    render(true);
    return true;
  };

  const activate = (row) => {
    const uid = row?.dataset?.uid ?? row?.getAttribute?.("data-uid");
    if (!uid) return false;
    const kind = row.dataset?.kind ?? row.getAttribute?.("data-kind") ?? "section";
    if (on.contentsClick) on.contentsClick({ kind, uid });
    else if (kind !== "trail" && kind !== "view") on.outlineClick?.(uid);
    return true;
  };

  const rowOf = (target) => target?.closest?.(".pxd-contents__row") || null;

  bind(host, "click", (event) => {
    const chev = event.target?.closest?.(".pxd-contents__chev");
    if (chev) {
      event.stopPropagation();
      const uid = chev.dataset?.fold ?? chev.getAttribute?.("data-fold");
      if (uid && !lastQuery) toggleFold(uid);
      return;
    }
    const row = rowOf(event.target);
    if (!row) return;
    event.stopPropagation();
    activate(row);
  });
  bind(host, "keydown", (event) => {
    const row = rowOf(event.target);
    if (!row) return;
    const uid = row.dataset?.uid;
    if (event.key === "Enter" || event.key === " ") {
      if (activate(row)) event.preventDefault?.();
      return;
    }
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && row.dataset?.kind === "section" && !lastQuery) {
      event.preventDefault?.();
      toggleFold(uid, event.key === "ArrowRight");
      rowsByUid.get(uid)?.focus?.();
    }
  });
  bind(filter, "input", () => render());
  bind(filter, "keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229 && filter.value) {
      event.preventDefault?.();
      filter.value = "";
      render();
    }
  });

  // ---- drag a card row onto a section row or the Top level strip
  const clearDrop = () => {
    dropOn?.classList?.remove("pxd-contents__drop");
    dropOn = null;
  };
  const endDrag = () => {
    clearDrop();
    dragUid = null;
    rootStrip.style.display = "none";
    host.classList?.remove?.("pxd-contents--dragging");
  };
  const dropTarget = (target) => {
    if (target === rootStrip || rootStrip.contains?.(target)) return { el: rootStrip, into: null };
    const row = rowOf(target);
    if (!row || row.dataset?.kind !== "section") return null;
    const into = row.dataset.uid;
    // Not into itself, and not into a section the dragged item holds.
    for (let p = into; p; p = parents.get(p)) if (p === dragUid) return null;
    return { el: row, into };
  };
  bind(host, "dragstart", (event) => {
    const row = rowOf(event.target);
    const kind = row?.dataset?.kind;
    if (!row || (kind !== "card" && kind !== "landmark" && kind !== "board")) return;
    dragUid = row.dataset.uid;
    try {
      event.dataTransfer?.setData?.(CONTENTS_MIME, dragUid);
      event.dataTransfer?.setData?.("text/plain", "");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    } catch { /* stub */ }
    rootStrip.style.display = "";
    host.classList?.add?.("pxd-contents--dragging");
  });
  const over = (event) => {
    if (!dragUid) return;
    const hit = dropTarget(event.target);
    if (!hit) { clearDrop(); return; }
    event.preventDefault?.();
    try { if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; } catch { /* stub */ }
    if (dropOn !== hit.el) {
      clearDrop();
      dropOn = hit.el;
      dropOn.classList?.add("pxd-contents__drop");
    }
  };
  bind(host, "dragover", over);
  bind(rootStrip, "dragover", over);
  const drop = (event) => {
    if (!dragUid) return;
    const hit = dropTarget(event.target);
    const uid = dragUid;
    endDrag();
    if (!hit) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (parents.get(uid) === hit.into || (hit.into === null && !parents.get(uid))) return;
    on.contentsMove?.({ uid, into: hit.into });
  };
  bind(host, "drop", drop);
  bind(rootStrip, "drop", drop);
  bind(host, "dragend", endDrag);

  return {
    el: host,
    filter,
    render,
    markActive,
    toggleFold,
    isFolded: (uid) => folded().has(uid),
    setFilter(text) {
      filter.value = String(text ?? "");
      return render();
    },
    rows: () => [...rowsByUid.keys()],
    active: () => activeUid,
    dispose() {
      endDrag();
      offs.splice(0).forEach((off) => { try { off(); } catch { /* gone */ } });
      try { bar.remove(); } catch { /* gone */ }
    },
  };
}
