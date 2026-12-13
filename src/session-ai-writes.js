// R11 HEP-17 / HEP-18: session calls behind the AI tools (text and shapes, mind maps, colours, moves, deletes with a
// restore payload, restore) and the two mind map edits (delete a node keeping its children, turn a map into cards).
// Each call is one transaction, so one undo step. Registers itself with extendSession; extension.js imports it.
import { containerAt, toRelative } from "./model/board.js";
import { readPlexus, serializeEdge, serializeItemLayout, writeMind } from "./model/schema.js";
import { planDeleteNodeKeepChildren, planMindMapToCards } from "./model/mind-tree.js";
import { RESTORE_VERSION } from "./model/board-writes.js";
import { LOCKED_TOAST, isBoardLocked, isItemLocked } from "./model/lock.js";
import { extendSession } from "./session.js";

const UID = ":block/uid";
const STR = ":block/string";
const PROPS = ":block/props";
const OPEN = ":block/open";

extendSession((session, api) => {
  const boardUid = api.uid;
  const board = () => api.board();
  const rects = () => api.rects();
  const parentOf = (id) => api.ix().get(id)?.parent?.[UID] || "";
  const worldOf = (id, moved) => (id === boardUid ? { x: 0, y: 0 } : moved?.get(id) ?? rects().get(id) ?? { x: 0, y: 0 });
  const hasEdgeContainer = () => Boolean(board()?.containerUid)
    || api.kidsOf(api.rawNode(boardUid)).some((k) => readPlexus(k[PROPS])?.type === "edges");

  // A section uid's ancestors on this board, the section itself first.
  const chainOf = (id) => {
    const out = [];
    for (let at = id; at && at !== boardUid && out.length < 200; at = board().items.get(at)?.parentUid) out.push(at);
    return out;
  };

  // One block and its subtree as plain data for a restore. lossy: blocks whose props hold more than plexus.
  const snapshot = (id, lossy) => {
    const node = api.rawNode(id);
    if (!node) return null;
    const parent = parentOf(id);
    const order = api.kidsOf(api.rawNode(parent)).findIndex((k) => k[UID] === id);
    const walk = (n, top) => {
      const props = n[PROPS] && typeof n[PROPS] === "object" ? n[PROPS] : null;
      const plexus = readPlexus(props);
      if (props && Object.keys(props).some((k) => k.replace(/^:/, "") !== "plexus")) lossy.add(n[UID]);
      const out = { uid: n[UID], string: String(n[STR] ?? "") };
      if (top) { out.parent = parent; out.order = Math.max(0, order); }
      if (n[OPEN] === false) out.open = false;
      if (plexus) out.plexus = api.clone(plexus);
      out.children = api.kidsOf(n).map((k) => walk(k, false));
      return out;
    };
    return walk(node, true);
  };

  Object.assign(session, {
    // Text items and shapes at world positions (placeTextItems). `into` puts one in that section.
    aiAddTexts(list) {
      return api.txn((t) => {
        const b = board();
        const r = rects();
        const ids = [];
        for (const s of list) {
          const parent = s.into || containerAt(b, { x: s.x + s.w / 2, y: s.y + s.h / 2 }, { rects: r });
          const rel = toRelative(b, parent, { x: s.x, y: s.y }, r);
          const layout = { type: "text", x: api.round1(rel.x), y: api.round1(rel.y) };
          if (s.shape || s.sized) { layout.w = s.w; layout.h = s.h; }
          for (const k of ["shape", "color", "align", "fontSize", "borderWidth", "borderStyle"]) if (s[k] != null) layout[k] = s[k];
          ids.push(t.create({ parent, string: s.string, plexus: serializeItemLayout(layout) }));
        }
        api.applyFit(t, ids);
        return ids;
      });
    },

    // A mind map from a checked outline (mindOutlineSpec): the root card at `point` (world), every node a block.
    aiAddMindMap({ tree, point, into = null, mind = {} } = {}) {
      return api.txn((t) => {
        const b = board();
        const r = rects();
        const parent = into || containerAt(b, point, { rects: r });
        const rel = toRelative(b, parent, point, r);
        const layout = { type: "card", x: api.round1(rel.x), y: api.round1(rel.y), mind: writeMind(mind) };
        if (tree.color) layout.color = tree.color;
        const root = t.create({ parent, string: tree.text, plexus: serializeItemLayout(layout) });
        const nodes = [root];
        const add = (pid, kids) => {
          for (const k of kids) {
            const id = t.create({ parent: pid, string: k.text, order: "last" });
            // Merged into the create by the commit: one write, and no card layout keys on a node.
            if (k.color) t.props(id, { color: k.color });
            nodes.push(id);
            add(id, k.children || []);
          }
        };
        add(root, tree.children || []);
        api.applyFit(t, [root]);
        return { uid: root, nodes };
      });
    },

    // Kinds the AI tools may touch: a board item, an arrow, or a node inside a mind map on this board.
    aiKindOf(id) {
      const b = board();
      if (!b || !id) return "";
      if (b.items.has(id)) return "item";
      if (b.edges.has(id)) return "edge";
      return session.mindOwner?.(id) ? "node" : "";
    },

    // updates: [{ uid, color }] (color null clears). Props only; strings are not touched.
    aiRecolor(updates) {
      return api.txn((t) => {
        let n = 0;
        for (const { uid, color } of updates) {
          const kind = session.aiKindOf(uid);
          if (kind === "item") t.props(uid, api.itemPlexus(uid, { color: color ?? undefined }));
          else if (kind === "edge") t.props(uid, api.edgePlexus(uid, { color: color ?? undefined }));
          else if (kind === "node") {
            const next = { ...api.rawPlexus(uid) };
            if (color) next.color = color;
            else delete next.color;
            t.props(uid, next);
          } else continue;
          n += 1;
        }
        return n;
      });
    },

    // moves: [{ uid, x?, y?, w?, h?, section? }] in world units; section null = the board, a uid = that section,
    // left out = where it is. A target section that moves in the same call is read at its new place.
    aiMoveItems(moves) {
      const b = board();
      const r = rects();
      const next = new Map();
      for (const m of moves) {
        const cur = r.get(m.uid);
        next.set(m.uid, { x: m.x ?? cur.x, y: m.y ?? cur.y, w: m.w ?? cur.w, h: m.h ?? cur.h });
      }
      return api.txn((t) => {
        const ids = [];
        for (const m of moves) {
          const item = b.items.get(m.uid);
          const to = m.section === undefined ? item.parentUid : (m.section || boardUid);
          const at = next.get(m.uid);
          const base = worldOf(to, next);
          if (to !== item.parentUid) t.move(m.uid, to, api.insertOrder(to));
          const patch = { x: api.round1(at.x - base.x), y: api.round1(at.y - base.y) };
          if (m.w != null) patch.w = api.round1(m.w);
          if (m.h != null) { patch.h = api.round1(m.h); if (item.type !== "section") patch.fixedH = true; }
          t.props(m.uid, api.itemPlexus(m.uid, patch));
          ids.push(m.uid);
        }
        api.applyFit(t, ids);
        return ids.length;
      });
    },

    // Throws when a move is not possible: an unknown, pinned or locked item, a locked board, a target that is not a
    // section, or a section moved into itself.
    aiCheckMoves(moves) {
      const b = board();
      const boardLocked = isBoardLocked(b);
      for (const m of moves) {
        const item = b.items.get(m.uid);
        if (!item) throw new Error(`Not a card or section on this board: ${m.uid}`);
        if (boardLocked || isItemLocked(item, b)) throw new Error(`${m.uid} is locked: unlock it first`);
        if (item.pinned) throw new Error(`${m.uid} is pinned: unpin it first`);
        if (m.section) {
          const sec = b.items.get(m.section);
          if (!sec || sec.type !== "section") throw new Error(`Not a section on this board: ${m.section}`);
          if (chainOf(m.section).includes(m.uid)) throw new Error(`A section cannot go inside itself: ${m.uid}`);
        }
      }
    },

    // What deleting `uids` takes off the board: the blocks themselves (a section with its contents, a card with its
    // outline) and every arrow that ends on one of them, as a restore payload. Nothing is written.
    aiDeletePlan(uids) {
      const b = board();
      const boardLocked = isBoardLocked(b);
      const items = new Set();
      const edges = new Set();
      for (const id of uids) {
        if (b.items.has(id)) {
          const it = b.items.get(id);
          if (boardLocked || isItemLocked(it, b)) throw new Error(`${id} is locked: unlock it first`);
          if (it.pinned) throw new Error(`${id} is pinned: unpin it first`);
          items.add(id);
        } else if (b.edges.has(id)) {
          if (boardLocked) throw new Error(`${id} is locked: unlock it first`);
          edges.add(id);
        } else throw new Error(`Not a card, section or arrow on this board: ${id}`);
      }
      // Everything inside a deleted section goes with it. Refuse if any descendant is locked.
      const gone = new Set(items);
      for (const item of b.items.values()) {
        if (chainOf(item.uid).some((a) => items.has(a))) {
          if (isItemLocked(item, b)) throw new Error(`${item.uid} is locked: unlock it first`);
          gone.add(item.uid);
        }
      }
      for (let round = 0; round < 2; round += 1) {
        for (const e of b.edges.values()) if (gone.has(e.from) || gone.has(e.to) || edges.has(e.from) || edges.has(e.to)) edges.add(e.uid);
      }
      const top = [...items].filter((id) => !chainOf(b.items.get(id).parentUid).some((a) => items.has(a)));
      const lossy = new Set();
      const blocks = [...top, ...edges].map((id) => snapshot(id, lossy)).filter(Boolean);
      return { top: [...top, ...edges], items: [...gone], edges: [...edges], restore: { v: RESTORE_VERSION, board: boardUid, blocks }, lossy: [...lossy] };
    },

    aiDelete(topUids) {
      return api.txn((t) => {
        for (const id of topUids) if (api.rawNode(id)) t.del(id);
        return topUids.length;
      });
    },

    // Puts back what aiDeletePlan recorded: parents first, siblings in their old order.
    aiRestore(blocks) {
      for (const top of blocks) {
        const walk = (b) => { if (api.rawNode(b.uid)) throw new Error(`Block ${b.uid} is already on the board`); for (const k of b.children || []) walk(k); };
        walk(top);
      }
      return api.txn((t) => {
        const made = [];
        const make = (b, parent, order) => {
          const id = t.create({ parent, uid: b.uid, string: String(b.string ?? ""), order, ...(b.open === false ? { open: false } : {}) });
          if (b.plexus) t.props(id, b.plexus);
          made.push(id);
          (b.children || []).forEach((k, i) => make(k, id, i));
        };
        const sorted = blocks.slice().sort((a, b) => (a.parent === b.parent ? (a.order ?? 0) - (b.order ?? 0) : a.parent < b.parent ? -1 : 1));
        for (const b of sorted) {
          let parent = b.parent;
          if (!api.rawNode(parent)) parent = b.plexus?.from && b.plexus?.to ? api.ensureContainer(t) : boardUid;
          const kids = api.kidsOf(api.rawNode(parent)).length;
          const order = Number.isInteger(b.order) && b.order >= 0 && b.order <= kids ? b.order : api.insertOrder(parent);
          make(b, parent, order);
        }
        return made;
      });
    },

    // HEP-18: Option+Delete on a mind map node. One transaction: the children move up, then the node goes.
    mindDeleteKeepChildren(nodeUid) {
      const owner = session.mindOwner?.(nodeUid);
      if (!owner || owner === nodeUid) return Promise.resolve(false);
      const b = board();
      const ownerItem = b?.items.get(owner);
      if (isBoardLocked(b) || isItemLocked(ownerItem, b)) {
        api.emit("toast", { message: LOCKED_TOAST });
        return Promise.resolve(false);
      }
      const plan = planDeleteNodeKeepChildren(api.rawNode(owner), nodeUid);
      if (!plan || plan.error) {
        if (plan?.error) api.emit("toast", { message: plan.error });
        return Promise.resolve(false);
      }
      return api.txn((t) => {
        for (const m of plan.moves) t.move(m.uid, m.parent, m.order);
        t.del(nodeUid);
        return true;
      }).then((ok) => ok === true);
    },

    // HEP-18: "Turn into cards". Over the write cap it says so and writes nothing.
    mindPlanToCards(cardUid, { cap } = {}) {
      const b = board();
      const item = b?.items.get(cardUid);
      if (!item?.mind) return { error: "Not a mind map." };
      if (isBoardLocked(b) || isItemLocked(item, b)) return { error: LOCKED_TOAST };
      return planMindMapToCards(item, { worldRect: rects().get(cardUid), containerExists: hasEdgeContainer(), ...(cap ? { cap } : {}) });
    },

    mindToCards(cardUid) {
      const plan = session.mindPlanToCards(cardUid);
      if (plan.error) {
        api.emit("toast", { message: plan.error });
        return Promise.resolve(null);
      }
      const b = board();
      const item = b.items.get(cardUid);
      const parent = item.parentUid;
      const base = worldOf(parent);
      return api.txn((t) => {
        for (const c of plan.cards) {
          const x = api.round1(c.x - base.x);
          const y = api.round1(c.y - base.y);
          if (c.root) {
            t.props(c.uid, api.itemPlexus(c.uid, { mind: null, x, y, w: c.w, h: c.h, fixedH: undefined, kids: undefined, color: c.color || undefined }));
            continue;
          }
          t.move(c.uid, parent, api.insertOrder(parent));
          t.props(c.uid, serializeItemLayout({ type: "card", x, y, w: c.w, h: c.h, ...(c.color ? { color: c.color } : {}) }));
        }
        if (plan.edges.length) {
          const container = api.ensureContainer(t);
          for (const e of plan.edges) {
            const props = serializeEdge({ from: e.from, to: e.to, dir: "one", ...(e.color ? { color: e.color } : {}) });
            t.create({ parent: container, order: "last", string: api.edgeStringFor(e.from, e.to, "one", "", props.fromBlock, props.toBlock), plexus: props });
          }
        }
        return { cards: plan.cards.length, arrows: plan.edges.length };
      });
    },
  });
});
