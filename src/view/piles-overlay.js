// Visual Thinking gap 1: Sort into piles, the board side. A source picker (Selection, Following tray, Journal days,
// Linked references, Recent fragments) and the ghost preview: dashed sections drawn in the board's world layer (they
// pan and zoom with the board), each with an editable title, its reason ("6 mention [[Design]]"), card previews and a
// remove button; a bar with Group leftovers by meaning (only on a click, only when semantic search is on), Accept
// piles and Cancel. Accept hands the plan to onAccept (one undo step, at most 45 writes); Cancel, Escape or closing
// writes nothing. Nothing here reads or writes the graph itself.

import { groupByMeaning, planPiles, PILE_SEMANTIC_CAP, SOURCE_LABELS } from "../model/piles.js";

function makeEl(doc, tag, cls, parent, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  parent?.append?.(node);
  return node;
}

// sources: [{ id, label?, count?, disabled?, note? }]. Picking one calls onPick(id) and closes. Escape or a click on
// the backdrop closes with onClose(). Mounted inside the board root.
export function openPilesPicker({ doc = globalThis.document, mount, sources = [], onPick, onClose } = {}) {
  const box = makeEl(doc, "div", "pxd-piles pxd-piles__picker", mount);
  makeEl(doc, "div", "pxd-piles__picker-title", box, "Sort into piles");
  makeEl(doc, "div", "pxd-piles__picker-note", box, "Group fragments by the pages and tags they share. Nothing is written until you accept.");
  const offs = [];
  const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); offs.push(() => el.removeEventListener(type, fn, opts)); };
  let closed = false;
  const close = (picked = null) => {
    if (closed) return;
    closed = true;
    offs.splice(0).forEach((off) => { try { off(); } catch { /* gone */ } });
    try { box.remove(); } catch { /* gone */ }
    if (picked) onPick?.(picked);
    else onClose?.();
  };
  const buttons = [];
  for (const s of sources) {
    const b = makeEl(doc, "button", "pxd-btn pxd-piles__source", box);
    b.type = "button";
    b.dataset.source = s.id;
    b.setAttribute("data-source", s.id);
    makeEl(doc, "span", "pxd-piles__source-label", b, s.label || SOURCE_LABELS[s.id] || s.id);
    if (s.note || Number.isFinite(s.count)) makeEl(doc, "span", "pxd-piles__source-note", b, s.note || String(s.count));
    if (s.disabled) { b.disabled = true; b.setAttribute("aria-disabled", "true"); }
    buttons.push(b);
  }
  const cancel = makeEl(doc, "button", "pxd-btn pxd-piles__cancel", box, "Cancel");
  cancel.type = "button";
  on(box, "pointerdown", (event) => event.stopPropagation());
  on(box, "click", (event) => {
    event.stopPropagation();
    if (event.target === cancel || cancel.contains?.(event.target)) { close(null); return; }
    const b = event.target?.closest?.(".pxd-piles__source");
    if (!b || b.disabled) return;
    close(b.dataset.source || b.getAttribute("data-source"));
  });
  on(box, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close(null);
  });
  const first = buttons.find((b) => !b.disabled) || cancel;
  try { first.focus({ preventScroll: true }); } catch { first.focus?.(); }
  return { el: box, close: () => close(null), pick: (id) => close(id), isOpen: () => !closed };
}

// The ghost preview. `world` is the board's world layer (world coordinates), `mount` the board root for the bar.
// grouping: { piles, ungrouped } from groupByLinks. semantic: { enabled(), search(text) } or null.
export function openPilesOverlay({
  doc = globalThis.document,
  world,
  mount,
  board,
  rects = null,
  cands = [],
  grouping = { piles: [], ungrouped: [] },
  keepUngrouped = false,
  semantic = null,
  sourceLabel = "",
  onAccept,
  onClose,
} = {}) {
  const layer = makeEl(doc, "div", "pxd-piles pxd-piles__layer", world);
  const bar = makeEl(doc, "div", "pxd-piles pxd-piles__bar", mount);
  const status = makeEl(doc, "span", "pxd-piles__status", bar);
  const notice = makeEl(doc, "span", "pxd-piles__notice", bar);
  const meaning = makeEl(doc, "button", "pxd-btn pxd-piles__meaning", bar, "Group leftovers by meaning");
  meaning.type = "button";
  const accept = makeEl(doc, "button", "pxd-btn pxd-piles__accept", bar, "Accept piles");
  accept.type = "button";
  const cancel = makeEl(doc, "button", "pxd-btn pxd-piles__cancel", bar, "Cancel");
  cancel.type = "button";
  const offs = [];
  const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); offs.push(() => el.removeEventListener(type, fn, opts)); };

  let piles = [...(grouping.piles || [])];
  let ungrouped = [...(grouping.ungrouped || [])];
  const removed = new Set();
  const titles = new Map();
  let plan = null;
  let closed = false;
  let busy = false;
  let grouping2 = null;

  const semanticOn = () => {
    if (!semantic) return false;
    try { return semantic.enabled?.() === true; } catch { return false; }
  };

  const replan = () => {
    const live = piles.filter((p) => !removed.has(p.id));
    plan = planPiles(board, live, cands, { rects, ungrouped: removed.has("ungrouped") ? [] : ungrouped, keepUngrouped });
    for (const g of plan.ghosts) if (titles.has(g.id)) g.title = titles.get(g.id);
    return plan;
  };

  const paint = () => {
    layer.replaceChildren();
    for (const g of plan.ghosts) {
      const ghost = makeEl(doc, "div", `pxd-piles__ghost pxd-piles__ghost--${g.kind}`, layer);
      ghost.dataset.pile = g.id;
      ghost.setAttribute("data-pile", g.id);
      ghost.style.left = `${g.rect.x}px`;
      ghost.style.top = `${g.rect.y}px`;
      ghost.style.width = `${g.rect.w}px`;
      ghost.style.height = `${g.rect.h}px`;
      const head = makeEl(doc, "div", "pxd-piles__head", ghost);
      const title = makeEl(doc, "input", "pxd-piles__title", head);
      title.type = "text";
      title.value = g.title || "";
      title.setAttribute("aria-label", "Pile title");
      title.dataset.pile = g.id;
      title.setAttribute("data-pile", g.id);
      makeEl(doc, "span", "pxd-piles__reason", head, g.reason || "");
      const x = makeEl(doc, "button", "pxd-btn pxd-piles__remove", head, "×");
      x.type = "button";
      x.title = "Remove this pile";
      x.setAttribute("aria-label", "Remove this pile");
      x.dataset.pile = g.id;
      x.setAttribute("data-pile", g.id);
      for (const s of g.slots) {
        const slot = makeEl(doc, "div", `pxd-piles__slot${s.cardUid ? " pxd-piles__slot--moved" : ""}`, ghost);
        slot.style.left = `${s.x - g.rect.x}px`;
        slot.style.top = `${s.y - g.rect.y}px`;
        slot.style.width = `${s.w}px`;
        slot.style.height = `${s.h}px`;
        slot.dataset.id = s.id;
        slot.setAttribute("data-id", s.id);
        makeEl(doc, "div", "pxd-piles__slot-text", slot, s.text || s.string || "");
      }
    }
    const n = plan.ghosts.length;
    const left = keepUngrouped || removed.has("ungrouped") ? 0 : ungrouped.length;
    const bits = [`${n} ${n === 1 ? "pile" : "piles"}`, `${plan.placed} ${plan.placed === 1 ? "fragment" : "fragments"}`];
    if (left) bits.push(`${left} ungrouped`);
    if (sourceLabel) bits.unshift(sourceLabel);
    status.textContent = bits.join(" · ");
    notice.textContent = plan.notice || "";
    notice.style.display = plan.notice ? "" : "none";
    const canMean = semanticOn() && ungrouped.length >= 2 && !grouping2;
    meaning.style.display = semanticOn() && (ungrouped.length >= 2 || busy) ? "" : "none";
    meaning.disabled = !canMean && !busy;
    meaning.textContent = busy ? "Stop grouping" : "Group leftovers by meaning";
    accept.disabled = busy || n === 0;
  };

  const close = (written) => {
    if (closed) return;
    closed = true;
    if (busy) grouping2 = { cancelled: true };
    offs.splice(0).forEach((off) => { try { off(); } catch { /* gone */ } });
    try { layer.remove(); } catch { /* gone */ }
    try { bar.remove(); } catch { /* gone */ }
    onClose?.(written === true);
  };

  const doAccept = async () => {
    if (closed || busy || !plan?.ghosts.length) return null;
    busy = true;
    accept.disabled = true;
    const ghosts = plan.ghosts.map((g) => ({ ...g, title: String(titles.get(g.id) ?? g.title ?? "").trim() || "Pile", slots: g.slots.map((s) => ({ ...s })) }));
    let res = null;
    try {
      res = await onAccept?.(ghosts, { writes: plan.writes, notice: plan.notice });
    } catch {
      res = null;
    } finally {
      busy = false;
      close(true);
    }
    return res;
  };

  const runMeaning = async () => {
    if (busy) { if (grouping2) grouping2.cancelled = true; return null; }
    if (!semanticOn() || ungrouped.length < 2) return null;
    busy = true;
    const token = { cancelled: false };
    grouping2 = token;
    paint();
    let res = null;
    try {
      res = await groupByMeaning(cands, ungrouped, {
        search: (text) => semantic.search(text),
        cap: PILE_SEMANTIC_CAP,
        isCancelled: () => token.cancelled || closed,
      });
    } catch {
      res = null;
    }
    busy = false;
    grouping2 = null;
    if (closed) return null;
    if (res) {
      piles = [...piles, ...res.piles];
      ungrouped = res.ungrouped;
    }
    replan();
    paint();
    return res;
  };

  on(layer, "pointerdown", (event) => event.stopPropagation());
  on(layer, "dblclick", (event) => event.stopPropagation());
  on(layer, "wheel", (event) => { if (event.target?.closest?.(".pxd-piles__title")) event.stopPropagation(); });
  on(layer, "click", (event) => {
    event.stopPropagation();
    const x = event.target?.closest?.(".pxd-piles__remove");
    if (!x) return;
    const id = x.dataset?.pile || x.getAttribute("data-pile");
    if (!id) return;
    removed.add(id);
    replan();
    paint();
  });
  on(layer, "input", (event) => {
    const field = event.target?.closest?.(".pxd-piles__title");
    if (!field) return;
    titles.set(field.dataset?.pile || field.getAttribute("data-pile"), field.value);
  });
  on(layer, "keydown", (event) => {
    if (!event.target?.closest?.(".pxd-piles__title")) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") { event.preventDefault(); close(false); }
    else if (event.key === "Enter") { event.preventDefault(); try { event.target.blur(); } catch { /* stub */ } }
  });
  on(bar, "pointerdown", (event) => event.stopPropagation());
  on(bar, "click", (event) => {
    event.stopPropagation();
    if (event.target === cancel || cancel.contains?.(event.target)) close(false);
    else if (event.target === accept || accept.contains?.(event.target)) void doAccept();
    else if (event.target === meaning || meaning.contains?.(event.target)) void runMeaning();
  });

  replan();
  paint();
  return {
    el: layer,
    bar,
    isOpen: () => !closed,
    isBusy: () => busy,
    plan: () => plan,
    piles: () => piles.filter((p) => !removed.has(p.id)).map((p) => ({ ...p, members: [...p.members] })),
    ungrouped: () => [...ungrouped],
    removePile(id) { removed.add(id); replan(); paint(); },
    setTitle(id, text) { titles.set(id, String(text ?? "")); replan(); paint(); },
    groupByMeaning: runMeaning,
    accept: doAccept,
    cancel: () => close(false),
    dispose: () => close(false),
  };
}
