// R7 X2-1: a mind map node whose text is a block ref is sized for the text the screen renders, from what is already
// read, and laid out again once when a missing ref has been read off the hot path. Boards are made up.
import assert from "node:assert/strict";
import test from "node:test";

import { mindLayout, nodeSize } from "../src/model/mind-tree.js";
import { buildBoard } from "../src/model/board.js";
import { boardToSvg } from "../src/model/export.js";
import { worldRects } from "../src/model/board.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const LONG = "Rake from the shed, the long one with the green handle";
const tree = (kidString, extra = {}) => ({
  uid: "root", string: "Tools", open: true,
  children: [
    { uid: "k1", string: kidString, ...extra },
    { uid: "k2", string: "Gloves" },
    { uid: "k3", string: "Hose" },
  ],
});

test("X2-1 a node that is only a block ref is sized for the referenced text, as a node with that text is", () => {
  const known = { refRake01: LONG };
  const L = mindLayout(tree("((refRake01))"), null, { refText: (u) => known[u] ?? null });
  const same = mindLayout(tree(LONG), null);
  const k = L.nodes.get("k1");
  assert.deepEqual([k.w, k.h], [same.nodes.get("k1").w, same.nodes.get("k1").h], "the box of the text it shows");
  assert.deepEqual([k.w, k.h], [nodeSize(LONG, 1).w, nodeSize(LONG, 1).h]);
  assert.equal(k.text, LONG);
  assert.equal(L.missing, undefined, "nothing left to read");
  // Today's size without the text: an empty node.
  const before = mindLayout(tree("((refRake01))"), null);
  assert.ok(before.nodes.get("k1").w < k.w, "the old layout sized it for empty text");
  assert.deepEqual(before.missing, ["refRake01"], "the unknown ref is reported");
  assert.notEqual(L.sig, before.sig, "the signature changes when the text arrives, so the view redraws");
});

test("X2-1 two levels: a ref inside the referenced text resolves once more; the pull's own ref bodies come first", () => {
  const known = { refOuter1: "Shed: ((refInner1))", refInner1: "left corner" };
  const L = mindLayout(tree("((refOuter1))"), null, { refText: (u) => known[u] ?? null });
  assert.equal(L.nodes.get("k1").text, "Shed: left corner");
  // A pull node carries its refs' bodies: no reader is asked for them.
  const asked = [];
  const carried = mindLayout(tree("((refRake01))", { refs: [{ ":block/uid": "refRake01", ":block/string": LONG }] }), null, { refText: (u) => { asked.push(u); return null; } });
  assert.equal(carried.nodes.get("k1").text, LONG);
  assert.deepEqual(asked, []);
});

test("X2-1 a map with no block refs lays out exactly as before, with or without the reader", () => {
  const plain = tree("Rake");
  const a = mindLayout(plain, null);
  const asked = [];
  const b = mindLayout(plain, null, { refText: (u) => { asked.push(u); return "x"; } });
  assert.equal(a.sig, b.sig);
  assert.deepEqual(a.bounds, b.bounds);
  for (const [uid, n] of a.nodes) assert.deepEqual([n.x, n.y, n.w, n.h, n.text], [b.nodes.get(uid).x, b.nodes.get(uid).y, b.nodes.get(uid).w, b.nodes.get(uid).h, b.nodes.get(uid).text]);
  assert.deepEqual(asked, []);
  assert.equal(b.missing, undefined);
});

const pulledBoard = () => ({
  ":block/uid": "board0004", ":block/string": "{{[[diagram]]:Made up}}",
  ":block/children": [{
    ":block/uid": "mm", ":block/string": "Tools", ":block/order": 0,
    ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } },
    ":block/children": [
      { ":block/uid": "k1", ":block/string": "((refRake01))", ":block/order": 0 },
      { ":block/uid": "k2", ":block/string": "Gloves", ":block/order": 1 },
    ],
  }],
});

test("X2-1 the board build sizes the node from peekText and the export box fits the text it draws", () => {
  const b = buildBoard(pulledBoard(), { peekText: (u) => (u === "refRake01" ? LONG : null) });
  const item = b.items.get("mm");
  const k = item.mindLayout.nodes.get("k1");
  assert.equal(k.w, nodeSize(LONG, 1).w);
  assert.equal(item.mindMissing, undefined);
  const miss = buildBoard(pulledBoard(), { peekText: () => null }).items.get("mm");
  assert.deepEqual(miss.mindMissing, ["refRake01"]);
  // The export draws the same text inside the box it was sized for: every line fits the node's width.
  const svg = boardToSvg(b, worldRects(b), { blockText: (u) => (u === "refRake01" ? LONG : null) });
  const flat = svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.ok(flat.includes("Rake from the shed"), "the text is drawn");
  assert.ok(k.h >= nodeSize(LONG, 1).h && k.w >= nodeSize(LONG, 1).w);
});

test("X2-1 in a session: no Roam read while building, one background read of the missing ref, then one layout again", async () => {
  resetSessions();
  resetSharedBgBudget();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    // Roam has pull_many; blockStrings reads the missing strings through it.
    const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
    fake.seedPage({ title: "Made up shed", uid: "shedPage1", children: [{ uid: "refRake01", string: LONG, children: [] }] });
    fake.seedBoard({
      uid: "brd", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
      children: [{
        uid: "mm", string: "Tools", props: { plexus: { x: 100, y: 200, mind: {} } },
        children: [{ uid: "k1", string: "((refRake01))", children: [] }, { uid: "k2", string: "Gloves", children: [] }],
      }],
    });
    fake.pullLog = [];
    const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
    const reads = [];
    const realStrings = host.blockStrings.bind(host);
    host.blockStrings = (uids, opts) => { reads.push([...uids]); return realStrings(uids, opts); };
    const session = acquireSession("brd", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
    const width = () => session.board.items.get("mm").mindLayout.nodes.get("k1").w;
    const small = width();
    assert.ok(small < nodeSize(LONG, 1).w, "first build: today's size");
    const targetPulls = (fake.pullLog || []).filter((p) => JSON.stringify(p.entity ?? "").includes("refRake01"));
    assert.deepEqual(targetPulls, [], "the build did not read the referenced block");
    const changes = [];
    session.on("change", (d) => changes.push(d));
    const deadline = Date.now() + 3000;
    while (width() === small && Date.now() < deadline) { stub.flushIdle(); await new Promise((r) => setTimeout(r, 10)); }
    assert.equal(width(), nodeSize(LONG, 1).w, "laid out again for the text");
    assert.ok(changes.some((d) => d.dirty.has("mm")), "the map is redrawn");
    assert.deepEqual(reads.filter((u) => u.includes("refRake01")), [["refRake01"]], "read once");
    // A later build keeps the size without reading again.
    await session.setMind("mm", { spacing: "compact" });
    const settle = Date.now() + 3000;
    while (session.board.items.get("mm").mind?.spacing !== "compact" && Date.now() < settle) { stub.flushIdle(); await new Promise((r) => setTimeout(r, 10)); }
    for (let i = 0; i < 5; i += 1) { stub.flushIdle(); await new Promise((r) => setTimeout(r, 10)); }
    assert.equal(width(), nodeSize(LONG, 1).w);
    assert.deepEqual(reads.filter((u) => u.includes("refRake01")), [["refRake01"]], "still one read");
    session.release?.();
  } finally {
    resetSessions();
    resetSharedBgBudget();
    restore();
  }
});

// Cycles: a block whose text is a ref to itself, and two blocks that refer to each other. Each export finishes with
// a bounded picture, shows the last text it could resolve (or the raw ref), and logs nothing.
function quietConsole() {
  const lines = [];
  const real = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(real)) console[k] = (...a) => lines.push([k, ...a]);
  return { lines, restore: () => Object.assign(console, real) };
}
const cycleText = { self0001: "((self0001))", pairA001: "((pairB001))", pairB001: "((pairA001))", twin0001: "((twin0001)) ((twin0001))" };
const readCycle = (u) => cycleText[u] ?? null;

test("X2 cycles: card titles that refer to themselves or to each other export bounded text", () => {
  const log = quietConsole();
  try {
    const b = buildBoard({
      ":block/uid": "board0005", ":block/string": "{{[[diagram]]:Made up}}",
      ":block/children": [
        { ":block/uid": "self0001", ":block/string": "((self0001))", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } } },
        { ":block/uid": "pairA001", ":block/string": "((pairB001))", ":block/order": 1, ":block/props": { ":plexus": { ":x": 300, ":y": 0, ":w": 200, ":h": 100 } } },
        { ":block/uid": "pairB001", ":block/string": "((pairA001))", ":block/order": 2, ":block/props": { ":plexus": { ":x": 600, ":y": 0, ":w": 200, ":h": 100 } } },
        { ":block/uid": "twin0001", ":block/string": "((twin0001)) ((twin0001))", ":block/order": 3, ":block/props": { ":plexus": { ":x": 900, ":y": 0, ":w": 200, ":h": 100 } } },
      ],
    }, { resolve: readCycle });
    const svg = boardToSvg(b, worldRects(b), { blockText: readCycle });
    assert.ok(svg.length < 20000, `bounded picture (${svg.length} bytes)`);
    assert.ok(svg.includes("</svg>"));
    assert.deepEqual(log.lines, [], "nothing logged");
  } finally { log.restore(); }
});

test("X2 cycles: mind nodes that refer to themselves or to each other lay out and export bounded text", () => {
  const log = quietConsole();
  try {
    const t = {
      uid: "root", string: "Cycles", open: true,
      children: [
        { uid: "self0001", string: "((self0001))" },
        { uid: "pairA001", string: "((pairB001))" },
        { uid: "pairB001", string: "((pairA001))" },
        { uid: "twin0001", string: "((twin0001)) ((twin0001))" },
      ],
    };
    const L = mindLayout(t, null, { refText: readCycle });
    const plain = mindLayout(t, null);
    for (const uid of ["self0001", "pairA001", "pairB001"]) {
      assert.deepEqual([L.nodes.get(uid).w, L.nodes.get(uid).h], [plain.nodes.get(uid).w, plain.nodes.get(uid).h], `${uid} keeps today's size`);
    }
    assert.ok(L.nodes.get("twin0001").text.length < 200, "two levels at most");
    assert.equal(L.missing, undefined, "every ref was readable: nothing to read again");
    const b = buildBoard({
      ":block/uid": "board0006", ":block/string": "{{[[diagram]]:Made up}}",
      ":block/children": [{
        ":block/uid": "root", ":block/string": "Cycles", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } },
        ":block/children": t.children.map((c, i) => ({ ":block/uid": c.uid, ":block/string": c.string, ":block/order": i })),
      }],
    }, { peekText: readCycle });
    const svg = boardToSvg(b, worldRects(b), { blockText: readCycle });
    assert.ok(svg.length < 20000, `bounded picture (${svg.length} bytes)`);
    assert.deepEqual(log.lines, [], "nothing logged");
  } finally { log.restore(); }
});

test("X2 cycles in a session: refs outside the board that point at each other are read at most once each, then it stops", async () => {
  resetSessions();
  resetSharedBgBudget();
  const stub = createDomStub();
  const restore = stub.install();
  const log = quietConsole();
  try {
    const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
    fake.seedPage({ title: "Made up loops", uid: "loopPage1", children: [
      { uid: "extA0001", string: "((extB0001))", children: [] },
      { uid: "extB0001", string: "((extA0001))", children: [] },
      { uid: "extS0001", string: "((extS0001))", children: [] },
    ] });
    fake.seedBoard({
      uid: "brd", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
      children: [{
        uid: "mm", string: "Loops", props: { plexus: { x: 0, y: 0, mind: {} } },
        children: [
          { uid: "k1", string: "((extA0001))", children: [] },
          { uid: "k2", string: "((extS0001))", children: [] },
          { uid: "k3", string: "((gone0001))", children: [] },
        ],
      }],
    });
    const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
    const reads = [];
    const realStrings = host.blockStrings.bind(host);
    host.blockStrings = (uids, opts) => { reads.push([...uids]); return realStrings(uids, opts); };
    const session = acquireSession("brd", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
    let changes = 0;
    session.on("change", () => { changes += 1; });
    // Pump idle work until two pumps in a row change nothing, bounded by 3 s.
    const deadline = Date.now() + 3000;
    let still = 0;
    let last = "";
    while (still < 5 && Date.now() < deadline) {
      stub.flushIdle();
      await new Promise((r) => setTimeout(r, 10));
      const now = `${reads.length}|${changes}`;
      still = now === last ? still + 1 : 0;
      last = now;
    }
    assert.ok(still >= 5, "it settles");
    const asked = reads.flat();
    assert.equal(new Set(asked).size, asked.length, "no uid read twice");
    assert.ok(reads.length <= 2, `at most one read per level (${reads.length})`);
    assert.ok(changes <= 2, `at most one layout per arrival (${changes})`);
    assert.deepEqual(log.lines, [], "nothing logged");
  } finally {
    log.restore();
    resetSessions();
    resetSharedBgBudget();
    restore();
  }
});
