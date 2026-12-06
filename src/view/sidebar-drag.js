// Captures a highlighted passage dragged from a Roam block outside the board (right sidebar,
// main outline, linked references) so the drop can make one card that aliases back to the source.
// Chromium often refuses setData on a native text drag, so the capture is also held in memory
// for one drop and checked against the drop's text/plain before it is used.

import { CARD_MIME, PARSE_MIME, SELECTION_MIME } from "../model/drop.js";
import { FOLLOW_MIME } from "../model/follow.js";
import { blockUidOfInput } from "./cards.js";

const UID = /^[\w-]{1,64}$/;
const OWN_TYPES = ["roam/block-uid-list", "roam/block-uid-list-only-parents", CARD_MIME, PARSE_MIME, FOLLOW_MIME];
const INPUT_SELECTOR = ".rm-block__input, textarea[id^='block-input-'], .roam-block[id]";

const elemOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement || null);
const inBoard = (n) => Boolean(elemOf(n)?.closest?.(".pxd-root"));
const normSpace = (text) => String(text || "").replace(/\s+/g, " ").trim();
const validUid = (u) => (typeof u === "string" && UID.test(u) ? u : "");

export function blockUidForNode(node, { known = null } = {}) {
  const el = elemOf(node);
  if (!el || el.closest?.(".pxd-root")) return "";
  // Text inside a transcluded ((ref)) belongs to the referenced block, not the host block.
  const ref = validUid(el.closest?.(".rm-block-ref[data-uid]")?.getAttribute?.("data-uid"));
  if (ref) return ref;
  const container = validUid(el.closest?.(".roam-block-container[data-block-uid]")?.getAttribute?.("data-block-uid"));
  if (container) return container;
  const input = el.closest?.(INPUT_SELECTOR);
  return input ? validUid(blockUidOfInput(input, { known })) : "";
}

function textFieldSelection(el, known) {
  if (!el || el.closest?.(".pxd-root")) return null;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag !== "TEXTAREA" && tag !== "INPUT") return null;
  const { selectionStart: start, selectionEnd: end } = el;
  if (typeof start !== "number" || typeof end !== "number" || end <= start) return null;
  const text = String(el.value || "").slice(start, end);
  if (!text.trim()) return null;
  const uid = blockUidForNode(el, { known });
  return uid ? { text, sourceUids: [uid], sourceBlockUid: uid } : null;
}

export function selectionFromDocument(doc, { target = null, known = null } = {}) {
  const targetEl = elemOf(target);
  const active = doc?.activeElement || null;
  const activeOwnsTarget = Boolean(active && (!targetEl || targetEl === active || active.contains?.(targetEl)));
  const field = textFieldSelection(targetEl, known) || (activeOwnsTarget ? textFieldSelection(active, known) : null);
  if (field) return field;
  let sel = null;
  try { sel = doc?.getSelection?.() || null; } catch { sel = null; }
  if (!sel || sel.isCollapsed || !(sel.rangeCount > 0)) return null;
  // Dragging an unselected link/node while stale text sits highlighted elsewhere must not hijack that drag.
  if (target && typeof sel.containsNode === "function") {
    let insideSel = true;
    try { insideSel = sel.containsNode(target, true); } catch { insideSel = true; }
    if (!insideSel) return null;
  }
  const rawText = String(sel.toString() || "");
  if (!rawText.trim()) return null;
  let range = null;
  try { range = sel.getRangeAt(0); } catch { range = null; }
  if (!range) return null;
  if (inBoard(range.startContainer) || inBoard(range.endContainer) || inBoard(target)) return null;
  const startUid = blockUidForNode(range.startContainer, { known });
  const endUid = blockUidForNode(range.endContainer, { known });
  let sourceUids = [];
  if (startUid && startUid === endUid) {
    sourceUids = [startUid];
  } else {
    // Walk block inputs, not containers: an unselected parent container wraps its selected children.
    const found = [];
    const root = elemOf(range.commonAncestorContainer);
    const canTest = typeof range.intersectsNode === "function";
    if (canTest && root?.querySelectorAll) {
      for (const inp of root.querySelectorAll(".rm-block__input")) {
        if (inp.closest?.(".pxd-root")) continue;
        let hit = false;
        try { hit = range.intersectsNode(inp); } catch { hit = false; }
        if (hit) found.push(blockUidForNode(inp, { known }));
      }
    }
    if (!found.length || !canTest) {
      if (startUid) found.unshift(startUid);
      if (endUid) found.push(endUid);
    }
    for (const uid of found) if (uid && !sourceUids.includes(uid)) sourceUids.push(uid);
  }
  if (!sourceUids.length) return null;
  return { text: rawText, sourceUids, sourceBlockUid: sourceUids[0] };
}

function carriesOwnType(dt) {
  if (!dt) return false;
  let types = [];
  try { types = Array.from(dt.types || []); } catch { types = []; }
  for (const type of OWN_TYPES) {
    if (types.includes(type)) return true;
    try { if (String(dt.getData?.(type) || "").trim()) return true; } catch { /* protected mode */ }
  }
  return false;
}

function fromMime(dt) {
  let raw = "";
  try { raw = String(dt?.getData?.(SELECTION_MIME) || ""); } catch { raw = ""; }
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.text !== "string" || !parsed.text.trim()) return null;
    const list = Array.isArray(parsed.sourceUids) ? parsed.sourceUids : [];
    const sourceUids = [...new Set([...list, parsed.sourceBlockUid].map(validUid).filter(Boolean))];
    return { text: parsed.text, sourceUids, sourceBlockUid: sourceUids[0] || "" };
  } catch {
    return null;
  }
}

export function createSidebarDrag({ doc = globalThis.document, host = null, now = () => Date.now(), ttlMs = 30000 } = {}) {
  let pending = null;
  let disposed = false;
  const known = typeof host?.blockString === "function" ? (u) => host.blockString(u) != null : null;

  const onDragStart = (event) => {
    if (disposed) return;
    const targetEl = elemOf(event?.target);
    if (!targetEl || targetEl.closest?.(".pxd-root")) { pending = null; return; }
    if (targetEl.closest?.(".rm-bullet, .controls, .rm-block__controls")) { pending = null; return; }
    const dt = event.dataTransfer;
    if (carriesOwnType(dt)) { pending = null; return; }
    const captured = selectionFromDocument(doc, { target: event.target, known });
    if (!captured) { pending = null; return; }
    pending = { ...captured, at: now() };
    try {
      dt?.setData?.(SELECTION_MIME, JSON.stringify({ text: captured.text, sourceUids: captured.sourceUids }));
    } catch { /* Chromium may refuse setData on a native text drag; pending covers it */ }
  };
  const onDragEnd = () => { pending = null; };

  doc?.addEventListener?.("dragstart", onDragStart, true);
  doc?.addEventListener?.("dragend", onDragEnd, true);

  return {
    consume(dataTransfer) {
      const own = fromMime(dataTransfer);
      if (own) { pending = null; return own; }
      if (!pending) return null;
      const p = pending;
      pending = null;
      if (now() - p.at > ttlMs) return null;
      let plain = "";
      try { plain = String(dataTransfer?.getData?.("text/plain") || ""); } catch { plain = ""; }
      if (plain.trim() && normSpace(plain) !== normSpace(p.text)) return null;
      return { text: p.text, sourceUids: p.sourceUids, sourceBlockUid: p.sourceBlockUid };
    },
    peek() {
      return pending && now() - pending.at <= ttlMs ? pending : null;
    },
    dispose() {
      disposed = true;
      pending = null;
      doc?.removeEventListener?.("dragstart", onDragStart, true);
      doc?.removeEventListener?.("dragend", onDragEnd, true);
    },
  };
}
