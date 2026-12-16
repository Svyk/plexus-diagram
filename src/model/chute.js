// Drop chutes. A chute is a text item whose block string is exactly ((targetUid)) and whose plexus carries
// `chute: true`. Cards dropped on it go into the target: a section on this board, or a nested whiteboard card.
// In Roam's outline the block reads as a reference to the section, so it stays meaningful outside the board.
// Pure: board data in, data out.
import { plainText } from "./schema.js";

const ONE_REF = /^\(\(([\w-]{6,64})\)\)$/;

// The uid of a string that is one block reference and nothing else, or null.
export function chuteRefUid(string) {
  const m = ONE_REF.exec(String(string ?? "").trim());
  return m ? m[1] : null;
}

export const chuteString = (targetUid) => `((${targetUid}))`;

// Stands for a target that is gone from the block itself: deleting a section makes Roam replace the ((ref)) with the
// section's text, so the chute keeps its flag and loses its reference. It is no uid, so the chute reads as missing.
export const CHUTE_GONE = "#gone";

// What buildBoard keeps from the block: the target uid, CHUTE_GONE when the reference is gone, or null when the block
// is no chute.
export function chuteTarget(type, plexus, string) {
  if (type !== "text" || !plexus || !plexus.chute) return null;
  const uid = chuteRefUid(string);
  if (uid) return uid;
  // Words the user put round the reference make it an ordinary text item; no reference at all is a deleted target.
  return /\(\([\w-]{6,64}\)\)/.test(String(string ?? "")) ? null : CHUTE_GONE;
}

const TITLE_MAX = 60;

// The chute's view of its target in `items` (a board's items Map). `ok` is false when the target is gone, moved off
// this board, or is no section and no whiteboard card.
export function chuteInfo(items, to) {
  const t = items?.get?.(to);
  if (t && t.type === "section") {
    return { to, ok: true, kind: "section", title: plainText(t.title || t.string, TITLE_MAX) || "Section", color: t.color || null };
  }
  if (t && t.type === "card" && t.kind === "board" && t.enhanced) {
    return { to, ok: true, kind: "board", title: plainText(t.title || "", TITLE_MAX) || "Board", color: t.color || null };
  }
  return { to, ok: false, kind: null, title: "", color: null };
}

const sameInfo = (a, b) => Boolean(a && b) && a.to === b.to && a.ok === b.ok && a.kind === b.kind && a.title === b.title && a.color === b.color;

// Sets item.chute on every chute item of `items` and returns the chute uids in `order`. An item whose chute view
// changed is replaced by a copy (a kept item object is shared with the previous board, and the diff compares them).
export function resolveChutes(items, order) {
  const out = [];
  for (const uid of order) {
    const item = items.get(uid);
    if (!item || !item.chuteTo) continue;
    const info = chuteInfo(items, item.chuteTo);
    if (!sameInfo(item.chute, info)) items.set(uid, { ...item, chute: info });
    out.push(uid);
  }
  return out;
}

// The board's chutes (uids), from the build, or found again for a board made some other way.
export function chutesOf(board) {
  if (!board?.items) return [];
  if (Array.isArray(board.chutes)) return board.chutes;
  const out = [];
  for (const [uid, item] of board.items) if (item?.chute) out.push(uid);
  return out;
}

export const isChute = (item) => Boolean(item && item.chute);

// The words a pill shows after its arrow.
export const chutePillText = (info) => (info?.ok ? String(info.title || "") : "Section missing");

// The pill's stored size for a title: about one 13px character per 7px, plus arrow, count and padding.
export const CHUTE_H = 32;
export function chuteSize(title) {
  const n = String(title || "").length;
  return { w: Math.max(96, Math.min(240, Math.round(56 + n * 7.2))), h: CHUTE_H };
}

// True when `item` can be a chute's target.
export const chuteTargetOk = (item) => Boolean(item && (item.type === "section" || (item.type === "card" && item.kind === "board" && item.enhanced)));

// The chute under a board point: an ok chute whose rect holds the point, the one drawn last winning. Only the
// board's chutes are read (a board with none returns at once). `exclude`: the items being dragged.
export function chuteAtPoint(board, rects, point, exclude = null) {
  const list = chutesOf(board);
  if (!list.length || !point) return null;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const uid = list[i];
    if (exclude?.has?.(uid)) continue;
    const item = board.items.get(uid);
    if (!item?.chute?.ok) continue;
    const r = rects?.get(uid);
    if (r && point.x >= r.x && point.x <= r.x + r.w && point.y >= r.y && point.y <= r.y + r.h) return uid;
  }
  return null;
}

// Cards one chute drop may send: each costs a move and a props write, plus one for a tag or lane value, and the
// target's fit takes a few. More than this would not fit one native undo group (45 writes).
export const CHUTE_MAX_CARDS = 14;

const GAP = 16;
const PAD_X = 24;
const PAD_TOP = 56;

const ancestorIn = (board, uid, set) => {
  let p = board.items.get(uid)?.parentUid;
  while (p && board.items.has(p)) {
    if (set.has(p)) return true;
    p = board.items.get(p).parentUid;
  }
  return false;
};

// What a drop of `uids` on chute `chuteUid` does. Pure; reads only the items named and the target's members.
// { ok, target, kind: "section"|"board", title, send: [uid] in reading order, at: Map uid -> world top-left
//   (sections only), refused: [{ uid, why }], reason? ("broken" | "none" | "cap"), cap }
// why: "locked" | "pinned" | "section" | "chute" | "target" | "here". Cards keep their reading order and go below the
// target's lowest card, left to right, wrapping at the section's width (the Contents tab's drop rule, for many).
export function chuteSendPlan(board, rects, uids, chuteUid, { cap = CHUTE_MAX_CARDS, locked = null } = {}) {
  const chute = board?.items.get(chuteUid);
  const info = chute?.chute;
  const base = { ok: false, target: info?.to || null, kind: info?.kind || null, title: info?.title || "", send: [], at: new Map(), refused: [], cap };
  if (!info?.ok) return { ...base, reason: "broken" };
  const target = info.to;
  const isLocked = typeof locked === "function" ? locked : (item) => item?.locked === true;
  const picked = [];
  const seen = new Set(uids || []);
  for (const uid of uids || []) {
    const item = board.items.get(uid);
    if (!item || ancestorIn(board, uid, seen)) continue;
    let why = null;
    if (uid === target) why = "target";
    else if (item.chute) why = "chute";
    else if (item.type === "section") why = "section";
    else if (isLocked(item)) why = "locked";
    else if (item.pinned) why = "pinned";
    else if (item.parentUid === target) why = "here";
    if (why) base.refused.push({ uid, why });
    else picked.push(uid);
  }
  if (!picked.length) return { ...base, reason: "none" };
  // Reading order: rows of about one card height, then left to right.
  const rectOf = (u) => rects?.get(u) || { x: 0, y: 0, w: 0, h: 0 };
  picked.sort((a, b) => {
    const ra = rectOf(a);
    const rb = rectOf(b);
    const row = Math.round(ra.y / 120) - Math.round(rb.y / 120);
    return row || ra.x - rb.x || ra.y - rb.y;
  });
  if (picked.length > cap) return { ...base, send: picked, reason: "cap" };
  if (info.kind !== "section") return { ...base, ok: true, send: picked };
  const sr = rects?.get(target);
  const section = board.items.get(target);
  if (!sr || !section) return { ...base, reason: "broken" };
  const moving = new Set(picked);
  let top = sr.y + PAD_TOP;
  for (const m of section.members || []) {
    const mr = rects.get(m);
    if (mr && !moving.has(m)) top = Math.max(top, mr.y + mr.h + GAP);
  }
  const left = sr.x + PAD_X;
  const right = Math.max(sr.x + sr.w - PAD_X, left + Math.max(...picked.map((u) => rectOf(u).w)));
  let x = left;
  let y = top;
  let rowH = 0;
  for (const uid of picked) {
    const r = rectOf(uid);
    if (x > left && x + r.w > right) {
      x = left;
      y += rowH + GAP;
      rowH = 0;
    }
    base.at.set(uid, { x, y });
    x += r.w + GAP;
    rowH = Math.max(rowH, r.h);
  }
  return { ...base, ok: true, send: picked };
}

const WHY_TEXT = { locked: "locked", pinned: "pinned", section: "a section", chute: "a chute", target: "the section itself", here: "already there" };

// The short toast after a drop. `plan` from chuteSendPlan; `sent` how many went.
export function chuteToast(plan, sent = plan?.send?.length || 0) {
  if (!plan) return "";
  if (plan.reason === "broken") return "This chute's section is gone";
  if (plan.reason === "cap") return `A chute takes up to ${plan.cap} cards at once; you dropped ${plan.send.length}, so none were sent`;
  const whys = [...new Set((plan.refused || []).map((r) => WHY_TEXT[r.why]).filter(Boolean))];
  if (plan.reason === "none") return whys.length ? `Not sent: ${whys.join(", ")}` : "Nothing to send";
  const head = `Sent ${sent === 1 ? "1 card" : `${sent} cards`} to ${plan.title}`;
  return plan.refused?.length ? `${head}; ${plan.refused.length} not sent (${whys.join(", ")})` : head;
}
