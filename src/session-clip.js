// Session clip: duplicate, paste, send to board and outline expansion. Registers itself with extendSession,
// so every session gets the methods. Each method is one transaction (one write per created or changed
// block, auto-fit at the end); the model helpers stay pure and this file only wires them to the session api.
import { boardPreview, boundsOf, buildBoard, containerAt, descendantsOf, findEdge, rowDroppable, sectionFitPlan, toRelative, topLevelOf } from "./model/board.js";
import { parsePastedText, planEdgeClones, planSubtreeClone, refCardStrings } from "./model/clipboard.js";
import { mindMapLayout } from "./model/layout.js";
import { SECTION_TITLE, linkedCardsLayout, withTitle } from "./model/linked-cards.js";
import { isOldTableCard } from "./model/table-captions.js";
import { wrapTableNode } from "./model/roam-table.js";
import { isContainerString, parseRegion } from "./model/regions.js";
import { INK_STRING } from "./model/ink.js";
import { MIND_GAPS, branchColor, normalizeMindPreset } from "./model/mindmap.js";
import {
  DEFAULT_SIZES,
  FIT_PAD,
  PLEXUS_KEY,
  UNTITLED_BOARD,
  classifyString,
  edgeString,
  parseBoardTitle,
  readPlexus,
  semanticRef,
  serializeEdge,
  lookForNewString,
  serializeItemLayout,
} from "./model/schema.js";
import { capBulk, extendSession } from "./session.js";
import { MAX_GROUP_WRITES } from "./host/roam.js";

const UID = ":block/uid";
const STR = ":block/string";
const KIDS = ":block/children";
const PROPS = ":block/props";

const STACK_GAP = 24;
const OUTLINE_CARD = { w: 240, h: 72 };
const OUTLINE_DEPTH = 3;
export const SPREAD_CAP = 22;
const SPREAD_GAP = 40;

function findNode(node, uid) {
  if (!node) return null;
  if (node[UID] === uid) return node;
  for (const c of node[KIDS] ?? []) {
    const hit = findNode(c, uid);
    if (hit) return hit;
  }
  return null;
}

const isEnhancedBoardNode = (node) => Boolean(node)
  && readPlexus(node[PROPS])?.v === 2
  && classifyString(node[STR]).kind === "board";

extendSession((session, api) => {
  const { host } = api;
  const gen = () => host.generateUid();

  // Plain card whose position is resolved against the current model: parent = the section at its center.
  function placeCard(t, string, x, y, { w, h, color, fixedH } = {}, exclude) {
    const board = api.board();
    const rects = api.rects();
    const cw = w ?? DEFAULT_SIZES.card.w;
    const ch = h ?? DEFAULT_SIZES.card.h;
    const parent = containerAt(board, { x: x + cw / 2, y: y + ch / 2 }, { rects, exclude });
    const rel = toRelative(board, parent, { x, y }, rects);
    const layout = { x: rel.x, y: rel.y };
    if (w !== undefined) layout.w = w;
    if (h !== undefined) layout.h = h;
    if (color) layout.color = color;
    if (fixedH === true) layout.fixedH = true;
    const look = lookForNewString(string, api.setting("default-card-look", "block"));
    if (look) layout.look = look;
    return t.create({ parent, string, plexus: serializeItemLayout(layout) });
  }

  // An image card's regions live in a container child and point back at the card with d=<uid>. The copy gets its
  // own container and regions, each aimed at the new card; the originals keep their uids.
  function cloneRegions(t, node, oldUid, freshUid) {
    for (const kid of node[KIDS] ?? []) {
      const isBox = isContainerString(kid[STR] ?? "") || readPlexus(kid[PROPS])?.type === "regions";
      if (!isBox) continue;
      const box = t.create({ parent: freshUid, uid: gen(), string: kid[STR] ?? "", plexus: { type: "regions" }, open: false, order: "last" });
      for (const region of kid[KIDS] ?? []) {
        const text = region[STR] ?? "";
        const parsed = parseRegion(text);
        const string = parsed && parsed.drawingUid === oldUid ? text.replace(`d=${oldUid}`, `d=${freshUid}`) : text;
        t.create({ parent: box, uid: gen(), string, order: "last" });
      }
    }
  }

  // Clones `entries` ({uid, x, y}: world top-left of the copy) out of `src` ({board, node(uid)}) into this
  // board. Page, block, image and text cards become another card with the same string; notes, sections and
  // enhanced nested boards are cloned as a whole subtree. Connections between cloned items are cloned too.
  // keepUids (a cut's paste): a block whose uid is free again comes back under it, so refs to it still resolve.
  function cloneSet(t, src, entries, exclude, { keepUids = false } = {}) {
    const board = api.board();
    const used = new Set();
    const pick = (old) => {
      if (keepUids && typeof old === "string" && /^[\w-]+$/.test(old) && !used.has(old) && host.blockExists?.(old) === false) {
        used.add(old);
        return old;
      }
      return gen();
    };
    const rects = api.rects();
    const at = new Map(entries.map((e) => [e.uid, e]));
    const uidMap = new Map();
    const tops = [];
    for (const id of topLevelOf(src.board, entries.map((e) => e.uid))) {
      const e = at.get(id);
      const item = src.board.items.get(id);
      const node = src.node(id);
      if (!item || !node) continue;
      if (item.kind === "board" && !item.enhanced) continue;
      const parent = containerAt(board, { x: e.x + item.w / 2, y: e.y + item.h / 2 }, { rects, exclude });
      const rel = toRelative(board, parent, { x: e.x, y: e.y }, rects);
      const x = api.round1(rel.x);
      const y = api.round1(rel.y);
      const simple = item.type === "text" || ["page", "block", "image"].includes(item.kind);
      if (simple) {
        const plexus = { ...(readPlexus(node[PROPS]) ?? {}), x, y };
        delete plexus.pinned;
        const fresh = pick(id);
        uidMap.set(id, fresh);
        const isInk = Boolean(item.type === "text" && item.ink);
        t.create({ parent, uid: fresh, string: isInk ? INK_STRING : (node[STR] ?? ""), plexus });
        if (item.kind === "image") cloneRegions(t, node, id, fresh);
        tops.push(fresh);
        continue;
      }
      const patch = { x, y };
      if (item.type === "section") Object.assign(patch, { type: "section", w: item.w, h: item.h });
      // An old-form table card duplicates as a folded caption with the table under it.
      const tree = isOldTableCard(item) ? wrapTableNode(node, item.title) : node;
      const plan = planSubtreeClone(tree, { genUid: pick, parentUid: parent, order: api.insertOrder(parent), plexusPatch: patch, uidMap });
      const oldOf = new Map([...uidMap].map(([o, n]) => [n, o]));
      for (const c of plan.creates) {
        const plexus = c.props?.[PLEXUS_KEY] ? { ...c.props[PLEXUS_KEY] } : null;
        if (plexus) {
          if (src.board.items.has(oldOf.get(c.uid))) delete plexus.pinned;
          if (plexus.type === "edge") {
            if (uidMap.has(plexus.from)) plexus.from = uidMap.get(plexus.from);
            if (uidMap.has(plexus.to)) plexus.to = uidMap.get(plexus.to);
          }
        }
        const isInk = Boolean(plexus?.type === "text" && plexus.ink);
        t.create({
          parent: c.parent,
          uid: c.uid,
          string: isInk ? INK_STRING : c.string,
          plexus: plexus && Object.keys(plexus).length ? plexus : undefined,
          order: c.order,
          open: c.open === false ? false : undefined,
        });
      }
      tops.push(plan.creates[0].uid);
    }
    const edges = [...src.board.edges.values()].filter((edge) => edge.valid && uidMap.has(edge.from) && uidMap.has(edge.to));
    if (edges.length) {
      const refs = new Map();
      for (const [old, fresh] of uidMap) {
        const it = src.board.items.get(old);
        refs.set(fresh, it && (it.target?.kind === "page" || it.target?.kind === "block") ? semanticRef(it) : `((${fresh}))`);
      }
      const containerUid = api.ensureContainer(t);
      for (const c of planEdgeClones(edges, uidMap, { genUid: gen, containerUid, refOfNew: (fresh) => refs.get(fresh) })) {
        t.create({ parent: c.parent, uid: c.uid, string: c.string, plexus: c.props[PLEXUS_KEY], order: "last" });
      }
    }
    return tops;
  }

  const stackAt = (list, x, y) => list.map((string, i) => ({ string, x, y: y + i * (DEFAULT_SIZES.card.h + STACK_GAP) }));

  // Ref cards to the right of a board's content, stacked below each other.
  const outlineOrigin = (preview) => (preview.bounds ? { x: preview.bounds.x + preview.bounds.w + 48, y: preview.bounds.y } : { x: 0, y: 0 });

  Object.assign(session, {
    // New top-level uids. asRef=true makes ref cards instead. The pinned flag is not copied.
    duplicateItems(uids, { dx = 24, dy = 24, asRef = false } = {}) {
      return api.txn((t) => {
        const board = api.board();
        const rects = api.rects();
        const top = topLevelOf(board, uids ?? []);
        if (!top.length) return [];
        const exclude = new Set(top);
        let made;
        if (asRef) {
          made = top.map((id) => {
            const r = rects.get(id);
            // A ref to a caption card's table block shows the table; a ref to the caption would show one line.
            const tableUid = board.items.get(id)?.tableUid;
            return placeCard(t, tableUid ? `((${tableUid}))` : api.refOf(id), r.x + dx, r.y + dy, {}, exclude);
          });
        } else {
          const entries = top.map((id) => ({ uid: id, x: rects.get(id).x + dx, y: rects.get(id).y + dy }));
          made = cloneSet(t, { board, node: api.rawNode }, entries, exclude);
        }
        api.applyFit(t, made);
        return made;
      }).then((made) => made ?? []);
    },

    // PXD-5: cards dropped on a child row of another card. Each card's ref (a page card refs its page, a table card
    // its table) becomes a new last child of the row, in board order; the cards stay where they are. Sections and
    // boards are skipped. Resolves { added, undo } or null.
    refIntoRow(uids, rowUid) {
      const board = api.board();
      if (!board || !rowUid) return Promise.resolve(null);
      const at = new Map(board.order.map((u, i) => [u, i]));
      const top = topLevelOf(board, uids ?? [])
        .filter((id) => id !== rowUid && rowDroppable(board.items.get(id)))
        .sort((a, b) => at.get(a) - at.get(b));
      const refs = capBulk(top.map((id) => {
        const tableUid = board.items.get(id).tableUid;
        return tableUid ? `((${tableUid}))` : api.refOf(id);
      }).filter((s) => s !== `((${rowUid}))`), api.emit);
      if (!refs.length) return Promise.resolve(null);
      // Before the write: a view showing this row from outside the board (a block card) arms a watch on it.
      api.emit("rowref", rowUid);
      return api.txn((t) => {
        const made = refs.map((string) => t.create({ parent: rowUid, string }));
        return { added: made.length, undo: () => api.txn((u) => { for (const id of made) u.del(id); }) };
      }).then((res) => res ?? null);
    },

    // A detached copy of the items (and their subtrees and the connections between them) as a synthetic board
    // tree. A cut puts it in the clipboard payload, so the paste no longer depends on the deleted blocks.
    snapshotItems(uids) {
      const board = api.board();
      if (!board) return null;
      const top = topLevelOf(board, uids ?? []);
      if (!top.length) return null;
      const set = new Set(top);
      for (const id of top) for (const d of descendantsOf(board, id)) set.add(d);
      const copy = (id) => JSON.parse(JSON.stringify(api.rawNode(id) ?? null));
      const nodes = top.map(copy).filter(Boolean);
      if (!nodes.length) return null;
      const edgeNodes = [...board.edges.values()].filter((e) => e.valid && set.has(e.from) && set.has(e.to)).map((e) => copy(e.uid)).filter(Boolean);
      if (edgeNodes.length) nodes.push({ [UID]: "plexus-cut-edges", [STR]: "Connections", [PROPS]: { [PLEXUS_KEY]: { type: "edges" } }, [KIDS]: edgeNodes });
      return { [UID]: session.uid, [STR]: "", [KIDS]: nodes };
    },

    // data comes from parseClipboard (the `plexus` payload or its `.data`). mode 'refs' makes ref cards,
    // 'clone' clones the copied items (from this board or, for another board, from its pulled tree). A payload
    // with a `snapshot` (a cut) is always cloned from the snapshot: the source blocks are gone.
    pasteItems(data, { x = 0, y = 0, mode = "refs" } = {}) {
      const payload = data?.kind === "plexus" ? data.data : data;
      if (!payload || !Array.isArray(payload.items) || !payload.items.length) return Promise.resolve([]);
      if (payload.snapshot && typeof payload.snapshot === "object") mode = "clone";
      return api.txn((t) => {
        let made;
        if (mode === "clone") {
          let src;
          if (payload.snapshot && typeof payload.snapshot === "object") {
            const board = buildBoard(payload.snapshot);
            if (!board) return [];
            src = { board, node: (id) => findNode(payload.snapshot, id) };
          } else if (payload.board === session.uid) src = { board: api.board(), node: api.rawNode };
          else {
            const pulled = host.pullBoard(payload.board);
            const board = pulled ? buildBoard(pulled) : null;
            if (!board) return [];
            src = { board, node: (id) => findNode(pulled, id) };
          }
          const bounds = payload.bounds ?? boundsOf(payload.items) ?? { x: 0, y: 0 };
          const entries = payload.items.map((i) => ({ uid: i.uid, x: x + (i.x - bounds.x), y: y + (i.y - bounds.y) }));
          made = cloneSet(t, src, entries, undefined, { keepUids: Boolean(payload.snapshot) });
        } else {
          made = capBulk(refCardStrings(payload, { x, y }), api.emit).map((c) => placeCard(t, c.string, c.x, c.y, { w: c.w, h: c.h, color: c.color, fixedH: c.fixedH }));
        }
        api.applyFit(t, made);
        return made;
      }).then((made) => made ?? []);
    },

    // text: raw clipboard text or the entries parsePastedText returned.
    pasteText(text, { x = 0, y = 0 } = {}) {
      const list = (Array.isArray(text) ? text : parsePastedText(text))
        .map((e) => (typeof e === "string" ? e : e?.string))
        .filter((s) => typeof s === "string" && s.trim() !== "");
      if (!list.length) return Promise.resolve([]);
      return api.txn((t) => {
        const made = capBulk(stackAt(list, x, y), api.emit).map((c) => placeCard(t, c.string, c.x, c.y));
        api.applyFit(t, made);
        return made;
      }).then((made) => made ?? []);
    },

    // Adds ref cards for the items to the right of the target board's content. Resolves {added, title} or null.
    sendToBoard(uids, targetUid) {
      const board = api.board();
      if (!board || !targetUid || targetUid === session.uid) return Promise.resolve(null);
      const top = topLevelOf(board, uids ?? []).filter((id) => id !== targetUid);
      if (!top.length) return Promise.resolve(null);
      const node = api.rawNode(targetUid);
      if (node) {
        if (!isEnhancedBoardNode(node)) return Promise.resolve(null);
        const origin = outlineOrigin(boardPreview({ uid: targetUid, string: node[STR], content: node[KIDS] ?? [] }));
        const title = parseBoardTitle(node[STR]) || UNTITLED_BOARD;
        return api.txn((t) => {
          for (const c of stackAt(top.map((id) => api.refOf(id)), origin.x, origin.y)) {
            t.create({ parent: targetUid, string: c.string, plexus: serializeItemLayout({ x: c.x, y: c.y }) });
          }
          return { added: top.length, title };
        }).then((res) => res ?? null);
      }
      const pulled = host.pullBoard(targetUid);
      if (!isEnhancedBoardNode(pulled)) return Promise.resolve(null);
      const target = buildBoard(pulled);
      const origin = outlineOrigin(boardPreview({ uid: targetUid, string: pulled[STR], content: pulled[KIDS] ?? [] }));
      const cards = stackAt(top.map((id) => api.refOf(id)), origin.x, origin.y);
      return api.queue.run(async () => {
        for (let i = 0; i < cards.length; i++) {
          await host.createBlock({
            parentUid: targetUid,
            order: target.containerIndex >= 0 ? target.containerIndex + i : "last",
            string: cards[i].string,
            props: { [PLEXUS_KEY]: serializeItemLayout({ x: cards[i].x, y: cards[i].y }) },
          });
        }
        return { added: cards.length, title: target.title || UNTITLED_BOARD };
      }).catch((err) => {
        console.error("[plexus session] sendToBoard", err);
        api.emit("toast", { message: "Couldn't send the cards to that board." });
        return null;
      });
    },

    // CH-4: one block-ref card per direct child in a column right of the card, an arrow from the card to each.
    // Children already on the board as ref cards are skipped. Two writes per child, so the cap is 22.
    spreadChildren(cardUid) {
      const none = { added: 0, skipped: 0 };
      const board = api.board();
      const item = board?.items.get(cardUid);
      if (!item || item.type !== "card") return Promise.resolve(none);
      let kids;
      if (item.kind === "note") kids = (item.content ?? []).map((n) => ({ uid: n[UID] ?? n.uid, string: n[STR] ?? n.string ?? "" }));
      else if (item.kind === "block") kids = (host.pullTree(item.target.uid, 1, 60) ?? []).map((n) => ({ uid: n[UID] ?? n.uid, string: n[STR] ?? n.string ?? "" }));
      else return Promise.resolve(none);
      const onBoard = new Set();
      for (const it of board.items.values()) if (it.target?.kind === "block" && it.target.uid) onBoard.add(it.target.uid);
      const seen = new Set();
      const fresh = [];
      let skipped = 0;
      for (const k of kids) {
        if (!k.uid || seen.has(k.uid)) continue;
        seen.add(k.uid);
        if (/^BT_attrDue::/.test(String(k.string).trim())) continue;
        if (onBoard.has(k.uid)) { skipped++; continue; }
        fresh.push(k);
      }
      if (!fresh.length) return Promise.resolve({ added: 0, skipped });
      const list = fresh.length > SPREAD_CAP ? fresh.slice(0, SPREAD_CAP) : fresh;
      if (fresh.length > SPREAD_CAP) api.emit("toast", { message: `Added ${SPREAD_CAP} of ${fresh.length} (Roam undo holds 50 changes)` });
      const own = api.rects().get(cardUid);
      if (!own) return Promise.resolve(none);
      const x = own.x + own.w + SPREAD_GAP;
      return api.txn((t) => {
        const refOfCard = api.refOf(cardUid);
        const container = api.ensureContainer(t);
        const made = [];
        let y = own.y;
        for (const k of list) {
          const id = placeCard(t, `((${k.uid}))`, x, y);
          made.push(id);
          t.create({
            parent: container,
            order: "last",
            string: edgeString({ srcRef: refOfCard, dstRef: `((${k.uid}))`, dir: "one", label: "" }),
            plexus: serializeEdge({ from: cardUid, to: id, dir: "one" }),
          });
          y += DEFAULT_SIZES.card.h + STACK_GAP;
        }
        api.applyFit(t, made);
        return { added: made.length, skipped, total: fresh.length };
      }).then((res) => res ?? none);
    },

    // PXD-8: `refs` ({ uid, pageTitle } from host.linkedRefBlocks) as ref cards right of the card, flat or one section
    // per page. Blocks that already have a ref card on this board are skipped. One write per card and per section,
    // so they share the spread cap. `ids` are the new cards (flat) or the new sections (by page).
    addLinkedRefCards(cardUid, refs, mode = "flat") {
      const none = { ids: [], added: 0, sections: 0, total: 0, left: 0 };
      const board = api.board();
      const item = board?.items.get(cardUid);
      const own = api.rects().get(cardUid);
      if (!item || item.type !== "card" || !own) return Promise.resolve(none);
      const skip = new Set();
      for (const it of board.items.values()) if (it.target?.kind === "block" && it.target.uid) skip.add(it.target.uid);
      const size = (name, fallback) => {
        const n = Number(api.setting(name, fallback));
        return Number.isFinite(n) && n >= 40 ? n : fallback;
      };
      const card = { w: size("default-card-width", DEFAULT_SIZES.card.w), h: size("default-card-height", DEFAULT_SIZES.card.h) };
      // A card with no stored size is drawn at DEFAULT_SIZES.card, so any other default size is written on each card.
      const sized = card.w !== DEFAULT_SIZES.card.w || card.h !== DEFAULT_SIZES.card.h ? card : {};
      // The whole batch goes into one parent: the nearest section around the card that auto-fit grows and that can
      // grow to hold it without covering anything beside it, else the next one out, else the board. Every other item
      // is in the way, sections between the card and the parent included, so nothing lands across a frame it is not
      // inside.
      const fitOn = ![false, "false"].includes(api.setting("auto-fit-sections", true));
      const upOf = (u) => board.items.get(u)?.parentUid;
      const around = (u) => {
        const out = [];
        for (let p = upOf(u); p && p !== board.uid; p = upOf(p)) out.push(p);
        return out;
      };
      const grows = (u) => {
        const s = board.items.get(u);
        return s?.type === "section" && s.autofit !== false && !s.pinned;
      };
      const all = api.rects();
      const frameOf = (it) => {
        const r = all.get(it.uid);
        return r && it.type === "section" ? withTitle(r) : r;
      };
      const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      const holds = (s, r) => r.x >= s.x && r.y >= s.y && r.x + r.w <= s.x + s.w && r.y + r.h <= s.y + s.h;
      // A section with one card is the least that can go in.
      const least = mode === "page" ? 2 : 1;
      const attempt = (parent) => {
        const mine = new Set([cardUid, ...(parent === board.uid ? [] : [parent, ...around(parent)])]);
        const avoid = [];
        for (const it of board.items.values()) {
          const r = mine.has(it.uid) ? null : frameOf(it);
          if (r) avoid.push(r);
        }
        // A group that starts in the parent's top FIT_PAD would grow it upward, and auto-fit then rewrites every
        // member. Below the pad it only grows right and down. A new section's title stays inside the frame too.
        const homeRect = parent === board.uid ? null : all.get(parent);
        const top = homeRect ? Math.max(own.y, homeRect.y + (mode === "page" ? Math.max(FIT_PAD, SECTION_TITLE) : FIT_PAD)) : own.y;
        const from = { ...own, y: top };
        // Auto-fit writes in the same txn: each section it grows, and each member of one whose origin moves. With the
        // creates they must fit one undo group, or one Cmd+Z undoes only part of the add, so the cap comes down.
        // `moved` are the grown sections around the parent whose top-left moves.
        const fitPlan = (plan, skipFit) => {
          if (!fitOn) return { n: 0, moved: new Set(), grown: [] };
          const tops = plan.sections.length ? plan.sections : plan.cards.map((c) => ({ ...c, ...card }));
          const rects = new Map(all);
          const ups = new Map();
          tops.forEach((r, i) => {
            rects.set(`new:${i}`, { x: r.x, y: r.y, w: r.w, h: r.h });
            ups.set(`new:${i}`, parent);
          });
          const grown = sectionFitPlan(board, rects, [...ups.keys()], { skip: skipFit, parentOf: (u) => ups.get(u) ?? upOf(u) });
          const ids = new Set(grown.map((g) => g.uid));
          const moved = new Set();
          let n = grown.length;
          for (const g of grown) {
            const old = all.get(g.uid);
            if (old && Math.abs(g.rect.x - old.x) < 0.01 && Math.abs(g.rect.y - old.y) < 0.01) continue;
            if (g.uid !== parent) moved.add(g.uid);
            n += board.items.get(g.uid).members.filter((m) => !ids.has(m)).length;
          }
          return { n, moved, grown };
        };
        const over = (plan, skipFit) => plan.added + plan.sections.length + fitPlan(plan, skipFit).n - MAX_GROUP_WRITES;
        let cap = SPREAD_CAP;
        let plan = linkedCardsLayout(from, refs, { mode, skip, cap, card, avoid });
        // When even the least add would be over, auto-fit leaves the sections around the parent whose top-left would
        // move as they are (they already hold a section inside their pad), so it rewrites none of their members.
        const skipFit = over(linkedCardsLayout(from, refs, { mode, skip, cap: least, card, avoid })) > 0 ? fitPlan(plan).moved : new Set();
        for (let n = over(plan, skipFit); n > 0 && cap > least; n = over(plan, skipFit)) {
          cap = Math.max(least, cap - n);
          plan = linkedCardsLayout(from, refs, { mode, skip, cap, card, avoid });
        }
        return { parent, plan, skipFit, grown: fitPlan(plan, skipFit).grown };
      };
      // A section that grows must not come over anything it was not over before, other than what it holds, and must
      // stay inside a section around it that does not grow.
      const fits = ({ grown }) => {
        const ids = new Set(grown.map((g) => g.uid));
        return grown.every((g) => {
          const inner = descendantsOf(board, g.uid);
          const outer = new Set(around(g.uid));
          const old = all.get(g.uid);
          for (const it of board.items.values()) {
            if (it.uid === g.uid || inner.has(it.uid) || outer.has(it.uid)) continue;
            const r = frameOf(it);
            if (r && hit(g.rect, r) && !(old && hit(old, r))) return false;
          }
          const up = upOf(g.uid);
          return !up || up === board.uid || ids.has(up) || (all.has(up) && holds(all.get(up), g.rect));
        });
      };
      let pick = null;
      for (const p of [...(fitOn ? around(cardUid).filter(grows) : []), board.uid]) {
        pick = attempt(p);
        if (p === board.uid || fits(pick)) break;
      }
      const { parent, plan, skipFit } = pick;
      if (!plan.added) return Promise.resolve({ ...none, total: plan.total, left: plan.left });
      return api.txn((t) => {
        const rects = api.rects();
        const rel = (x, y) => toRelative(board, parent, { x, y }, rects);
        const ids = plan.cards.map((c) => t.create({ parent, string: c.string, plexus: serializeItemLayout({ ...rel(c.x, c.y), ...sized }) }));
        const touched = [...ids];
        for (const s of plan.sections) {
          const sectionUid = t.create({ parent, string: s.title, plexus: serializeItemLayout({ type: "section", ...rel(s.x, s.y), w: s.w, h: s.h }) });
          ids.push(sectionUid);
          touched.push(sectionUid);
          for (const c of s.cards) {
            touched.push(t.create({ parent: sectionUid, string: c.string, plexus: serializeItemLayout({ x: c.x - s.x, y: c.y - s.y, ...sized }) }));
          }
        }
        api.applyFit(t, touched, { skip: skipFit });
        return { ids, added: plan.added, sections: plan.sections.length, total: plan.total, left: plan.left };
      }).then((res) => res ?? none);
    },

    // The source card's child blocks become a mind map of ref cards (blocks stay canonical in Roam) plus one
    // connection per parent -> child. Children that already have a card on this board are reused, not moved.
    // Options default to the pre-preset behavior: right, normal gaps, depth 3, refs included, no branch color.
    expandOutline(cardUid, options = {}) {
      const none = { added: 0, edges: 0 };
      const opts = options && typeof options === "object" ? options : {};
      const max = Number.isFinite(opts.max) ? opts.max : 24;
      const preset = normalizeMindPreset({
        direction: opts.direction,
        spacing: opts.spacing,
        depth: opts.depth ?? OUTLINE_DEPTH,
        includeRefs: opts.includeRefs,
        colorBranches: opts.colorBranches,
      });
      const gaps = MIND_GAPS[preset.spacing];
      const board = api.board();
      const item = board?.items.get(cardUid);
      if (!item || item.type !== "card") return Promise.resolve(none);
      const plain = (list) => list.filter((n) => n?.uid).map((n) => ({
        uid: n.uid,
        string: n.string ?? "",
        children: plain(n.children ?? []),
      }));
      const rawTree = (list) => list.filter((n) => n?.[UID]).map((n) => ({
        uid: n[UID],
        string: n[STR] ?? "",
        children: rawTree(api.kidsOf(n)),
      }));
      let tree;
      if (item.kind === "note") tree = rawTree(api.kidsOf({ [KIDS]: item.content }));
      else if (item.kind === "block") tree = plain(host.pullTree(item.target.uid, preset.depth, max) ?? []);
      else if (item.kind === "page") tree = plain(host.pagePreview(item.target.title, preset.depth, max)?.blocks ?? []);
      else return Promise.resolve(none);

      // Depth limit and at most `max` nodes; shallow levels win when the cap bites.
      // A skipped block ref is not counted (same as a node past the depth limit).
      const flat = [];
      const walk = (list, depth, parent) => {
        for (const n of list) {
          if (depth > preset.depth || flat.some((f) => f.uid === n.uid)) continue;
          if (!preset.includeRefs && classifyString(n.string).kind === "block") continue;
          const entry = { uid: n.uid, depth, parent, at: flat.length };
          flat.push(entry);
          walk(n.children, depth + 1, n.uid);
        }
      };
      walk(tree, 1, null);
      const chosen = new Set([...flat].sort((a, b) => a.depth - b.depth || a.at - b.at).slice(0, Math.max(0, max)).map((f) => f.uid));
      const picked = flat.filter((f) => chosen.has(f.uid));
      if (!picked.length) return Promise.resolve(none);

      const rects = api.rects();
      const own = rects.get(cardUid);
      const onBoard = new Map();
      for (const it of board.items.values()) {
        if (it.uid !== cardUid && it.target?.kind === "block" && !onBoard.has(it.target.uid)) onBoard.set(it.target.uid, it.uid);
      }
      const nodes = new Map(picked.map((f) => {
        const have = onBoard.get(f.uid);
        const r = have ? rects.get(have) : null;
        return [f.uid, { uid: f.uid, w: r?.w ?? OUTLINE_CARD.w, h: r?.h ?? OUTLINE_CARD.h, children: [] }];
      }));
      const root = { uid: cardUid, w: own.w, h: own.h, children: [] };
      for (const f of picked) (f.parent && nodes.has(f.parent) ? nodes.get(f.parent) : root).children.push(nodes.get(f.uid));
      const layout = mindMapLayout(root, { direction: preset.direction, hGap: gaps.hGap, vGap: gaps.vGap });
      const colorOf = new Map();
      if (preset.colorBranches) {
        let branch = 0;
        for (const f of picked) {
          if (f.parent && colorOf.has(f.parent)) colorOf.set(f.uid, colorOf.get(f.parent));
          else colorOf.set(f.uid, branchColor(branch++));
        }
      }

      return api.txn((t) => {
        const cardOf = new Map();
        const refOfCard = new Map([[cardUid, api.refOf(cardUid)]]);
        const created = [];
        // A reused card stays where it is, so its descendants are laid out relative to where it really sits (its own
        // slot is ignored): shift is the slot -> actual offset each new card inherits from its nearest reused ancestor.
        const shift = new Map();
        for (const f of picked) {
          const p = layout.get(f.uid);
          const have = onBoard.get(f.uid);
          if (have) {
            const r = rects.get(have);
            shift.set(f.uid, r ? { dx: r.x - (own.x + p.x), dy: r.y - (own.y + p.y) } : { dx: 0, dy: 0 });
            cardOf.set(f.uid, have);
            refOfCard.set(have, api.refOf(have));
            continue;
          }
          const inherited = shift.get(f.parent) ?? { dx: 0, dy: 0 };
          const spec = colorOf.has(f.uid) ? { ...OUTLINE_CARD, color: colorOf.get(f.uid) } : OUTLINE_CARD;
          const id = placeCard(t, `((${f.uid}))`, own.x + p.x + inherited.dx, own.y + p.y + inherited.dy, spec);
          cardOf.set(f.uid, id);
          refOfCard.set(id, `((${f.uid}))`);
          created.push(id);
        }
        let edges = 0;
        let container = null;
        for (const f of picked) {
          const from = f.parent && cardOf.has(f.parent) ? cardOf.get(f.parent) : cardUid;
          const to = cardOf.get(f.uid);
          if (from === to || findEdge(board, from, to)) continue;
          container ??= api.ensureContainer(t);
          t.create({
            parent: container,
            order: "last",
            string: edgeString({ srcRef: refOfCard.get(from), dstRef: refOfCard.get(to), dir: "one", label: "" }),
            plexus: serializeEdge({ from, to, dir: "one" }),
          });
          edges++;
        }
        api.applyFit(t, created);
        const skipped = flat.length - picked.length; // beyond the node cap (deeper than the depth limit is not counted)
        return skipped > 0 ? { added: created.length, edges, skipped, total: flat.length } : { added: created.length, edges };
      }).then((res) => res ?? none);
    },
  });
});
