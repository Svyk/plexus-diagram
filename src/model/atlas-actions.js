// Plexus Atlas, moving diagrams (docs/spec-plexus-atlas.md section 6; a page named by its title, from a stack, a chip or
// a crumb: docs/spec-plexus-levels.md section 8). Writes go through host.moveBlock, host.updateProps
// and host.setOpen; one pre-read decides, the index entry is only a hint. Undo puts back parent, order, exact props and
// open state.
import { isDiagramString, storedLayoutIn } from "../discovery.js";
import { displayName } from "./atlas-index.js";
import { queryActivePages } from "./atlas-active.js";
import { applyBlockTagDiff, tagsFromBoard } from "./atlas-tags.js";
import { boardPreview } from "./board.js";
import { readFollow } from "./follow.js";
import { isContainerString } from "./regions.js";
import { DEFAULT_BOARD_CARD, parseBoardRef, readPlexus, SCHEMA_VERSION, withBoardMarker } from "./schema.js";

// One pull_many for the moved block, the target board and the root board: props, string, order, open, immediate parent,
// ancestors (a set, for the cycle check) and direct children (for the insert order and the free spot on the target).
export const MOVE_READ_PULL = "[:block/uid :block/string :block/props :block/order :block/open {:block/_children [:block/uid]} {:block/parents [:block/uid]} {(limit :block/children nil) [:block/uid :block/string :block/order :block/props]}]";
// What serializeItemLayout writes for a card (src/model/schema.js), plus the follow-origin keys of a placed card.
export const CARD_KEYS = Object.freeze(["x", "y", "w", "h", "color", "collapsed", "pinned", "kids", "look", "fontSize", "textColor", "align", "fill", "border", "landmark", "glyph", "size", "fixedH"]);
export const FOLLOW_ORIGIN_KEYS = Object.freeze(["src", "head", "day"]);
export const PLACE_GAP = 48;

export const LABELS = Object.freeze({
  convertFirst: "Convert this diagram first",
  intoItself: "A board can't go inside itself",
  follows: "This board follows a source",
  gone: "This diagram is gone",
  targetGone: "That board is gone",
  failed: "The move did not finish",
});

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const str = (v) => (typeof v === "string" ? v : "");
const round1 = (n) => Math.round(n * 10) / 10;
const no = (label = "") => ({ ok: false, label });

const kidsOf = (node) => {
  const kids = Array.isArray(node?.[":block/children"]) ? node[":block/children"] : [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c?.[":block/order"] ?? a.i) - (b.c?.[":block/order"] ?? b.i) || a.i - b.i)
    .map(({ c }) => c)
    .filter(isObject);
};
const parentUidOf = (node) => {
  const up = node?.[":block/_children"];
  const first = Array.isArray(up) ? up[0] : up;
  return str(first?.[":block/uid"]);
};
const ancestorUids = (node) => {
  const list = node?.[":block/parents"];
  return new Set((Array.isArray(list) ? list : list ? [list] : []).map((p) => str(p?.[":block/uid"])).filter(Boolean));
};
const copy = (plexus) => (isObject(plexus) ? JSON.parse(JSON.stringify(plexus)) : null);

// Where a new child goes on a board: before its Connections, snapshots, regions or trails container, else last
// (insertOrder in src/session.js).
export function insertOrderOf(kids) {
  const at = kidsOf({ ":block/children": kids }).findIndex((k) => {
    const type = readPlexus(k[":block/props"])?.type;
    if (type === "edges" || type === "snapshots" || type === "regions" || type === "trails" || type === "sheets") return true;
    return isContainerString(k[":block/string"] ?? "");
  });
  return at >= 0 ? at : "last";
}

// The free spot right of a board's content (moveIntoBoard in src/session.js), from its direct children.
export function placeOn(board) {
  const preview = boardPreview({ uid: board?.[":block/uid"], string: str(board?.[":block/string"]), content: kidsOf(board) });
  const b = preview.bounds;
  return b ? { x: b.x + b.w + PLACE_GAP, y: b.y } : { x: 0, y: 0 };
}

// R7 A1-c: the spot for a board moved up a level, beside its former parent's card on the board it lands on: to the
// right, same top, PLACE_GAP between, then further right until it overlaps no direct child of that board. null when the
// former parent is not a direct card of that board (inside a section) or no spot is found in a few steps; the caller
// then uses placeOn.
const BESIDE_TRIES = 24;
export function placeBeside(board, besideUid, size = DEFAULT_BOARD_CARD) {
  const rects = [];
  let anchor = null;
  for (const k of kidsOf(board)) {
    const p = readPlexus(k[":block/props"]);
    if (!p || !isNum(p.x) || !isNum(p.y)) continue;
    const r = { x: p.x, y: p.y, w: isNum(p.w) ? p.w : DEFAULT_BOARD_CARD.w, h: isNum(p.h) ? p.h : DEFAULT_BOARD_CARD.h };
    if (str(k[":block/uid"]) === besideUid) anchor = r;
    rects.push(r);
  }
  if (!anchor) return null;
  const w = isNum(size?.w) ? size.w : DEFAULT_BOARD_CARD.w;
  const h = isNum(size?.h) ? size.h : DEFAULT_BOARD_CARD.h;
  const at = { x: anchor.x + anchor.w + PLACE_GAP, y: anchor.y };
  for (let i = 0; i < BESIDE_TRIES; i += 1) {
    const hit = rects.find((r) => at.x < r.x + r.w + PLACE_GAP && at.x + w + PLACE_GAP > r.x && at.y < r.y + r.h + PLACE_GAP && at.y + h + PLACE_GAP > r.y);
    if (!hit) return at;
    at.x = hit.x + hit.w + PLACE_GAP;
  }
  return null;
}

// Props of a block that goes from one board (or a page) onto another board: the follow-origin keys go, x and y are the
// new spot, w and h stay when set and are the board-card default otherwise. Every other key stays.
export function plexusForBoard(plexus, place) {
  const out = isObject(plexus) ? { ...plexus } : {};
  for (const k of FOLLOW_ORIGIN_KEYS) delete out[k];
  out.x = round1(place.x);
  out.y = round1(place.y);
  if (!isNum(out.w)) out.w = DEFAULT_BOARD_CARD.w;
  if (!isNum(out.h)) out.h = DEFAULT_BOARD_CARD.h;
  return out;
}

// Props of a block that leaves every board (to a page, or out of its root board): every card key goes. `changed` is
// false when there was nothing to strip. An empty result is no plexus key at all (null).
export function plexusForPage(plexus) {
  if (!isObject(plexus)) return { plexus: null, changed: false };
  const out = { ...plexus };
  let changed = false;
  for (const k of [...CARD_KEYS, ...FOLLOW_ORIGIN_KEYS]) {
    if (Object.prototype.hasOwnProperty.call(out, k)) { delete out[k]; changed = true; }
  }
  return { plexus: Object.keys(out).length ? out : null, changed };
}

export function createAtlasActions({ host, index, settings } = {}) {
  const collapseOutline = () => (typeof settings?.get === "function" ? settings.get("collapse-outline") : settings?.["collapse-outline"]) !== false;
  const grouped = (fn) => (typeof host?.group === "function" ? host.group(fn, "Atlas move") : fn());
  const pageTitleOf = (pageUid) => index?.entries?.().find((e) => e.pageUid === pageUid)?.pageTitle || "";

  function canDrop(uid, target) {
    const e = index?.get?.(uid);
    if (!e || !isObject(target)) return no();
    if (target.type === "board") {
      const t = index.get(target.uid);
      if (!t || t.uid === uid) return no();
      if (t.ancestors.includes(uid)) return no(LABELS.intoItself);
      if (t.follow) return no(LABELS.follows);
      if (t.kind === "native" || t.restored) return no(LABELS.convertFirst);
      if (e.parentUid === t.uid) return no(`Already in ${displayName(t)}`);
      return { ok: true, label: `Move into ${displayName(t)}` };
    }
    if (target.type === "page") {
      const pageUid = str(target.uid);
      const named = str(target.title);
      if (!pageUid && named) {
        // Reads nothing: the index says where the diagram is, the name tree whether the page exists.
        if (e.pageTitle === named && !e.parent) return no();
        const has = typeof index?.names === "function" ? index.names()?.has?.(named) : null;
        return { ok: true, label: has === false ? `Create page ${named} and move here` : `Move to page ${named}` };
      }
      if (!pageUid) return no();
      const title = pageTitleOf(pageUid) || named || "page";
      if (e.parentUid === pageUid) return no(`Already on ${title}`);
      // Already on that page under an ordinary bullet (not inside a board): "Move to page" would only jump it to the end.
      if (e.pageUid === pageUid && !e.parent) return no();
      return { ok: true, label: `Move to page ${title}` };
    }
    if (target.type === "out") {
      if (!e.root) return no();
      return { ok: true, label: `Move out to ${e.pageTitle || "the page"}` };
    }
    return no();
  }

  // R7 A1-c: where `Move up a level` takes a nested board: into the board that holds its parent board, beside the
  // parent's card; out to the page (beside the root board) when the parent is a top-level board. null when not nested.
  function upTarget(uid) {
    const e = index?.get?.(uid);
    if (!e?.parent) return null;
    const parent = index.get(e.parent);
    const grand = parent?.parent || null;
    if (grand) return { type: "board", uid: grand, beside: e.parent };
    return { type: "out" };
  }

  // The fields Undo hands back to index.applyMove.
  const entryPatch = (e) => (e ? { parentUid: e.parentUid, order: e.order, ancestors: e.ancestors.slice(), orderPath: e.orderPath.slice(), pageUid: e.pageUid, pageTitle: e.pageTitle } : null);

  // A page target by title gets its uid here: the page, else a new one (noted in the index as made here). A page made
  // by a move stays when the move fails or is undone.
  async function resolvePage(uid, target) {
    const hint = canDrop(uid, target);
    if (!hint.ok) return { hint };
    const title = str(target.title);
    let pageUid = null;
    try { pageUid = host.pageUid?.(title) || null; } catch { pageUid = null; }
    if (pageUid) return { target: { type: "page", uid: pageUid, title }, created: false };
    try { pageUid = (await host.ensurePage?.(title)) || null; } catch { pageUid = null; }
    if (!pageUid) return { hint: no(LABELS.failed) };
    index?.noteCreated?.(title);
    return { target: { type: "page", uid: pageUid, title }, created: true };
  }

  async function move(uid, target) {
    let created = false;
    if (isObject(target) && target.type === "page" && !str(target.uid) && str(target.title)) {
      const r = await resolvePage(uid, target);
      if (r.hint) return r.hint;
      target = r.target;
      created = r.created;
    }
    const hint = canDrop(uid, target);
    if (!hint.ok) return hint;
    const e = index.get(uid);
    const ids = [uid];
    if (target.type === "board") ids.push(target.uid);
    if (target.type === "out") ids.push(e.root);
    let nodes = [];
    try { nodes = host.pullMany(MOVE_READ_PULL, ids) || []; } catch { nodes = []; }
    const byUid = new Map(nodes.filter(isObject).map((n) => [str(n[":block/uid"]), n]));
    const m = byUid.get(uid);
    // The read decides: a block edited into ordinary text since the index last read it is no diagram to move.
    if (!m || !isDiagramString(str(m[":block/string"]))) return no(LABELS.gone);
    const prev = { parentUid: parentUidOf(m), order: m[":block/order"], plexus: copy(readPlexus(m[":block/props"])) };
    if (!prev.parentUid || !Number.isInteger(prev.order)) return no(LABELS.gone);
    const before = entryPatch(e);
    const oldParentBoard = e.parent;
    const moveBack = () => host.moveBlock(uid, prev.parentUid, prev.order);
    const propsBack = () => host.updateProps(uid, prev.plexus);

    // The writes and how to undo each, decided from the read before anything is written. `undoSteps` are the target's
    // own writes (stamp, collapse) that a full Undo puts back after the moved block.
    const steps = [];
    const undoSteps = [];
    const step = (run, back) => steps.push({ run, back });
    let patch;
    let label;
    let newParentBoard = null;
    let wroteProps = false;
    let stamped = null; // { uid, before: { kind, restored } } when the move stamps its target
    if (target.type === "board") {
      const t = byUid.get(target.uid);
      if (!t || !isDiagramString(str(t[":block/string"]))) return no(LABELS.targetGone);
      const tUid = target.uid;
      if (tUid === uid || ancestorUids(t).has(uid)) return no(LABELS.intoItself);
      if (prev.parentUid === tUid) return no(`Already in ${displayName(index.get(tUid) || { title: "" })}`);
      const tPlexus = readPlexus(t[":block/props"]);
      const tString = str(t[":block/string"]);
      if (readFollow(tPlexus) || parseBoardRef(tString)) return no(LABELS.follows);
      if (tPlexus?.native === true) return no(LABELS.convertFirst);
      const kids = kidsOf(t);
      let stamp = false;
      if (tPlexus?.v !== SCHEMA_VERSION) {
        if (storedLayoutIn(kids)) return no(LABELS.convertFirst);
        let native = null;
        try { native = host.pullNative?.(tUid); } catch { native = null; }
        const shapes = Array.isArray(native?.[":diagram/nodes"]) ? native[":diagram/nodes"].length : 0;
        if (shapes > 0) return no(LABELS.convertFirst);
        stamp = true;
      }
      if (stamp) {
        const tEntry = index.get(tUid);
        stamped = { uid: tUid, before: { kind: tEntry?.kind ?? "roam", restored: tEntry?.restored === true } };
        const tPrev = copy(tPlexus);
        step(() => host.updateProps(tUid, withBoardMarker(tPlexus, true)), () => host.updateProps(tUid, tPrev));
        undoSteps.push(() => host.updateProps(tUid, tPrev));
        if (collapseOutline() && t[":block/open"] !== false) {
          step(() => host.setOpen(tUid, false), () => host.setOpen(tUid, true));
          undoSteps.push(() => host.setOpen(tUid, true));
        }
      }
      const order = insertOrderOf(kids);
      const beside = str(target.beside) ? placeBeside(t, target.beside, prev.plexus) : null;
      const next = plexusForBoard(prev.plexus, beside || placeOn(t));
      step(() => host.moveBlock(uid, tUid, order), moveBack);
      step(() => host.updateProps(uid, next), propsBack);
      wroteProps = true;
      patch = { parentUid: tUid, order: order === "last" ? kids.length : order };
      newParentBoard = tUid;
      label = `Moved into ${displayName(index.get(tUid) || { title: "" })}`;
    } else if (target.type === "page") {
      const pageUid = target.uid;
      const title = pageTitleOf(pageUid) || str(target.title);
      if (prev.parentUid === pageUid) return no(`Already on ${title || "page"}`);
      const stripped = plexusForPage(prev.plexus);
      step(() => host.moveBlock(uid, pageUid, "last"), moveBack);
      if (stripped.changed) step(() => host.updateProps(uid, stripped.plexus), propsBack);
      wroteProps = stripped.changed;
      patch = { parentUid: pageUid, pageUid, pageTitle: title };
      label = `Moved to page ${title || "page"}`;
    } else {
      const r = byUid.get(e.root);
      if (!r || !isDiagramString(str(r[":block/string"]))) return no(LABELS.targetGone);
      if (!ancestorUids(m).has(e.root)) return no();
      const rParent = parentUidOf(r);
      const rOrder = r[":block/order"];
      if (!rParent || !Number.isInteger(rOrder)) return no(LABELS.targetGone);
      const stripped = plexusForPage(prev.plexus);
      step(() => host.moveBlock(uid, rParent, rOrder + 1), moveBack);
      if (stripped.changed) step(() => host.updateProps(uid, stripped.plexus), propsBack);
      wroteProps = stripped.changed;
      const root = index.get(e.root);
      patch = root
        ? { parentUid: rParent, order: rOrder + 1, ancestors: root.ancestors.slice(), orderPath: [...root.orderPath.slice(0, -1), rOrder + 1], pageUid: root.pageUid, pageTitle: root.pageTitle }
        : { parentUid: rParent, order: rOrder + 1 };
      newParentBoard = root?.parent ?? null;
      label = `Moved out to ${root?.pageTitle || e.pageTitle || "the page"}`;
    }
    // A write that throws part-way: put back every step that completed, newest first, and leave the index as it was.
    const done = [];
    try {
      await grouped(async () => {
        for (const s of steps) { await s.run(); done.push(s); }
      });
    } catch {
      try {
        await grouped(async () => {
          for (const s of done.reverse()) { try { await s.back(); } catch { /* keep putting back the rest */ } }
        });
      } catch { /* nothing more to do */ }
      return no(LABELS.failed);
    }
    const touchBoth = () => {
      if (oldParentBoard) index.touch(oldParentBoard);
      if (newParentBoard) index.touch(newParentBoard);
    };
    index.applyMove(uid, patch);
    if (stamped) index.applyKind?.(stamped.uid, { kind: "plexus", restored: false });
    touchBoth();

    let undone = false;
    const undo = async () => {
      if (undone) return;
      undone = true;
      await grouped(async () => {
        await host.moveBlock(uid, prev.parentUid, prev.order);
        if (wroteProps) await host.updateProps(uid, prev.plexus);
        for (const step of undoSteps) await step();
      });
      index.applyMove(uid, before ?? { parentUid: prev.parentUid, order: prev.order });
      if (stamped) index.applyKind?.(stamped.uid, stamped.before);
      touchBoth();
    };
    return { ok: true, label, undo, created };
  }

  // HEP-16: edit inline `#tag` tokens on a board block in one normal block-string write (one undo step).
  // Never touches `{{[[diagram]]}}` or layout props.
  async function editTags(uid, { add = [], remove = [] } = {}) {
    if (!uid) return { ok: false, label: LABELS.gone };
    let cur = null;
    try { cur = host.blockString?.(uid); } catch { cur = null; }
    if (typeof cur !== "string") {
      try { cur = host.pullEntity?.("[:block/string]", uid)?.[":block/string"] ?? null; } catch { cur = null; }
    }
    if (typeof cur !== "string" || !isDiagramString(cur)) return { ok: false, label: LABELS.gone };
    const next = applyBlockTagDiff(cur, { add, remove });
    if (next !== cur) {
      try { await host.updateString(uid, next); } catch { return { ok: false, label: "Could not update tags" }; }
    }
    index?.applyTags?.(uid, { string: next });
    index?.touchAll?.();
    return { ok: true, string: next, tags: index?.get?.(uid)?.tags || tagsFromBoard(next) };
  }

  // Gap #4: on-demand whole-graph "What has been active" (30d / 90d) read. Zero writes.
  function queryActive({ days = 30, includeDaily = false, limit } = {}) {
    const entries = index?.entries?.() || [];
    return queryActivePages({ host, entries, days, includeDaily, limit });
  }

  return { canDrop, move, upTarget, editTags, queryActive };
}
