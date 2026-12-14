// Tear-off: drag a bullet off a card (Move or ((ref))), drag a highlighted passage off a resting card, and the
// floating Highlight / Extract card pill over a selection in an editing card. Writes go through
// session.tearOffBlock and session.extractPassages; nothing here touches the board model directly.

import { screenToWorld } from "../model/geometry.js";
import { INLINE_HIGHLIGHT_COLORS, extractHighlights, highlighterPaletteColor, wrapHighlight } from "../model/highlighter.js";
import { blockUidOfInput } from "./cards.js";

export const DRAG_THRESHOLD_PX = 6;
const CLICK_SUPPRESS_MS = 600;
const GHOST_W = 220;
const GHOST_H = 72;
const GHOST_GRAB = 14;
const PILL_MARGIN = 8;
const PILL_W = 300;
const PILL_H = 34;
const SVG_NS = "http://www.w3.org/2000/svg";
const LINKISH = "a, .rm-page-ref, .rm-block-ref, button, input, textarea";

const flipMode = (mode) => (mode === "move" ? "ref" : "move");
const inRect = (r, x, y) => Boolean(r) && x >= r.left && x <= (r.right ?? r.left + (r.width || 0)) && y >= r.top && y <= (r.bottom ?? r.top + (r.height || 0));
const rectOf = (node) => {
  try {
    const r = node?.getBoundingClientRect?.();
    if (!r) return null;
    const left = Number(r.left) || 0;
    const top = Number(r.top) || 0;
    const width = Number(r.width) || 0;
    const height = Number(r.height) || 0;
    return { left, top, width, height, right: left + width, bottom: top + height };
  } catch { return null; }
};

// The Color Highlighter colour of the `nth` passage in `raw` whose text is `text`, else null.
export function highlightColorIn(raw, text, nth = 0) {
  const want = String(text || "").trim();
  if (!want) return null;
  const hits = extractHighlights(String(raw || "")).filter((h) => h.text === want);
  if (!hits.length) return null;
  return (hits[Math.min(Math.max(0, nth), hits.length - 1)] || hits[0]).color || "yellow";
}

// Which occurrence of its text a rendered highlight is, among the highlights of the same row.
function occurrenceOf(el, scope) {
  const text = String(el?.textContent || "").trim();
  if (!scope?.querySelectorAll) return 0;
  let n = 0;
  for (const node of scope.querySelectorAll(".rm-highlight")) {
    if (node === el) return n;
    if (String(node.textContent || "").trim() === text) n += 1;
  }
  return 0;
}

// Color Highlighter renders `#c:<color>` as a tag span right before the highlight.
function tagColorBefore(el) {
  let prev = el?.previousElementSibling || null;
  for (let i = 0; prev && i < 2; i += 1) {
    const tag = prev.getAttribute?.("data-tag") || "";
    const m = /^c:([A-Za-z0-9_]+)$/.exec(tag);
    if (m) return m[1].toLowerCase();
    prev = prev.previousElementSibling || null;
  }
  return null;
}

function setNativeValue(ta, value) {
  const win = ta?.ownerDocument?.defaultView || globalThis.window || globalThis;
  const proto = win?.HTMLTextAreaElement?.prototype;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
  if (setter) setter.call(ta, value);
  else ta.value = value;
  let ev = null;
  try {
    const Ev = win?.Event || globalThis.Event;
    ev = new Ev("input", { bubbles: true });
  } catch { ev = { type: "input", bubbles: true }; }
  try { ta.dispatchEvent?.(ev); } catch { /* the editor reads the value on blur */ }
}

export function createTearOff({
  doc = globalThis.document,
  root,
  session,
  host = null,
  viewport = () => ({ x: 0, y: 0, zoom: 1 }),
  blockedRects = () => [],
  select = () => {},
  toast = () => {},
  isViewOnly = () => false,
  editingUid = () => null,
  itemOf = () => null,
  onTap = null,
  onDragChange = null,
  cardTargetAt = null,
  clearCardTarget = null,
  dropReveal = null,
  keepDropReveal = null,
  now = () => Date.now(),
} = {}) {
  let disposed = false;
  let drag = null;
  let suppressUntil = 0;
  const owned = new WeakSet();
  let pill = null;
  let pillColor = "yellow";
  let pillTa = null;

  const listenDoc = (offs, type, fn) => {
    doc.addEventListener?.(type, fn, true);
    offs.push(() => doc.removeEventListener?.(type, fn, true));
  };

  // ---------------------------------------------------------------- drag (bullet and highlight)

  const buildGhost = (d) => {
    const ghost = doc.createElement("div");
    ghost.className = "pxd-tear-ghost";
    ghost.setAttribute("aria-hidden", "true");
    if (d.color) ghost.setAttribute("data-color", d.color);
    const badge = doc.createElement("span");
    badge.className = "pxd-tear-ghost__badge";
    const label = doc.createElement("span");
    label.className = "pxd-tear-ghost__mode";
    badge.append(label);
    if (d.kind === "bullet") {
      const hint = doc.createElement("span");
      hint.className = "pxd-tear-ghost__hint";
      hint.textContent = "⌥ toggle";
      badge.append(hint);
    }
    const text = doc.createElement("div");
    text.className = "pxd-tear-ghost__text";
    text.textContent = String(d.text || "").slice(0, 400);
    ghost.append(badge, text);
    d.ghost = ghost;
    d.badge = badge;
    d.label = label;

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pxd-tear-tether");
    svg.setAttribute("aria-hidden", "true");
    const line = doc.createElementNS(SVG_NS, "line");
    line.setAttribute("class", "pxd-tear-tether__line");
    const dot = doc.createElementNS(SVG_NS, "circle");
    dot.setAttribute("class", "pxd-tear-tether__dot");
    dot.setAttribute("r", "3");
    svg.append(line, dot);
    d.tether = svg;
    d.line = line;
    d.dot = dot;
    root.append(svg, ghost);
  };

  const paintMode = (d) => {
    if (!d.label) return;
    if (d.kind === "bullet") {
      const target = d.cardTarget;
      if (target?.rowUid) d.label.textContent = d.mode === "ref" ? "((ref)) under row" : "Move under row";
      else if (target?.cardUid) d.label.textContent = d.mode === "ref" ? "((ref)) into card" : "Move into card";
      else d.label.textContent = d.mode === "ref" ? "((ref))" : "Move";
      d.badge.classList.toggle("pxd-tear-ghost__badge--ref", d.mode === "ref");
      d.badge.classList.toggle("pxd-tear-ghost__badge--move", d.mode !== "ref");
      d.ghost?.classList?.toggle("pxd-tear-ghost--into", Boolean(target?.cardUid));
    } else d.label.textContent = "Extract highlight";
  };

  const inBoardRect = (d, x, y) => inRect(d.rootRect, x, y) && !d.blocked.some((r) => inRect(r, x, y));
  const dropOk = (d, x, y) => inBoardRect(d, x, y) && !inRect(d.sourceRect, x, y);

  const probeTarget = (d, x, y, inBoard) => {
    if (d.kind !== "bullet" || typeof cardTargetAt !== "function") return null;
    if (!inBoard) {
      try { clearCardTarget?.(); } catch { /* clear */ }
      return null;
    }
    try { return cardTargetAt(x, y, { excludeCardUid: d.cardUid, excludeBlockUid: d.rowUid }) || null; } catch { return null; }
  };

  const paintMove = (d, x, y) => {
    d.gx = x - GHOST_GRAB;
    d.gy = y - GHOST_GRAB;
    d.ghost.style.transform = `translate3d(${d.gx - d.ox}px, ${d.gy - d.oy}px, 0)`;
    const inBoard = inBoardRect(d, x, y);
    const nextTarget = probeTarget(d, x, y, inBoard);
    const ok = Boolean(nextTarget?.cardUid) || (inBoard && !inRect(d.sourceRect, x, y));
    if (d.kind === "bullet" && typeof cardTargetAt === "function") {
      const prev = d.cardTarget;
      const changed = (prev?.cardUid || "") !== (nextTarget?.cardUid || "") || (prev?.rowUid || "") !== (nextTarget?.rowUid || "");
      d.cardTarget = nextTarget;
      d.lastProbeX = x;
      d.lastProbeY = y;
      if (changed) paintMode(d);
      try { dropReveal?.(nextTarget?.cardUid || null); } catch { /* reveal */ }
    }
    d.ghost.classList.toggle("pxd-tear-ghost--cancel", !ok);
    d.line.setAttribute("x2", String(d.gx + GHOST_W / 2 - d.tx));
    d.line.setAttribute("y2", String(d.gy + d.gh / 2 - d.ty));
  };

  const activate = (d, x, y) => {
    d.active = true;
    // Notify the view first so transient hover chrome (such as the card toolbar) closes before blockedRects runs.
    try { onDragChange?.(true); } catch { /* view hook */ }
    d.rootRect = rectOf(root) || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    d.sourceRect = rectOf(d.cardEl);
    let blocked = [];
    try { blocked = blockedRects() || []; } catch { blocked = []; }
    d.blocked = Array.isArray(blocked) ? blocked : [...blocked];
    const anchor = rectOf(d.anchorEl) || { left: d.x0, top: d.y0, width: 0, height: 0 };
    d.ax = anchor.left + anchor.width / 2;
    d.ay = anchor.top + anchor.height / 2;
    buildGhost(d);
    // One layout read: where the fixed layers start (a transformed ancestor moves them) and the ghost height.
    d.ghost.style.width = `${GHOST_W}px`;
    d.ghost.style.transform = "translate3d(0px, 0px, 0)";
    const gr = rectOf(d.ghost);
    const tr = rectOf(d.tether);
    d.ox = gr?.left || 0;
    d.oy = gr?.top || 0;
    d.tx = tr?.left || 0;
    d.ty = tr?.top || 0;
    d.gh = Number(d.ghost.offsetHeight) || gr?.height || GHOST_H;
    d.dot.setAttribute("cx", String(d.ax - d.tx));
    d.dot.setAttribute("cy", String(d.ay - d.ty));
    d.line.setAttribute("x1", String(d.ax - d.tx));
    d.line.setAttribute("y1", String(d.ay - d.ty));
    paintMode(d);
    paintMove(d, x, y);
  };

  const endDrag = () => {
    const d = drag;
    if (!d) return;
    drag = null;
    for (const off of d.offs.splice(0)) {
      try { off(); } catch { /* already off */ }
    }
    try { clearCardTarget?.(); } catch { /* clear */ }
    try { dropReveal?.(null); } catch { /* reveal */ }
    d.ghost?.remove?.();
    d.tether?.remove?.();
    if (d.active) {
      suppressUntil = now() + CLICK_SUPPRESS_MS;
      try { onDragChange?.(false); } catch { /* view hook */ }
    }
  };

  const commitBulletToCard = (d, target) => {
    const mode = d.mode;
    Promise.resolve(session?.moveBlockToCard?.({
      sourceCardUid: d.cardUid,
      blockUid: d.rowUid,
      targetCardUid: target.cardUid,
      targetRowUid: target.rowUid || null,
      mode,
      blockText: d.text,
    }))
      .then((res) => {
        if (disposed || !res?.targetCardUid) return;
        const used = res.mode || mode;
        const label = String((target.rowUid ? target.rowText : target.cardTitle) || "").trim().slice(0, 40);
        if (target.rowUid) {
          toast(used === "ref" ? (label ? `Added ((ref)) under “${label}”` : "Added ((ref)) under row") : (label ? `Moved under “${label}”` : "Moved under row"), true);
        } else {
          toast(used === "ref" ? (label ? `Added ((ref)) into “${label}”` : "Added ((ref)) into card") : (label ? `Moved into “${label}”` : "Moved into card"), true);
        }
      })
      .catch(() => { if (!disposed) toast("Couldn't move that block into the card"); });
  };

  const commitBullet = (d, world) => {
    const mode = d.mode;
    Promise.resolve(session?.tearOffBlock?.({ sourceCardUid: d.cardUid, blockUid: d.rowUid, mode, x: world.x, y: world.y, blockText: d.text }))
      .then((res) => {
        if (disposed || !res?.cardUid) return;
        select([res.cardUid]);
        toast((res.mode || mode) === "ref" ? "Torn off as ((ref))" : "Torn off block", true);
      })
      .catch(() => { if (!disposed) toast("Couldn't tear off that block"); });
  };

  const commitHighlight = (d, world) => {
    const passage = { text: d.text, color: d.color, x: world.x, y: world.y, sourceBlockUid: d.sourceBlockUid };
    Promise.resolve(session?.extractPassages?.({ sourceCardUid: d.cardUid, sourceBlockUid: d.sourceBlockUid, passages: [passage] }))
      .then((res) => {
        if (disposed) return;
        const ids = (res?.cards || []).map((c) => c?.cardUid).filter(Boolean);
        if (!ids.length) return;
        select(ids);
        toast("Extracted highlight", true);
      })
      .catch(() => { if (!disposed) toast("Couldn't extract that highlight"); });
  };

  const onMove = (event) => {
    const d = drag;
    if (!d || (d.pointerId != null && event.pointerId != null && event.pointerId !== d.pointerId)) return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    if (!d.active) {
      if (Math.hypot(x - d.x0, y - d.y0) <= DRAG_THRESHOLD_PX) return;
      if (d.kind === "highlight") resolveHighlight(d);
      activate(d, x, y);
    }
    if (d.kind === "bullet" && typeof event.altKey === "boolean" && event.altKey !== d.alt) {
      d.alt = event.altKey;
      d.mode = d.alt ? flipMode(d.defaultMode) : d.defaultMode;
      paintMode(d);
    }
    event.preventDefault?.();
    paintMove(d, x, y);
  };

  const onUp = (event) => {
    const d = drag;
    if (!d || (d.pointerId != null && event.pointerId != null && event.pointerId !== d.pointerId)) return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    const active = d.active;
    const inBoard = active && inBoardRect(d, x, y);
    const probedTarget = active && d.kind === "bullet" && typeof cardTargetAt === "function"
      ? (d.lastProbeX === x && d.lastProbeY === y ? d.cardTarget : probeTarget(d, x, y, inBoard))
      : null;
    const cardTarget = probedTarget?.cardUid ? probedTarget : null;
    const ok = active && (Boolean(cardTarget) || (inBoard && !inRect(d.sourceRect, x, y)));
    if (cardTarget) { try { keepDropReveal?.(cardTarget.cardUid); } catch { /* reveal */ } }
    // The card lands where the ghost's top-left is at release.
    const gx = x - GHOST_GRAB;
    const gy = y - GHOST_GRAB;
    const rootRect = d.rootRect;
    endDrag();
    if (!active) {
      if (d.kind === "highlight" && typeof onTap === "function") {
        try { onTap(d.down, event); } catch { /* a tap is best effort */ }
      }
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (!ok || disposed) return;
    if (cardTarget && typeof session?.moveBlockToCard === "function") {
      commitBulletToCard(d, cardTarget);
      return;
    }
    let vp = null;
    try { vp = viewport(); } catch { vp = null; }
    const world = screenToWorld(vp || { x: 0, y: 0, zoom: 1 }, { x: gx - rootRect.left, y: gy - rootRect.top });
    if (d.kind === "bullet") commitBullet(d, world);
    else commitHighlight(d, world);
  };

  const onCancel = (event) => {
    const d = drag;
    if (!d || (d.pointerId != null && event?.pointerId != null && event.pointerId !== d.pointerId)) return;
    endDrag();
  };

  const onKey = (event) => {
    const d = drag;
    if (!d) return;
    if (event.type === "keydown" && event.key === "Escape") {
      if (d.active) { event.preventDefault?.(); event.stopPropagation?.(); }
      endDrag();
      return;
    }
    if (event.key !== "Alt" || d.kind !== "bullet") return;
    const alt = event.type === "keydown";
    if (d.active) event.preventDefault?.();
    if (alt === d.alt) return;
    d.alt = alt;
    d.mode = alt ? flipMode(d.defaultMode) : d.defaultMode;
    if (d.active) paintMode(d);
  };

  const startDrag = (d) => {
    if (drag) endDrag();
    d.offs = [];
    drag = d;
    listenDoc(d.offs, "pointermove", onMove);
    listenDoc(d.offs, "pointerup", onUp);
    listenDoc(d.offs, "pointercancel", onCancel);
    listenDoc(d.offs, "keydown", onKey);
    listenDoc(d.offs, "keyup", onKey);
  };

  const viewOnlyNow = () => {
    try { return isViewOnly() === true; } catch { return false; }
  };

  // cards.js calls this from a bullet's pointerdown (it has already stopped the press).
  const bulletDown = (event, info = {}) => {
    if (disposed || viewOnlyNow()) return;
    if ((event?.button ?? 0) !== 0 || event?.ctrlKey || event?.metaKey || event?.shiftKey) return;
    const { cardUid, rowUid, cardKind, text = "", bulletEl = null } = info;
    if (!cardUid || !rowUid || cardUid === rowUid) return;
    let editing = null;
    try { editing = editingUid(); } catch { editing = null; }
    if (editing && editing === cardUid) return;
    const defaultMode = cardKind === "note" ? "move" : "ref";
    const alt = Boolean(event?.altKey);
    startDrag({
      kind: "bullet",
      pointerId: event?.pointerId ?? null,
      x0: Number(event?.clientX) || 0,
      y0: Number(event?.clientY) || 0,
      active: false,
      cardUid,
      rowUid,
      text: String(text || ""),
      defaultMode,
      alt,
      mode: alt ? flipMode(defaultMode) : defaultMode,
      anchorEl: bulletEl,
      cardEl: bulletEl?.closest?.(".pxd-item") || null,
      down: event,
    });
  };

  // True once, right after a bullet drag, so the click that ends it does not focus the row.
  const clickSuppressed = () => {
    if (!suppressUntil) return false;
    const hit = now() <= suppressUntil;
    suppressUntil = 0;
    return hit;
  };

  // The board's capture pointerdown asks this first. True: the press is ours (a highlight on a resting card).
  const highlightDown = (event) => {
    if (disposed || viewOnlyNow()) return false;
    if ((event?.button ?? 0) !== 0 || event?.ctrlKey || event?.metaKey || event?.shiftKey || event?.altKey) return false;
    const target = event?.target;
    const hl = target?.closest?.(".rm-highlight");
    if (!hl || !root.contains?.(hl)) return false;
    if (target.closest?.(LINKISH)) return false;
    const card = hl.closest?.(".pxd-item");
    if (!card || card.classList?.contains("pxd-item--editing") || !root.contains?.(card)) return false;
    const cardUid = card.getAttribute?.("data-uid") || card.dataset?.uid || "";
    if (!cardUid) return false;
    const text = String(hl.textContent || "").trim();
    if (!text) return false;
    owned.add(event);
    event.stopPropagation?.();
    event.preventDefault?.();
    startDrag({
      kind: "highlight",
      pointerId: event.pointerId ?? null,
      x0: Number(event.clientX) || 0,
      y0: Number(event.clientY) || 0,
      active: false,
      cardUid,
      text,
      hl,
      anchorEl: hl,
      cardEl: card,
      down: event,
    });
    return true;
  };

  // The source block and Color Highlighter colour of a dragged highlight: the raw string first, the tag span next.
  const resolveHighlight = (d) => {
    const rowEl = d.hl.closest?.("[data-pxd-row]");
    const rowUid = rowEl?.getAttribute?.("data-pxd-row") || "";
    let item = null;
    try { item = itemOf(d.cardUid); } catch { item = null; }
    let sourceBlockUid = rowUid && rowUid !== d.cardUid ? rowUid : d.cardUid;
    if (sourceBlockUid === d.cardUid && item?.target?.kind === "block" && item.target.uid) sourceBlockUid = item.target.uid;
    let raw = "";
    try { raw = host?.blockString?.(sourceBlockUid) ?? ""; } catch { raw = ""; }
    if (!raw && sourceBlockUid === d.cardUid) raw = item?.string || "";
    const scope = rowEl || d.cardEl;
    const color = highlightColorIn(raw, d.text, occurrenceOf(d.hl, scope)) || tagColorBefore(d.hl) || "yellow";
    d.sourceBlockUid = sourceBlockUid;
    d.color = color;
  };

  const ownsPress = (event) => Boolean(event) && owned.has(event);
  const dragging = () => Boolean(drag?.active);

  // ---------------------------------------------------------------- selection pill while editing

  const editingTextarea = () => {
    const ta = doc.activeElement;
    if (!ta || String(ta.tagName || "").toLowerCase() !== "textarea") return null;
    if (!root.contains?.(ta)) return null;
    const card = ta.closest?.(".pxd-item--editing");
    return card ? { ta, card } : null;
  };

  const hidePill = () => {
    pillTa = null;
    if (!pill) return;
    pill.remove?.();
    pill = null;
  };

  const paintDots = () => {
    if (!pill) return;
    for (const dot of pill.querySelectorAll?.(".pxd-extract-pill__dot") || []) {
      dot.classList.toggle("pxd-extract-pill__dot--on", dot.getAttribute("data-color") === pillColor);
      dot.setAttribute("aria-pressed", dot.getAttribute("data-color") === pillColor ? "true" : "false");
    }
  };

  const holdFocus = (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
  };

  const selectionOf = (ta) => {
    const start = Number(ta?.selectionStart);
    const end = Number(ta?.selectionEnd);
    if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return null;
    const value = String(ta.value ?? "");
    const text = value.slice(start, end);
    if (!text.trim()) return null;
    return { start, end, value, text };
  };

  const doHighlight = () => {
    const ta = pillTa;
    const sel = selectionOf(ta);
    if (!sel) { hidePill(); return; }
    const wrapped = wrapHighlight(sel.value, sel.start, sel.end, pillColor);
    if (!wrapped) { toast("Select text without crossing an existing highlight"); return; }
    setNativeValue(ta, wrapped.string);
    try { ta.setSelectionRange?.(wrapped.end, wrapped.end); } catch { /* collapsed by the value change */ }
    hidePill();
  };

  const doExtract = () => {
    const ta = pillTa;
    const sel = selectionOf(ta);
    if (!sel) { hidePill(); return; }
    let cardUid = "";
    try { cardUid = editingUid() || ""; } catch { cardUid = ""; }
    if (!cardUid) cardUid = ta.closest?.(".pxd-item--editing")?.getAttribute?.("data-uid") || "";
    if (!cardUid) { hidePill(); return; }
    const known = (u) => {
      if (u === cardUid) return true;
      try { return Boolean(host?.blockExists?.(u)) || host?.blockString?.(u) != null; } catch { return false; }
    };
    const sourceBlockUid = blockUidOfInput(ta, { known, fallback: cardUid }) || cardUid;
    const color = pillColor;
    const wrapped = wrapHighlight(sel.value, sel.start, sel.end, color);
    const passage = { text: (wrapped?.passage || sel.text).trim(), color, sourceBlockUid };
    if (wrapped) {
      passage.rewriteBlock = { uid: sourceBlockUid, nextString: wrapped.string };
      setNativeValue(ta, wrapped.string);
      try { ta.setSelectionRange?.(wrapped.end, wrapped.end); } catch { /* collapsed by the value change */ }
    }
    hidePill();
    Promise.resolve(session?.extractPassages?.({ sourceCardUid: cardUid, sourceBlockUid, passages: [passage] }))
      .then((res) => {
        if (disposed) return;
        if ((res?.cards || []).length) toast("Extracted card", true);
      })
      .catch(() => { if (!disposed) toast("Couldn't extract that passage"); });
  };

  const buildPill = () => {
    const el = doc.createElement("div");
    el.className = "pxd-extract-pill pxd-chrome";
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-label", "Highlight selection");
    for (const color of INLINE_HIGHLIGHT_COLORS) {
      const dot = doc.createElement("button");
      dot.type = "button";
      dot.className = "pxd-extract-pill__dot";
      dot.setAttribute("data-color", color);
      dot.setAttribute("data-palette", highlighterPaletteColor(color) || "yellow");
      dot.setAttribute("aria-label", `Highlight ${color}`);
      dot.addEventListener("click", (event) => {
        holdFocus(event);
        pillColor = color;
        paintDots();
      });
      el.append(dot);
    }
    const divider = doc.createElement("span");
    divider.className = "pxd-extract-pill__divider";
    el.append(divider);
    const hl = doc.createElement("button");
    hl.type = "button";
    hl.className = "pxd-extract-pill__btn";
    hl.textContent = "Highlight";
    hl.setAttribute("aria-label", "Highlight selection");
    hl.addEventListener("click", (event) => { holdFocus(event); doHighlight(); });
    const ex = doc.createElement("button");
    ex.type = "button";
    ex.className = "pxd-extract-pill__btn pxd-extract-pill__btn--primary";
    ex.textContent = "Extract card";
    ex.setAttribute("aria-label", "Extract selection as a card");
    ex.addEventListener("click", (event) => { holdFocus(event); doExtract(); });
    el.append(hl, ex);
    // A press anywhere on the pill keeps the textarea focused and the card in edit mode.
    for (const type of ["pointerdown", "mousedown", "dblclick"]) el.addEventListener(type, holdFocus);
    return el;
  };

  const placePill = (ta) => {
    const rr = rectOf(root) || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const tr = rectOf(ta) || rr;
    const w = Number(pill.offsetWidth) || PILL_W;
    const h = Number(pill.offsetHeight) || PILL_H;
    let top = tr.top - h - PILL_MARGIN;
    if (top < rr.top + PILL_MARGIN) top = tr.bottom + PILL_MARGIN;
    top = Math.min(Math.max(top, rr.top + PILL_MARGIN), Math.max(rr.top + PILL_MARGIN, rr.bottom - h - PILL_MARGIN));
    const left = Math.min(Math.max(tr.left, rr.left + PILL_MARGIN), Math.max(rr.left + PILL_MARGIN, rr.right - w - PILL_MARGIN));
    const o = pill.__pxdOrigin || { x: 0, y: 0 };
    pill.style.left = `${Math.round(left - o.x)}px`;
    pill.style.top = `${Math.round(top - o.y)}px`;
  };

  const checkSelection = () => {
    if (disposed || viewOnlyNow()) { hidePill(); return; }
    let editing = null;
    try { editing = editingUid(); } catch { editing = null; }
    if (!editing) { hidePill(); return; }
    const found = editingTextarea();
    if (!found || !selectionOf(found.ta)) { hidePill(); return; }
    const fresh = !pill || pillTa !== found.ta;
    if (!pill) {
      pill = buildPill();
      pill.style.left = "0px";
      pill.style.top = "0px";
      root.append(pill);
      const o = rectOf(pill);
      pill.__pxdOrigin = { x: o?.left || 0, y: o?.top || 0 };
    }
    pillTa = found.ta;
    paintDots();
    if (fresh || pill.__pxdSel !== `${found.ta.selectionStart}:${found.ta.selectionEnd}`) {
      pill.__pxdSel = `${found.ta.selectionStart}:${found.ta.selectionEnd}`;
      placePill(found.ta);
    }
  };

  const onSelectKey = (event) => {
    if (event.type === "keydown" && event.key === "Escape" && pill) { hidePill(); return; }
    if (event.type === "keyup") checkSelection();
  };
  const onScroll = (event) => {
    if (!pill) return;
    if (pill.contains?.(event.target)) return;
    hidePill();
  };

  // Selection listeners live only while a card is editing, so an open board pays nothing for the pill.
  const selOffs = [];
  const on = (target, type, fn, opts) => {
    target?.addEventListener?.(type, fn, opts);
    selOffs.push(() => target?.removeEventListener?.(type, fn, opts));
  };
  const onRootUp = (event) => { if (!pill?.contains?.(event.target)) checkSelection(); };
  const attachSel = () => {
    if (selOffs.length || disposed) return;
    on(doc, "selectionchange", checkSelection);
    on(root, "select", checkSelection, true);
    on(root, "pointerup", onRootUp, true);
    on(root, "keyup", onSelectKey, true);
    on(root, "keydown", onSelectKey, true);
    on(root, "scroll", onScroll, true);
    on(root, "wheel", onScroll, { capture: true, passive: true });
  };
  const detachSel = () => {
    for (const off of selOffs.splice(0)) {
      try { off(); } catch { /* already off */ }
    }
  };

  // The view calls this when an edit starts or ends.
  const editChanged = (uid) => {
    if (uid) { attachSel(); return; }
    hidePill();
    detachSel();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    endDrag();
    hidePill();
    detachSel();
  };

  return {
    bulletDown,
    clickSuppressed,
    highlightDown,
    ownsPress,
    dragging,
    checkSelection,
    editChanged,
    pillOpen: () => Boolean(pill),
    dispose,
  };
}
