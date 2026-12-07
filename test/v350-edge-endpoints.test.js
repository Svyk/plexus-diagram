import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createChrome } from "../src/view/chrome.js";
import { buildEdgeEndpoints, endpointLabel, flattenEndpointTree, renderEndpointPicker } from "../src/view/edge-endpoints.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };

function setup(on = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const chrome = createChrome({ doc: stub.document, root, version: "3.50.0", settings: {}, timers, on });
  return { stub, restore, root, chrome };
}
const anchor = () => ({ kind: "edge", rect: { x: 100, y: 100, w: 40, h: 20 } });
const classes = (node) => String(node.className).split(/\s+/);
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- endpointLabel

test("endpointLabel strips Roam markup to one plain line", () => {
  assert.equal(endpointLabel("See [[Page One]] now"), "See Page One now");
  assert.equal(endpointLabel("[alias](((abc123xyz)))"), "alias");
  assert.equal(endpointLabel("^^hi^^ and **bold**"), "hi and bold");
  assert.equal(endpointLabel("\n\n  second   line  here\nthird"), "second line here");
  assert.equal(endpointLabel("", "Fallback"), "Fallback");
  assert.equal(endpointLabel("((onlyaref1))", "Block"), "Block");
  assert.equal(endpointLabel(null), "Untitled");
});

test("endpointLabel truncates with an ellipsis at maxLen", () => {
  const out = endpointLabel("abcdefghijklmnopqrstuvwxyz0123456789", "x", 10);
  assert.equal(out.length, 10);
  assert.ok(out.endsWith("…"));
  assert.equal(endpointLabel("short", "x", 10), "short");
});

// ---------------------------------------------------------------- buildEdgeEndpoints

const boardOf = (...items) => ({ items: new Map(items.map((i) => [i.uid, i])) });

test("buildEdgeEndpoints: whole note card and anchored child from content", () => {
  const note = { uid: "n1", type: "card", kind: "note", string: "Note **title**", content: [{ uid: "k1", string: "kid", children: [{ uid: "k2", string: "deep [[P]]" }] }] };
  const page = { uid: "p1", type: "card", kind: "page", title: "My Page" };
  const ends = buildEdgeEndpoints({ edge: { from: "n1", to: "p1", toBlock: "" }, board: boardOf(note, page) });
  assert.deepEqual(ends.from, { end: "from", cardUid: "n1", cardLabel: "Note title", blockUid: "", blockLabel: "Note title", fullTitle: "Note title", isBlock: false, canPick: true });
  assert.equal(ends.to.cardLabel, "My Page");
  assert.equal(ends.to.isBlock, false);
  assert.equal(ends.to.canPick, true);

  const anchored = buildEdgeEndpoints({ edge: { from: "n1", fromBlock: "k2", to: "p1" }, board: boardOf(note, page) });
  assert.equal(anchored.from.blockUid, "k2");
  assert.equal(anchored.from.blockLabel, "deep P");
  assert.equal(anchored.from.fullTitle, "deep P");
  assert.equal(anchored.from.isBlock, true);
  assert.equal(anchored.from.cardLabel, "Note title");
});

test("buildEdgeEndpoints: block card reads its target and readBlock wins over content", () => {
  const block = { uid: "b1", type: "card", kind: "block", target: { uid: "t1" }, content: [{ uid: "c1", string: "stale" }] };
  const texts = { t1: "Target [[text]]", c1: "fresh child" };
  const ends = buildEdgeEndpoints({ edge: { from: "b1", fromBlock: "c1", to: "missing" }, board: boardOf(block), readBlock: (u) => texts[u] ?? null });
  assert.equal(ends.from.cardLabel, "Target text");
  assert.equal(ends.from.blockLabel, "fresh child");
  assert.equal(ends.to, null, "edge-to-edge / missing end");
});

test("buildEdgeEndpoints: sections, nested boards and missing items return null; other kinds cannot pick", () => {
  const section = { uid: "s1", type: "section", title: "Frame" };
  const nested = { uid: "w1", type: "card", kind: "board", title: "Inner" };
  const image = { uid: "i1", type: "card", kind: "image", string: "![x](y)", title: "Pic" };
  const a = buildEdgeEndpoints({ edge: { from: "s1", to: "w1" }, board: boardOf(section, nested) });
  assert.deepEqual(a, { from: null, to: null });
  const b = buildEdgeEndpoints({ edge: { from: "i1", to: "zz" }, board: boardOf(image) });
  assert.equal(b.from.canPick, false);
  assert.equal(b.to, null);
  assert.deepEqual(buildEdgeEndpoints({}), { from: null, to: null });
  const page = { uid: "p1", type: "card", kind: "page" };
  assert.equal(buildEdgeEndpoints({ edge: { from: "p1" }, board: boardOf(page) }).from.cardLabel, "Page");
});

test("buildEdgeEndpoints: a block uid that cannot be read keeps a Block label and the uid as full title", () => {
  const note = { uid: "n1", type: "card", kind: "note", string: "N" };
  const ends = buildEdgeEndpoints({ edge: { from: "n1", fromBlock: "gone1" }, board: boardOf(note), readBlock: () => { throw new Error("x"); } });
  assert.equal(ends.from.blockLabel, "Block");
  assert.equal(ends.from.fullTitle, "gone1");
});

// ---------------------------------------------------------------- flattenEndpointTree

test("flattenEndpointTree: root first, depth-first, Roam pull keys sorted by order", () => {
  const blocks = [
    { ":block/uid": "b", ":block/string": "second", ":block/order": 1 },
    { ":block/uid": "a", ":block/string": "first", ":block/order": 0, ":block/children": [
      { ":block/uid": "a2", ":block/string": "a two", ":block/order": 1 },
      { ":block/uid": "a1", ":block/string": "a one", ":block/order": 0 },
    ] },
  ];
  const rows = flattenEndpointTree({ cardLabel: "Card [[X]]", blocks });
  assert.deepEqual(rows.map((r) => [r.uid, r.depth, r.label, r.isRoot]), [
    ["", 0, "Card X", true],
    ["a", 1, "first", false],
    ["a1", 2, "a one", false],
    ["a2", 2, "a two", false],
    ["b", 1, "second", false],
  ]);
  assert.equal(rows.truncated, false);
});

test("flattenEndpointTree: plain keys, empty strings, task attributes skipped, depth cap", () => {
  const blocks = [
    { uid: "x", string: "", children: [{ uid: "y", string: "y", children: [{ uid: "z", string: "too deep" }] }] },
    { uid: "due", string: "BT_attrDue:: [[December 6th, 2026]]" },
  ];
  const rows = flattenEndpointTree({ cardLabel: "", blocks, maxDepth: 2 });
  assert.deepEqual(rows.map((r) => r.uid), ["", "x", "y"]);
  assert.equal(rows[0].label, "Card");
  assert.equal(rows[1].label, "(empty block)");
});

test("flattenEndpointTree: maxRows truncates", () => {
  const blocks = Array.from({ length: 70 }, (_, i) => ({ uid: `u${i}`, string: `row ${i}` }));
  const rows = flattenEndpointTree({ cardLabel: "C", blocks });
  assert.equal(rows.length, 61);
  assert.equal(rows.truncated, true);
  const few = flattenEndpointTree({ cardLabel: "C", blocks, maxRows: 3 });
  assert.equal(few.length, 4);
  assert.equal(few.truncated, true);
});

// ---------------------------------------------------------------- renderEndpointPicker

test("renderEndpointPicker: sync tree, active row, empty note", (t) => {
  const stub = createDomStub();
  t.after(stub.install());
  const pop = stub.document.createElement("div");
  stub.document.body.append(pop);
  const picks = [];
  renderEndpointPicker(pop, { doc: stub.document, desc: { end: "to", cardLabel: "Card", blockUid: "k1" }, loadTree: () => [{ uid: "k1", string: "kid" }], onPick: (u) => picks.push(u) });
  assert.equal(pop.querySelector(".pxd-ep__head").textContent, "Anchor end on…");
  const rows = pop.querySelectorAll(".pxd-ep__row");
  assert.equal(rows.length, 2);
  assert.ok(classes(rows[0]).includes("pxd-ep__row--root"));
  assert.equal(rows[0].querySelector(".pxd-ep__badge").textContent, "Whole card");
  assert.ok(classes(rows[1]).includes("pxd-ep__row--active"));
  assert.equal(rows[1].getAttribute("aria-checked"), "true");
  assert.equal(rows[0].getAttribute("aria-checked"), "false");
  assert.equal(rows[1].querySelector(".pxd-ep__check").textContent, "✓");
  assert.equal(rows[1].style["--pxd-ep-depth"], "1");
  assert.ok(rows[1].querySelector(".pxd-ep__dot"));
  assert.equal(pop.querySelector(".pxd-ep__list").getAttribute("role"), "menu");
  assert.equal(pop.querySelector(".pxd-ep__empty"), null);
  rows[1].click();
  rows[0].click();
  assert.deepEqual(picks, ["k1", undefined]);

  const pop2 = stub.document.createElement("div");
  stub.document.body.append(pop2);
  renderEndpointPicker(pop2, { doc: stub.document, desc: { end: "from", cardLabel: "C" }, loadTree: () => [] });
  assert.equal(pop2.querySelector(".pxd-ep__head").textContent, "Anchor start on…");
  assert.ok(classes(pop2.querySelector(".pxd-ep__row")).includes("pxd-ep__row--active"), "whole card active with no block");
  assert.equal(pop2.querySelector(".pxd-ep__empty").textContent, "No child blocks");
});

test("renderEndpointPicker: truncated tree notes the first 60 blocks", (t) => {
  const stub = createDomStub();
  t.after(stub.install());
  const pop = stub.document.createElement("div");
  stub.document.body.append(pop);
  const blocks = Array.from({ length: 65 }, (_, i) => ({ uid: `u${i}`, string: `r${i}` }));
  renderEndpointPicker(pop, { doc: stub.document, desc: { end: "from", cardLabel: "C" }, loadTree: () => blocks });
  const empties = pop.querySelectorAll(".pxd-ep__empty").map((n) => n.textContent);
  assert.deepEqual(empties, ["Showing first 60 blocks"]);
});

test("renderEndpointPicker: async tree shows loading, then rows; a detached pop is left alone", async (t) => {
  const stub = createDomStub();
  t.after(stub.install());
  const pop = stub.document.createElement("div");
  stub.document.body.append(pop);
  let resolve;
  renderEndpointPicker(pop, { doc: stub.document, desc: { end: "from", cardLabel: "C" }, loadTree: () => new Promise((r) => { resolve = r; }) });
  assert.equal(pop.querySelector(".pxd-ep__empty").textContent, "Loading blocks…");
  assert.equal(pop.querySelectorAll(".pxd-ep__row").length, 1);
  resolve([{ uid: "a", string: "A" }, { uid: "b", string: "B" }]);
  await tick();
  assert.equal(pop.querySelectorAll(".pxd-ep__row").length, 3);
  assert.equal(pop.querySelector(".pxd-ep__empty"), null);

  const gone = stub.document.createElement("div");
  stub.document.body.append(gone);
  let resolve2;
  renderEndpointPicker(gone, { doc: stub.document, desc: { end: "from", cardLabel: "C" }, loadTree: () => new Promise((r) => { resolve2 = r; }) });
  gone.remove();
  resolve2([{ uid: "a", string: "A" }]);
  await tick();
  assert.equal(gone.querySelector(".pxd-ep__empty").textContent, "Loading blocks…");
});

// ---------------------------------------------------------------- chrome ctx "edge"

const endsModel = (over = {}) => ({
  uid: "e1",
  dir: "one",
  endpoints: {
    from: { end: "from", cardUid: "n1", cardLabel: "Note", blockUid: "k1", blockLabel: "kid one", fullTitle: "kid one full", isBlock: true, canPick: true },
    to: { end: "to", cardUid: "p1", cardLabel: "Page", blockUid: "", blockLabel: "Page", fullTitle: "Page", isBlock: false, canPick: true },
  },
  ...over,
});

test("ctx edge: the endpoints row renders pills and keeps the top row intact", (t) => {
  const f = setup();
  t.after(f.restore);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  const ctx = f.chrome.ctx.el;
  const row = ctx.querySelector(".pxd-ctx__row");
  for (const cls of ["pxd-ctx__dir", "pxd-ctx__style", "pxd-ctx__width", "pxd-ctx__color", "pxd-ctx__label", "pxd-ctx__delete", "pxd-ctx__edge-more"]) {
    assert.ok(row.querySelector(`.${cls}`), cls);
  }
  const ends = ctx.querySelector(".pxd-ctx__ends");
  assert.ok(ends);
  assert.equal(row.querySelector(".pxd-ctx__ends"), null, "a separate row, not inside the tool row");
  const from = ends.querySelector(".pxd-ctx__end-from");
  const to = ends.querySelector(".pxd-ctx__end-to");
  assert.equal(from.tagName, "BUTTON");
  assert.ok(classes(from).includes("pxd-ctx__end-btn--block"));
  assert.ok(!classes(to).includes("pxd-ctx__end-btn--block"));
  assert.equal(from.querySelector(".pxd-ctx__end-label").textContent, "kid one");
  assert.equal(from.querySelector(".pxd-ctx__end-caret").textContent, "▾");
  assert.equal(from.getAttribute("aria-label"), "Start: kid one full");
  assert.equal(to.getAttribute("aria-label"), "End: Page");
  assert.equal(from.getAttribute("data-tip"), "ctx.edge-from");
  assert.equal(to.getAttribute("data-tip"), "ctx.edge-to");
  assert.equal(from.getAttribute("title"), null);
  assert.equal(to.getAttribute("title"), null);
  assert.equal(ends.querySelector(".pxd-ctx__end-arrow").textContent, "→");
  f.chrome.ctx.show("edge", endsModel({ dir: "two" }), anchor);
  assert.equal(ctx.querySelector(".pxd-ctx__end-arrow").textContent, "↔");
  f.chrome.ctx.show("edge", endsModel({ dir: "none" }), anchor);
  assert.equal(ctx.querySelector(".pxd-ctx__end-arrow").textContent, "—");
});

test("ctx edge: no endpoints means no row; a non-pickable end is a static span", (t) => {
  const f = setup();
  t.after(f.restore);
  f.chrome.ctx.show("edge", { uid: "e1" }, anchor);
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__ends"), null);
  f.chrome.ctx.show("edge", { uid: "e1", endpoints: { from: null, to: null } }, anchor);
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__ends"), null);
  f.chrome.ctx.show("edge", { uid: "e1", endpoints: { from: { end: "from", blockLabel: "Pic", fullTitle: "Pic", canPick: false, isBlock: false }, to: null } }, anchor);
  const from = f.chrome.ctx.el.querySelector(".pxd-ctx__end-from");
  assert.equal(from.tagName, "SPAN");
  assert.ok(classes(from).includes("pxd-ctx__end-btn--static"));
  assert.equal(from.querySelector(".pxd-ctx__end-caret"), null);
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__end-to"), null);
});

test("ctx edge: a pill opens the picker (sync tree) and picks call setEdgeEnd", (t) => {
  const calls = [];
  const f = setup({
    loadEdgeEndTree: (end) => (end === "from" ? [{ uid: "k1", string: "kid one" }, { uid: "k2", string: "kid two" }] : []),
    setEdgeEnd: (end, uid) => calls.push([end, uid]),
  });
  t.after(f.restore);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  const ctx = f.chrome.ctx.el;
  const from = ctx.querySelector(".pxd-ctx__end-from");
  from.click();
  const pop = ctx.querySelector(".pxd-ctx__pop");
  assert.ok(pop);
  assert.ok(classes(pop).includes("pxd-ctx__pop--ep"));
  assert.equal(from.getAttribute("aria-expanded"), "true");
  const rows = pop.querySelectorAll(".pxd-ep__row");
  assert.equal(rows.length, 3);
  assert.ok(classes(rows[1]).includes("pxd-ep__row--active"));
  rows[2].click();
  assert.deepEqual(calls, [["from", "k2"]]);
  assert.equal(ctx.querySelector(".pxd-ctx__pop"), null, "picking closes the popover");
  assert.equal(from.getAttribute("aria-expanded"), "false");

  from.click();
  ctx.querySelector(".pxd-ep__row--root").click();
  assert.deepEqual(calls[1], ["from", undefined]);

  const to = ctx.querySelector(".pxd-ctx__end-to");
  to.click();
  assert.equal(ctx.querySelector(".pxd-ep__head").textContent, "Anchor end on…");
  assert.equal(ctx.querySelector(".pxd-ep__empty").textContent, "No child blocks");
  ctx.querySelector(".pxd-ep__row--root").click();
  assert.deepEqual(calls[2], ["to", undefined]);
});

test("ctx edge: async tree loads into the open picker; a second click closes it", async (t) => {
  const calls = [];
  const f = setup({
    loadEdgeEndTree: async () => [{ uid: "z1", string: "zed" }],
    setEdgeEnd: (end, uid) => calls.push([end, uid]),
  });
  t.after(f.restore);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  const ctx = f.chrome.ctx.el;
  const to = ctx.querySelector(".pxd-ctx__end-to");
  to.click();
  assert.equal(ctx.querySelector(".pxd-ep__empty").textContent, "Loading blocks…");
  await tick();
  const rows = ctx.querySelectorAll(".pxd-ep__row");
  assert.equal(rows.length, 2);
  rows[1].click();
  assert.deepEqual(calls, [["to", "z1"]]);
  to.click();
  assert.ok(ctx.querySelector(".pxd-ctx__pop"));
  to.click();
  assert.equal(ctx.querySelector(".pxd-ctx__pop"), null, "toggle closes");
});

test("ctx edge: switching to another kind or hiding removes the endpoints row", (t) => {
  const f = setup();
  t.after(f.restore);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  assert.ok(f.chrome.ctx.el.querySelector(".pxd-ctx__ends"));
  f.chrome.ctx.show("card", { kind: "note" }, () => ({ kind: "card", rect: { x: 10, y: 200, w: 100, h: 60 } }));
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__ends"), null);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  f.chrome.ctx.el.querySelector(".pxd-ctx__end-from").click();
  f.chrome.ctx.hide();
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__ends"), null);
  assert.equal(f.chrome.ctx.el.querySelector(".pxd-ctx__pop"), null);
});

test("ctx edge: opening and closing the picker leaves no document listeners behind", (t) => {
  const f = setup({ loadEdgeEndTree: () => [] });
  t.after(f.restore);
  f.chrome.ctx.show("edge", endsModel(), anchor);
  const docCount = () => [...(f.stub.document.listeners?.values?.() || [])].reduce((n, m) => n + m.size, 0);
  const before = docCount();
  const from = f.chrome.ctx.el.querySelector(".pxd-ctx__end-from");
  from.click();
  assert.ok(docCount() > before, "outside-click and Escape while open");
  from.click();
  assert.equal(docCount(), before);
});

test("edge-endpoints.css has no :has() and is scoped under .pxd-root", async () => {
  const css = await readFile(new URL("../src/css/edge-endpoints.css", import.meta.url), "utf8");
  assert.ok(!css.includes(":has("));
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").split("{").slice(0, -1).map((s) => s.split("}").pop().trim());
  for (const group of selectors) for (const sel of group.split(",")) assert.ok(sel.trim().startsWith(".pxd-root"), sel);
});
