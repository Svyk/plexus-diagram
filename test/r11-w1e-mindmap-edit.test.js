// R11 W1-E HEP-18: mind map editing. Option+Delete removes a node and keeps its children; "Turn into cards" makes every
// node an ordinary card with arrows. Both are one undo step. Also: a branch node's own colour (HEP-17 recolor).
import assert from "node:assert/strict";
import test from "node:test";

import {
  mindBranchColor, mindCardSize, mindLayout, planDeleteNodeKeepChildren, planMindMapToCards,
} from "../src/model/mind-tree.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mindKeyAction } from "../src/view/mind-view.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-ai-writes.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const tree = (uid, string, children = [], extra = {}) => ({ uid, string, children, open: true, ...extra });
// A with B (B1, B2) and C.
const sample = () => tree("A", "Topic", [tree("B", "Left", [tree("B1", "one"), tree("B2", "two")]), tree("C", "Right")]);
const key = (k, mods = {}) => ({ key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

test("W1-E keys: Option/Alt+Delete and Alt+Backspace delete a node and keep its children; plain Delete is unchanged", () => {
  assert.deepEqual(mindKeyAction(key("Delete", { altKey: true })), { action: "delete-keep-children" });
  assert.deepEqual(mindKeyAction(key("Backspace", { altKey: true })), { action: "delete-keep-children" });
  assert.deepEqual(mindKeyAction(key("Delete")), { action: "delete" });
  assert.deepEqual(mindKeyAction(key("Backspace")), { action: "delete" });
  // Not on the root, not with other modifiers, not while editing (Roam owns Option+Backspace there).
  assert.equal(mindKeyAction(key("Delete", { altKey: true }), { root: true }), null);
  assert.equal(mindKeyAction(key("Backspace", { altKey: true, shiftKey: true })), null);
  assert.equal(mindKeyAction(key("Backspace", { altKey: true, metaKey: true })), null);
  assert.equal(mindKeyAction(key("Backspace", { altKey: true }), { editing: true }), null);
  // Other Alt keys stay the board's.
  assert.equal(mindKeyAction(key("ArrowUp", { altKey: true })), null);
  assert.equal(mindKeyAction(key("a", { altKey: true })), null);
});

test("W1-E planDeleteNodeKeepChildren: children take the node's place in order; root, unknown and over-cap refuse", () => {
  const plan = planDeleteNodeKeepChildren(sample(), "B");
  assert.equal(plan.parentUid, "A");
  assert.deepEqual(plan.moves, [{ uid: "B1", parent: "A", order: 0 }, { uid: "B2", parent: "A", order: 1 }]);
  assert.equal(plan.writes, 3);
  // A node later in its parent: the children land at its index.
  const later = planDeleteNodeKeepChildren(tree("A", "T", [tree("X", "x"), tree("B", "b", [tree("K", "k")])]), "B");
  assert.deepEqual(later.moves, [{ uid: "K", parent: "A", order: 1 }]);
  // A leaf: only the delete.
  assert.deepEqual(planDeleteNodeKeepChildren(sample(), "C").moves, []);
  // Pull-shaped trees work too.
  const pulled = { ":block/uid": "A", ":block/children": [{ ":block/uid": "B", ":block/order": 0, ":block/children": [{ ":block/uid": "K", ":block/order": 0 }] }] };
  assert.deepEqual(planDeleteNodeKeepChildren(pulled, "B").moves, [{ uid: "K", parent: "A", order: 0 }]);
  assert.match(planDeleteNodeKeepChildren(sample(), "A").error, /central topic/);
  assert.match(planDeleteNodeKeepChildren(sample(), "nope").error, /not in this mind map/);
  const wide = tree("A", "T", [tree("B", "b", Array.from({ length: 45 }, (_, i) => tree(`k${i}`, "k")))]);
  assert.match(planDeleteNodeKeepChildren(wide, "B").error, /45 children.*46 writes.*holds 45/);
  assert.equal(planDeleteNodeKeepChildren(null, "B"), null);
});

test("W1-E a branch node's own colour: drawn on it and on the nodes under it, over the palette and in mono maps", () => {
  const t = sample();
  t.children[0].props = { plexus: { color: "red" } };
  t.children[1].props = { ":plexus": { color: "#123456" } };
  const L = mindLayout(t, {});
  assert.equal(mindBranchColor(L, "B"), "red");
  assert.equal(mindBranchColor(L, "B1"), "red");
  assert.equal(mindBranchColor(L, "C"), "#123456");
  assert.equal(mindBranchColor(L, "A"), null, "the root keeps its neutral look");
  const mono = mindLayout(t, { colors: "mono" });
  assert.equal(mindBranchColor(mono, "B2"), "red");
  // A colour change changes the layout signature, so the map repaints.
  assert.notEqual(L.sig, mindLayout(sample(), {}).sig);
  // A bad stored colour is ignored.
  const bad = sample();
  bad.children[0].props = { plexus: { color: "plaid" } };
  assert.equal(mindLayout(bad, {}).nodes.get("B").color, undefined);
});

const mapItem = () => {
  const L = mindLayout(sample(), {});
  return { uid: "A", string: "Topic", content: sample().children, mind: { dir: "right", spacing: "normal", colors: "branch" }, mindLayout: L, mindDx: L.bounds.x - 16, mindDy: L.bounds.y - 16, x: 0, y: 0, color: "teal" };
};

test("W1-E planMindMapToCards: card per node at card size, anchored on the root, one arrow per link, writes counted", () => {
  const item = mapItem();
  const rect = { x: 500, y: 300, w: 0, h: 0 };
  const plan = planMindMapToCards(item, { worldRect: rect });
  assert.equal(plan.nodes, 5);
  assert.equal(plan.writes, 1 + 4 * 3);
  assert.deepEqual(plan.cards.map((c) => c.uid), ["A", "B", "B1", "B2", "C"]);
  const root = plan.cards[0];
  assert.equal(root.root, true);
  assert.equal(root.color, "teal", "the root card keeps the map's colour");
  // The root card sits where the root node was.
  assert.deepEqual([root.x, root.y], [rect.x - item.mindDx, rect.y - item.mindDy]);
  assert.deepEqual([root.w, root.h], [mindCardSize("Topic", 0).w, mindCardSize("Topic", 0).h]);
  // No two cards overlap, and children sit right of their parent.
  const boxes = plan.cards;
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i], b = boxes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, `${a.uid} and ${b.uid} overlap`);
    }
  }
  const byUid = new Map(boxes.map((c) => [c.uid, c]));
  assert.ok(byUid.get("B1").x > byUid.get("B").x + byUid.get("B").w);
  assert.deepEqual(plan.edges.map((e) => [e.from, e.to]), [["A", "B"], ["B", "B1"], ["B", "B2"], ["A", "C"]]);
  assert.ok(plan.edges.every((e) => typeof e.color === "string"), "arrows take the branch colours");
  // With no Connections block yet, one more write.
  assert.equal(planMindMapToCards(item, { worldRect: rect, containerExists: false }).writes, plan.writes + 1);
});

test("W1-E planMindMapToCards refuses past the cap, naming the cap and the node count", () => {
  const big = tree("A", "T", Array.from({ length: 15 }, (_, i) => tree(`k${i}`, `n${i}`)));
  const item = { uid: "A", string: "T", content: big.children, mind: {}, mindDx: 0, mindDy: 0 };
  const plan = planMindMapToCards(item, { worldRect: { x: 0, y: 0 } });
  assert.equal(plan.nodes, 16);
  assert.match(plan.error, /16 nodes.*46 writes.*holds 45/);
  assert.equal(plan.cards, undefined);
  assert.equal(planMindMapToCards(item, { worldRect: { x: 0, y: 0 }, cap: 100 }).cards.length, 16);
  assert.match(planMindMapToCards({ uid: "x" }).error, /Not a mind map/);
});

test("W1-E menu: a mind map offers Turn into cards; Delete node (keep children) only with a node picked", () => {
  const ids = (ctx) => flattenMenu(buildMenu("card", ctx)).map((row) => row.id);
  const item = { uid: "mm" };
  assert.ok(ids({ isMind: true, canMind: true, item, mindNode: "mm" }).includes("mind-to-cards"));
  assert.ok(!ids({ isMind: true, canMind: true, item, mindNode: "mm" }).includes("mind-delete-keep"));
  assert.ok(ids({ isMind: true, canMind: true, item, mindNode: "k1" }).includes("mind-delete-keep"));
  assert.ok(!ids({ canMind: true, item, hasOutline: true }).includes("mind-to-cards"), "not on a plain card");
});

// ---- session writes ----
const seedMind = (fake, { nodes = null, edges = false } = {}) => fake.seedBoard({
  uid: "brd", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
  children: [
    {
      uid: "mm", string: "Topic", props: { plexus: { x: 100, y: 200, mind: {}, color: "teal" } },
      children: nodes ?? [
        { uid: "k1", string: "First", props: { plexus: { color: "red" } }, children: [{ uid: "k11", string: "deep", children: [] }, { uid: "k12", string: "deeper", children: [] }] },
        { uid: "k2", string: "Second", children: [] },
      ],
    },
    { uid: "nn", string: "Plain note", props: { plexus: { x: 900, y: 0, w: 240, h: 120 } } },
    ...(edges ? [{ uid: "con", string: "Connections", props: { plexus: { type: "edges" } }, open: false, children: [] }] : []),
  ],
});

function openSession(opts) {
  resetSessions();
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  seedMind(fake, opts);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brd", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const toasts = [];
  session.on("toast", (t) => toasts.push(t.message));
  const writes = [];
  for (const fn of ["create", "update", "move", "delete"]) {
    const orig = fake.api.data.block[fn];
    fake.api.data.block[fn] = (arg) => { writes.push(fn); return orig(arg); };
  }
  return { fake, session, restore, toasts, writes };
}
const kidsOf = (fake, uid) => fake.block(uid).children.slice();

test("W1-E Option+Delete in the session: children move up in order, the node goes, one undo puts it all back", async () => {
  const { fake, session, restore, writes } = openSession();
  try {
    assert.equal(await session.mindDeleteKeepChildren("k1"), true);
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k11", "k12", "k2"]);
    assert.ok(!fake.block("k1"));
    assert.deepEqual(writes, ["move", "move", "delete"]);
    const layout = session.board.items.get("mm").mindLayout;
    assert.deepEqual(layout.order, ["mm", "k11", "k12", "k2"]);
    await session.undo();
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k1", "k2"]);
    assert.deepEqual(kidsOf(fake, "k1"), ["k11", "k12"]);
    // Not on the root, not outside a map.
    assert.equal(await session.mindDeleteKeepChildren("mm"), false);
    assert.equal(await session.mindDeleteKeepChildren("nn"), false);
  } finally { restore(); }
});

test("W1-E Option+Delete keeps the order when the node is not first", async () => {
  const { fake, session, restore } = openSession({ nodes: [
    { uid: "a", string: "a" }, { uid: "b", string: "b", children: [{ uid: "b1", string: "b1" }, { uid: "b2", string: "b2" }] }, { uid: "c", string: "c" },
  ] });
  try {
    await session.mindDeleteKeepChildren("b");
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["a", "b1", "b2", "c"]);
  } finally { restore(); }
});

test("W1-E Turn into cards: every node a board card where the plan put it, arrows parent to child, one undo restores the map", async () => {
  const { fake, session, restore, writes } = openSession();
  try {
    const plan = session.mindPlanToCards("mm");
    const out = await session.mindToCards("mm");
    await fake.flush();
    assert.deepEqual(out, { cards: 5, arrows: 4 });
    assert.equal(writes.length, plan.writes);
    assert.ok(writes.length <= 45);
    const board = session.board;
    const rects = worldRects(board);
    for (const c of plan.cards) {
      const item = board.items.get(c.uid);
      assert.ok(item, `${c.uid} is a card`);
      assert.equal(item.parentUid, "brd");
      assert.equal(item.mind, undefined);
      assert.deepEqual([rects.get(c.uid).x, rects.get(c.uid).y], [c.x, c.y]);
    }
    assert.equal(board.items.get("mm").color, "teal");
    assert.equal(board.items.get("k11").color, "red", "a branch colour carries to its cards");
    const pairs = [...board.edges.values()].map((e) => `${e.from}>${e.to}`).sort();
    assert.deepEqual(pairs, ["k1>k11", "k1>k12", "mm>k1", "mm>k2"]);
    assert.deepEqual(kidsOf(fake, "mm"), [], "the root keeps no children");
    // The board's Connections block stays last.
    const top = kidsOf(fake, "brd");
    assert.equal(fake.block(top[top.length - 1]).string, "Connections");
    await session.undo();
    await fake.flush();
    const back = buildBoard(session.host.pullBoard("brd"));
    assert.ok(back.items.get("mm").mind, "the map is a map again");
    assert.deepEqual(back.items.get("mm").mindLayout.order, ["mm", "k1", "k11", "k12", "k2"]);
    assert.equal(back.edges.size, 0);
    assert.equal(back.items.has("k1"), false);
  } finally { restore(); }
});

test("W1-E Turn into cards over the cap says so and writes nothing", async () => {
  const nodes = Array.from({ length: 15 }, (_, i) => ({ uid: `n${i}`, string: `node ${i}` }));
  const { fake, session, restore, toasts, writes } = openSession({ nodes, edges: true });
  try {
    assert.equal(await session.mindToCards("mm"), null);
    await fake.flush();
    assert.equal(writes.length, 0);
    assert.match(toasts.at(-1), /16 nodes.*46 writes.*holds 45/);
    assert.ok(session.board.items.get("mm").mind);
  } finally { restore(); }
});
