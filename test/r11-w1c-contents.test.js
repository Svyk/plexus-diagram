import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { activeInViewport, boardContentsTree, flattenContents, treeSig } from "../src/model/contents.js";
import { CONTENTS_MIME, mountContentsTab, resetContentsFolds } from "../src/view/contents-tab.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { budgetMessage, measureBudget } from "./fixtures/speed.js";

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

// s1 "Design" holds c1 (a block ref) and s2 "Ideas" (holding c2 [[Alpha]]); c3 [[Beta]] and c4 "Loose note" sit at
// the top level. One trail, one view.
function sample() {
  return buildBoard(raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("s1", "Design", plx({ type: "section", x: 0, y: 0, w: 900, h: 700 }), [
      raw("c1", "((ref01blk))", plx({ type: "card", x: 40, y: 80, w: 200, h: 100 }), [], 0),
      raw("s2", "Ideas", plx({ type: "section", x: 300, y: 80, w: 500, h: 400 }), [
        raw("c2", "[[Alpha]]", plx({ type: "card", x: 30, y: 70, w: 200, h: 100 }), [], 0),
      ], 1),
    ], 0),
    raw("c4", "Loose note", plx({ type: "card", x: 1400, y: 900, w: 200, h: 100 }), [], 2),
    raw("c3", "[[Beta]]", plx({ type: "card", x: 1200, y: 100, w: 200, h: 100 }), [], 1),
  ]), { resolve: () => null });
}

const kinds = (rows) => rows.map((n) => [n.kind, n.uid, n.depth]);

test("W1-C contents: sections nest their sub-sections and cards in outline order, loose cards at the top level", () => {
  const b = sample();
  const { tree, total, shown } = boardContentsTree(b, { resolve: (uid) => (uid === "ref01blk" ? "Resolved text\nsecond line" : null) });
  assert.deepEqual(kinds(flattenContents(tree)), [
    ["section", "s1", 0], ["card", "c1", 1], ["section", "s2", 1], ["card", "c2", 2],
    ["card", "c3", 0], ["card", "c4", 0],
  ]);
  assert.equal(total, 6);
  assert.equal(shown, 6);
  const s1 = tree[0];
  assert.equal(s1.title, "Design");
  assert.equal(s1.count, 2);
  assert.equal(s1.children[0].title, "Resolved text", "a block ref card reads its text through resolve");
  assert.equal(s1.children[1].children[0].parentUid, "s2");
  assert.equal(tree[1].title, "Beta");
});

test("W1-C contents: reading order sorts siblings top to bottom, then left to right", () => {
  const b = sample();
  const { tree } = boardContentsTree(b, { order: "reading" });
  assert.deepEqual(tree.map((n) => n.uid), ["s1", "c3", "c4"]);
  const outline = boardContentsTree(b).tree.map((n) => n.uid);
  assert.deepEqual(outline, ["s1", "c3", "c4"]);
  const items = new Map(b.items);
  items.set("c3", { ...items.get("c3"), y: 2000 });
  assert.deepEqual(boardContentsTree({ ...b, items }, { order: "reading" }).tree.map((n) => n.uid), ["s1", "c4", "c3"]);
});

test("W1-C contents: a filter keeps the match, its subtree and the path above it", () => {
  const b = sample();
  const alpha = boardContentsTree(b, { filter: "alph" });
  assert.deepEqual(kinds(flattenContents(alpha.tree, { filtering: true })), [["section", "s1", 0], ["section", "s2", 1], ["card", "c2", 2]]);
  assert.equal(alpha.tree[0].via, true, "an ancestor of a match is kept, marked");
  assert.equal(alpha.tree[0].children[0].via, true);
  assert.equal(alpha.tree[0].children[0].children[0].via, undefined);
  const ideas = boardContentsTree(b, { filter: "IDEAS" });
  assert.deepEqual(kinds(flattenContents(ideas.tree, { filtering: true })), [["section", "s1", 0], ["section", "s2", 1], ["card", "c2", 2]], "a section match keeps its cards");
  assert.equal(boardContentsTree(b, { filter: "nothing like this" }).tree.length, 0);
  assert.notEqual(alpha.sig, boardContentsTree(b).sig);
  assert.equal(alpha.sig, treeSig(alpha.tree, alpha.footer));
});

test("W1-C contents: trails and saved views are a filtered footer", () => {
  const b = { ...sample(), trails: [{ uid: "t1", name: "Tour", stops: [{ ref: "c1" }, { ref: "gone" }] }], views: [{ uid: "v1", caption: "Corner" }, { uid: "v2", caption: "" }] };
  const { footer } = boardContentsTree(b);
  assert.deepEqual(footer, [{ kind: "trail", uid: "t1", title: "Tour", count: 1 }, { kind: "view", uid: "v1", title: "Corner" }, { kind: "view", uid: "v2", title: "View" }]);
  assert.deepEqual(boardContentsTree(b, { filter: "corn" }).footer.map((f) => f.uid), ["v1"]);
});

test("W1-C contents: folded sections hide their rows unless a filter is on", () => {
  const { tree } = boardContentsTree(sample());
  assert.deepEqual(flattenContents(tree, { folded: new Set(["s1"]) }).map((n) => n.uid), ["s1", "c3", "c4"]);
  assert.deepEqual(flattenContents(tree, { folded: new Set(["s2"]) }).map((n) => n.uid), ["s1", "c1", "s2", "c3", "c4"]);
  assert.equal(flattenContents(tree, { folded: new Set(["s1"]), filtering: true }).length, 6);
});

test("W1-C contents: the row in view is the card nearest the view center, else the nearest section, with its chain", () => {
  const b = sample();
  const rects = worldRects(b);
  const c2 = rects.get("c2");
  const at = activeInViewport(b, { x: c2.x - 100, y: c2.y - 100, w: c2.w + 200, h: c2.h + 200 }, { rects });
  assert.deepEqual(at, { uid: "c2", chain: ["s2", "s1"] });
  const empty = activeInViewport(b, { x: 320, y: 400, w: 40, h: 40 }, { rects });
  assert.equal(empty.uid, "s2", "only sections in view: the innermost one under the view's center");
  assert.deepEqual(empty.chain, ["s1"]);
  const edge = activeInViewport(b, { x: 850, y: 600, w: 40, h: 40 }, { rects });
  assert.equal(edge.uid, "s1");
  assert.deepEqual(activeInViewport(b, { x: 9000, y: 9000, w: 10, h: 10 }, { rects }), { uid: null, chain: [] });
  assert.deepEqual(activeInViewport(b, null), { uid: null, chain: [] });
});

function bigBoard(cards = 1500) {
  const items = new Map();
  const roots = [];
  const order = [];
  const perSection = 15;
  for (let s = 0; s < cards / perSection; s += 1) {
    const sid = `s${s}`;
    const members = [];
    for (let j = 0; j < perSection; j += 1) {
      const cid = `c${s}_${j}`;
      members.push(cid);
      items.set(cid, { uid: cid, type: "card", kind: "text", string: `Card ${s}.${j} about topic ${j}`, title: "", parentUid: sid, order: j, depth: 1, x: (j % 5) * 220, y: 60 + Math.floor(j / 5) * 120, w: 200, h: 100, members: [] });
      order.push(cid);
    }
    items.set(sid, { uid: sid, type: "section", kind: "section", string: `Section ${s}`, title: `Section ${s}`, parentUid: "big", order: s, depth: 0, x: (s % 10) * 1200, y: Math.floor(s / 10) * 500, w: 1150, h: 460, members });
    roots.push(sid);
    order.unshift(sid);
  }
  return { uid: "big", items, roots, order, trails: [], views: [], edges: new Map() };
}

test("W1-C contents: a 1,500-card board builds, filters and flattens well under 100 ms", () => {
  const b = bigBoard(1500);
  let rows = 0;
  const full = measureBudget(() => {
    const { tree } = boardContentsTree(b);
    rows = flattenContents(tree).length;
  }, 100);
  assert.equal(rows, 1600);
  assert.ok(full.ok, budgetMessage("contents tree (1,500 cards)", full));
  const filtered = measureBudget(() => boardContentsTree(b, { filter: "topic 7" }), 100);
  assert.ok(filtered.ok, budgetMessage("filtered contents tree", filtered));
  const rects = worldRects(b);
  const active = measureBudget(() => activeInViewport(b, { x: 0, y: 0, w: 1600, h: 900 }, { rects }), 100);
  assert.ok(active.ok, budgetMessage("active row", active));
});

// ---- the tab

function tabFixture({ board = sample(), active = null } = {}) {
  resetContentsFolds();
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const pane = doc.createElement("div");
  const list = doc.createElement("div");
  pane.append(list);
  doc.body.append(pane);
  const calls = { tree: 0, clicks: [], moves: [], active: 0 };
  const state = { board, active };
  const on = {
    boardKey: () => state.board.uid,
    getContentsTree: ({ filter }) => { calls.tree += 1; return boardContentsTree(state.board, { filter }); },
    contentsActive: () => { calls.active += 1; return state.active; },
    contentsClick: (hit) => calls.clicks.push(hit),
    contentsMove: (hit) => calls.moves.push(hit),
  };
  const tab = mountContentsTab({ doc, pane, list, on });
  return { stub, restore, doc, pane, list, tab, calls, state };
}

const rowEls = (f) => f.list.querySelectorAll(".pxd-contents__row");
const rowOf = (f, uid) => rowEls(f).find((r) => r.dataset.uid === uid);

test("W1-C tab: renders the outline with fold chevrons, card rows and the filter field", (t) => {
  const f = tabFixture();
  t.after(f.restore);
  f.tab.render();
  assert.deepEqual(rowEls(f).map((r) => r.dataset.uid), ["s1", "c1", "s2", "c2", "c3", "c4"]);
  assert.deepEqual(f.list.querySelectorAll(".pxd-panel__outline-head").map((h) => h.textContent), ["Sections"]);
  assert.ok(rowOf(f, "s1").querySelector(".pxd-contents__chev"));
  assert.equal(rowOf(f, "s1").getAttribute("aria-expanded"), "true");
  assert.equal(rowOf(f, "c2").dataset.depth, "2");
  assert.equal(rowOf(f, "c1").classList.contains("pxd-panel__outline-row"), false, "card rows are Contents rows only");
  assert.equal(rowOf(f, "s1").classList.contains("pxd-panel__outline-row"), true);
  assert.ok(f.pane.querySelector(".pxd-contents__filter"));
  assert.equal(f.tab.render(), false, "same sig: no rebuild");
});

test("W1-C tab: the chevron and arrow keys fold a section; folds are kept for the board", (t) => {
  const f = tabFixture();
  t.after(f.restore);
  f.tab.render();
  rowOf(f, "s1").querySelector(".pxd-contents__chev").click();
  assert.deepEqual(rowEls(f).map((r) => r.dataset.uid), ["s1", "c3", "c4"]);
  assert.equal(rowOf(f, "s1").getAttribute("aria-expanded"), "false");
  assert.equal(f.calls.clicks.length, 0, "the chevron does not fly");
  f.stub.dispatch(rowOf(f, "s1"), "keydown", { key: "ArrowRight" });
  assert.equal(rowEls(f).length, 6);
  f.stub.dispatch(rowOf(f, "s2"), "keydown", { key: "ArrowLeft" });
  assert.deepEqual(rowEls(f).map((r) => r.dataset.uid), ["s1", "c1", "s2", "c3", "c4"]);
  f.tab.dispose();
  const again = mountContentsTab({ doc: f.doc, pane: f.pane, list: f.list, on: { boardKey: () => "b1", getContentsTree: () => boardContentsTree(f.state.board) } });
  again.render(true);
  assert.equal(again.isFolded("s2"), true, "the same board keeps its folds this session");
  again.dispose();
});

test("W1-C tab: typing filters live, Escape clears, and an empty result says so", (t) => {
  const f = tabFixture();
  t.after(f.restore);
  f.tab.render();
  f.tab.toggleFold("s1", false);
  const field = f.pane.querySelector(".pxd-contents__filter");
  field.value = "alpha";
  f.stub.dispatch(field, "input", { target: field });
  assert.deepEqual(rowEls(f).map((r) => r.dataset.uid), ["s1", "s2", "c2"], "a filter shows matches inside folded sections");
  assert.ok(rowOf(f, "s1").classList.contains("pxd-contents__row--via"));
  field.value = "zzz";
  f.stub.dispatch(field, "input", { target: field });
  assert.equal(f.list.querySelector(".pxd-panel__empty").textContent, "Nothing matches");
  const esc = f.stub.dispatch(field, "keydown", { key: "Escape", target: field });
  assert.equal(esc.propagationStopped, true, "keys in the field never reach the board");
  assert.equal(field.value, "");
  assert.deepEqual(rowEls(f).map((r) => r.dataset.uid), ["s1", "c3", "c4"]);
});

test("W1-C tab: a row click or Enter flies there; the row in view stays lit", (t) => {
  const f = tabFixture({ active: { uid: "c2", chain: ["s2", "s1"] } });
  t.after(f.restore);
  f.tab.render();
  assert.equal(f.tab.active(), "c2");
  assert.ok(rowOf(f, "c2").classList.contains("pxd-contents__row--active"));
  assert.equal(rowOf(f, "c2").getAttribute("aria-current"), "true");
  rowOf(f, "c3").querySelector(".pxd-contents__title").click();
  f.stub.dispatch(rowOf(f, "s2"), "keydown", { key: "Enter" });
  assert.deepEqual(f.calls.clicks, [{ kind: "card", uid: "c3" }, { kind: "section", uid: "s2" }]);
  f.tab.toggleFold("s2", false);
  assert.equal(f.tab.active(), "s2", "a folded section carries the light for the card inside it");
  assert.equal(rowOf(f, "s2").getAttribute("aria-current"), "true");
  f.state.active = { uid: "c3", chain: [] };
  f.tab.markActive();
  assert.equal(rowOf(f, "s2").getAttribute("aria-current"), null, "the old row lets go");
  assert.equal(rowOf(f, "s2").classList.contains("pxd-contents__row--active"), false);
  assert.ok(rowOf(f, "c3").classList.contains("pxd-contents__row--active"));
});

function dt() {
  const data = new Map();
  return { setData: (k, v) => data.set(k, v), getData: (k) => data.get(k) ?? "", effectAllowed: "", dropEffect: "", data };
}

test("W1-C tab: dragging a card row onto a section row or the Top level strip asks for one move", (t) => {
  const f = tabFixture();
  t.after(f.restore);
  f.tab.render();
  const transfer = dt();
  f.stub.dispatch(rowOf(f, "c3"), "dragstart", { dataTransfer: transfer });
  assert.equal(transfer.data.get(CONTENTS_MIME), "c3");
  const strip = f.pane.querySelector(".pxd-contents__root");
  assert.equal(strip.style.display, "");
  const over = f.stub.dispatch(rowOf(f, "s2"), "dragover", { dataTransfer: transfer });
  assert.equal(over.defaultPrevented, true);
  assert.ok(rowOf(f, "s2").classList.contains("pxd-contents__drop"));
  const notCard = f.stub.dispatch(rowOf(f, "c1"), "dragover", { dataTransfer: transfer });
  assert.equal(notCard.defaultPrevented, false, "only section rows take a drop");
  f.stub.dispatch(rowOf(f, "s2"), "drop", { dataTransfer: transfer });
  assert.deepEqual(f.calls.moves, [{ uid: "c3", into: "s2" }]);
  assert.equal(strip.style.display, "none");
  f.stub.dispatch(rowOf(f, "c2"), "dragstart", { dataTransfer: dt() });
  f.stub.dispatch(strip, "drop", { dataTransfer: dt() });
  assert.deepEqual(f.calls.moves[1], { uid: "c2", into: null });
  f.stub.dispatch(rowOf(f, "c2"), "dragstart", { dataTransfer: dt() });
  f.stub.dispatch(rowOf(f, "s2"), "drop", { dataTransfer: dt() });
  assert.equal(f.calls.moves.length, 2, "a drop where the card already is asks nothing");
  f.stub.dispatch(rowOf(f, "c3"), "dragstart", { dataTransfer: dt() });
  f.stub.dispatch(f.pane.querySelector(".pxd-contents__root"), "drop", { dataTransfer: dt() });
  assert.equal(f.calls.moves.length, 2, "a top-level card dropped on Top level stays");
  const sectionDrag = f.stub.dispatch(rowOf(f, "s1"), "dragstart", { dataTransfer: dt() });
  assert.equal(sectionDrag.defaultPrevented, false);
  f.stub.dispatch(rowOf(f, "s2"), "drop", { dataTransfer: dt() });
  assert.equal(f.calls.moves.length, 2, "section rows do not drag");
});

test("W1-C tab: trails and views follow the sections and fly like any row", (t) => {
  const board = { ...sample(), trails: [{ uid: "tr1", name: "Tour", stops: [{ ref: "c1" }] }], views: [{ uid: "vw1", caption: "Corner" }] };
  const f = tabFixture({ board });
  t.after(f.restore);
  f.tab.render();
  assert.deepEqual(f.list.querySelectorAll(".pxd-panel__outline-head").map((h) => h.textContent), ["Sections", "Trails", "Views"]);
  assert.deepEqual(rowEls(f).slice(-2).map((r) => [r.dataset.uid, r.dataset.kind, r.dataset.depth]), [["tr1", "trail", "0"], ["vw1", "view", "0"]]);
  assert.equal(rowOf(f, "tr1").querySelector(".pxd-panel__outline-count").textContent, "1");
  rowOf(f, "tr1").click();
  rowOf(f, "vw1").click();
  assert.deepEqual(f.calls.clicks, [{ kind: "trail", uid: "tr1" }, { kind: "view", uid: "vw1" }]);
  f.stub.dispatch(rowOf(f, "c3"), "dragstart", { dataTransfer: dt() });
  const over = f.stub.dispatch(rowOf(f, "tr1"), "dragover", { dataTransfer: dt() });
  assert.equal(over.defaultPrevented, false, "a trail row takes no drop");
});

test("W1-C tab: dispose removes every listener and the bar", (t) => {
  const f = tabFixture();
  t.after(f.restore);
  const base = f.stub.listenerCount();
  f.tab.render();
  f.tab.dispose();
  assert.equal(f.pane.querySelector(".pxd-contents__bar"), null);
  assert.ok(f.stub.listenerCount() < base);
  const g = tabFixture();
  t.after(g.restore);
  assert.equal(g.stub.listenerCount() > 0, true);
  g.tab.dispose();
  assert.equal(g.stub.listenerCount(), 0);
});

// ---- inside the panel

test("W1-C panel: with getContentsTree the Contents tab is the folding outline; opening and filtering write nothing", (t) => {
  resetContentsFolds();
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const board = sample();
  const writes = [];
  const host = new Proxy({}, { get: (_, key) => (...args) => { writes.push([String(key), args]); return null; } });
  const clicks = [];
  const panel = createPanel({
    doc: stub.document,
    root,
    host,
    timers: { later: () => () => {}, frame: () => () => {} },
    on: {
      boardKey: () => "b1",
      getContentsTree: ({ filter }) => boardContentsTree(board, { filter }),
      contentsActive: () => ({ uid: "c3", chain: [] }),
      contentsClick: (hit) => clicks.push(hit),
      getOutline: () => { throw new Error("the legacy outline is not read"); },
    },
  });
  panel.open();
  root.querySelectorAll(".pxd-panel__tab").find((b) => b.dataset.tab === "outline").click();
  const rows = root.querySelectorAll(".pxd-contents__row");
  assert.deepEqual(rows.map((r) => r.dataset.uid), ["s1", "c1", "s2", "c2", "c3", "c4"]);
  assert.ok(rows.find((r) => r.dataset.uid === "c3").classList.contains("pxd-contents__row--active"));
  const field = root.querySelector(".pxd-contents__filter");
  field.value = "beta";
  stub.dispatch(field, "input", { target: field });
  assert.deepEqual(root.querySelectorAll(".pxd-contents__row").map((r) => r.dataset.uid), ["c3"]);
  root.querySelector(".pxd-contents__row").click();
  assert.deepEqual(clicks, [{ kind: "card", uid: "c3" }]);
  panel.refreshContentsActive();
  assert.deepEqual(writes.filter(([k]) => /write|create|update|move|delete|group|txn/i.test(k)), [], "no writes");
  panel.dispose?.();
  assert.equal(root.querySelector(".pxd-contents__bar"), null);
});
