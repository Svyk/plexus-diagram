// R8 X1-a: the Markdown outline prints the referenced block's text, not "((uid))". Boards and texts are made up.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { MD_REF_CAP, REF_MARK, boardToMarkdown } from "../src/model/export.js";
import { mountBoardView } from "../src/view/board-view.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, order, string, plexus, extra = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ...(plexus ? { ":block/props": { ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } } : {}),
  ...extra,
});

// The graph outside the board: what blockTexts can read.
const GRAPH = {
  tgt01: "Water the **ferns** on [[Tuesday]]\nsecond line",
  tgt02: "the blue kettle",
  ref01: "outer ((ref02))",
  ref02: "inner ((ref03))",
  ref03: "too deep",
};

// A batch reader over GRAPH that records every call.
function reader(graph = GRAPH) {
  const calls = [];
  const blockTexts = (uids) => {
    calls.push([...uids]);
    return new Map(uids.map((u) => [u, typeof graph[u] === "string" ? graph[u] : null]));
  };
  return { calls, blockTexts };
}

const card = (uid, order, string, x, y, extra = {}) => blk(uid, order, string, { x, y, w: 200, h: 100 }, extra);
const build = (children) => buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Made up}}", ":block/children": children });

test("X1-a / Y3-5 a block-reference card prints the referenced block: its first line as plain as any card line, then the rest", () => {
  const b = build([card("c1", 0, "((tgt01))", 0, 0)]);
  const { blockTexts } = reader();
  assert.equal(boardToMarkdown(b, worldRects(b)), "- ((tgt01))\n", "without a reader the outline is what it always was");
  assert.equal(boardToMarkdown(b, worldRects(b), { blockTexts }), "- Water the ferns on Tuesday\n  - second line\n");
});

test("X1-a an inline reference prints the block's text in place, in card lines and child rows", () => {
  const b = build([
    card("c1", 0, "Put ((tgt02)) on the stove", 0, 0, {
      ":block/children": [blk("k1", 0, "fill ((tgt02)) first, see [[Kitchen]] #chores", null, {
        ":block/children": [blk("k2", 0, "**then** ((tgt02))", null)],
      })],
    }),
  ]);
  const md = boardToMarkdown(b, worldRects(b), reader().blockTexts);
  // blockTexts is an option, not the third argument: passing the function alone changes nothing.
  assert.equal(md, boardToMarkdown(b, worldRects(b)));
  const out = boardToMarkdown(b, worldRects(b), { blockTexts: reader().blockTexts });
  assert.equal(out, [
    "- Put the blue kettle on the stove",
    "  - fill the blue kettle first, see [[Kitchen]] #chores",
    "    - **then** the blue kettle",
    "",
  ].join("\n"));
});

test("X1-a a reference to a reference resolves two levels deep; deeper prints the neutral mark", () => {
  const b = build([card("c1", 0, "((ref01))", 0, 0, { ":block/children": [blk("k1", 0, "row ((ref01))", null)] })]);
  const { calls, blockTexts } = reader();
  const out = boardToMarkdown(b, worldRects(b), { blockTexts });
  assert.equal(out, `- outer inner ${REF_MARK}\n  - row outer inner ${REF_MARK}\n`);
  assert.equal(calls.length, 2, "two reads: the refs on the board, then the refs inside those texts");
  assert.deepEqual(calls[0], ["ref01"]);
  assert.deepEqual(calls[1], ["ref02"]);
  assert.ok(!out.includes("(("), "no raw uid");
});

test("X1-a a block that cannot be read prints the neutral mark, never the uid", () => {
  const b = build([
    card("c1", 0, "((gone01))", 0, 0, { ":block/children": [blk("k1", 0, "see ((gone02)) and ((tgt02))", null)] }),
    card("c2", 1, "((gone03)) ((gone04))", 300, 0),
  ]);
  const out = boardToMarkdown(b, worldRects(b), { blockTexts: reader().blockTexts });
  assert.equal(out, `- ${REF_MARK}\n  - see ${REF_MARK} and the blue kettle\n- ${REF_MARK} ${REF_MARK}\n`);
  // A reader that throws is the same as a missing block.
  const broken = boardToMarkdown(b, worldRects(b), { blockTexts: () => { throw new Error("offline"); } });
  assert.ok(!broken.includes("gone0"), "no uid when the read fails");
});

test("X1-a an alias keeps its label, in card lines, child rows and arrow labels", () => {
  const b = build([
    card("c1", 0, "[the kettle](((tgt02))) is hot", 0, 0, { ":block/children": [blk("k1", 0, "ask [Sam](((gone01))) about ((tgt02))", null)] }),
    card("c2", 1, "Stove", 300, 0),
    blk("cont", 2, "Connections", { type: "edges" }, {
      ":block/children": [blk("e1", 0, "((c1)) → heats ((tgt02)) → ((c2))", { type: "edge", from: "c1", to: "c2" })],
    }),
  ]);
  const out = boardToMarkdown(b, worldRects(b), { blockTexts: reader().blockTexts });
  assert.equal(out, [
    "- the kettle is hot",
    "  - ask Sam about the blue kettle",
    "- Stove",
    "",
    "## Connections",
    "the kettle is hot -> heats the blue kettle -> Stove",
    "",
  ].join("\n"));
});

test("X1-a an arrow to a block-reference card names it by the referenced text", () => {
  const b = build([
    card("c1", 0, "((tgt02))", 0, 0),
    card("c2", 1, "Stove", 300, 0),
    blk("cont", 2, "Connections", { type: "edges" }, {
      ":block/children": [blk("e1", 0, "((c1)) → ((c2))", { type: "edge", from: "c1", to: "c2" })],
    }),
  ]);
  const out = boardToMarkdown(b, worldRects(b), { blockTexts: reader().blockTexts });
  assert.equal(out, "- the blue kettle\n- Stove\n\n## Connections\nthe blue kettle -> Stove\n");
});

test("X1-a a board with no block references prints byte-for-byte what it printed before, with no read", () => {
  const b = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:B}}",
    ":block/children": [
      blk("c1", 0, "Alpha <b> & \"q\"\nsecond line", { x: 0, y: 0, w: 200, h: 100, color: "teal" }, {
        ":block/children": [blk("k1", 0, "detail **one** [[Page]] #tag", null, { ":block/children": [blk("k2", 0, "{{[[TODO]]}} deeper", null)] })],
      }),
      blk("s1", 1, "Evidence", { type: "section", x: 0, y: 300, w: 500, h: 400, color: "indigo" }, {
        ":block/children": [
          blk("m2", 1, "{{[[DONE]]}} Second __it__", { x: 250, y: 50, w: 200, h: 100 }),
          blk("m1", 0, "[[First]]", { x: 20, y: 50, w: 200, h: 100 }),
        ],
      }),
      blk("cont", 2, "Connections", { type: "edges" }, {
        ":block/children": [
          blk("e1", 0, "((c1)) ↔ [[First]]", { type: "edge", from: "c1", to: "m1", dir: "two" }),
          blk("e2", 1, "[[First]] → because → ((m2))", { type: "edge", from: "m1", to: "m2" }),
        ],
      }),
    ],
  });
  const before = boardToMarkdown(b, worldRects(b));
  const { calls, blockTexts } = reader();
  assert.equal(boardToMarkdown(b, worldRects(b), { blockTexts }), before);
  assert.equal(calls.length, 0, "nothing to read, no read");
});

test("X1-a the reads are bounded: at most two batches, each at most MD_REF_CAP uids", () => {
  const many = [];
  const graph = {};
  for (let i = 0; i < MD_REF_CAP + 50; i++) {
    graph[`m${i}`] = `text ${i} ((n${i}))`;
    graph[`n${i}`] = `leaf ${i}`;
  }
  for (let i = 0; i < MD_REF_CAP + 50; i++) many.push(card(`c${i}`, i, `((m${i}))`, (i % 40) * 220, Math.floor(i / 40) * 120));
  const b = build(many);
  const { calls, blockTexts } = reader(graph);
  const out = boardToMarkdown(b, worldRects(b), { blockTexts });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.length <= MD_REF_CAP));
  assert.ok(out.includes("- text 0 leaf 0\n"));
  assert.ok(!out.includes("(("), "past the cap a ref prints the mark, not the uid");
});

// ------------------------------------------------------------------ the view: Copy as Markdown outline

function stubNavigator(impl) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: impl, configurable: true, writable: true });
  return () => {
    if (prev) Object.defineProperty(globalThis, "navigator", prev); else delete globalThis.navigator;
  };
}

test("X1-a the view's Copy as Markdown outline reads the refs in one batch and copies the text", async () => {
  let clipboardText = null;
  const restoreNav = stubNavigator({ clipboard: { writeText: async (t) => { clipboardText = t; } } });
  const stub = createDomStub({ width: 1200, height: 800 });
  const restoreDom = stub.install();
  resetSharedBgBudget();
  const b = build([
    card("cardA", 0, "((tgt01))", 24, 48),
    card("cardB", 1, "Bring ((tgt02))", 400, 48, { ":block/children": [blk("kB", 0, "and ((gone01))", null)] }),
  ]);
  const handlers = new Map();
  const session = {
    uid: b.uid, board: b, rects: worldRects(b), links: [], coveredEdges: new Set(), mutations: [],
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
  };
  const batches = [];
  let singles = 0;
  const host = {
    graph: "Made up",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {}, unmount() {},
    blockString: (uid) => { singles += 1; return GRAPH[uid] ?? null; },
    blockStrings: (uids) => { batches.push([...uids]); return new Map(uids.map((u) => [u, GRAPH[u] ?? null])); },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  try {
    stub.flushFrames();
    singles = 0;
    batches.length = 0;
    const md = await view.copyOutline();
    assert.equal(clipboardText, md);
    assert.equal(md, `- Water the ferns on Tuesday\n  - second line\n- Bring the blue kettle\n  - and ${REF_MARK}\n`);
    assert.equal(batches.length, 1, "one batch: none of these texts hold a ref of their own");
    assert.deepEqual([...batches[0]].sort(), ["gone01", "tgt01", "tgt02"]);
    assert.equal(singles, 0, "no read per line");
  } finally {
    view.dispose();
    resetSharedBgBudget();
    restoreDom();
    restoreNav();
  }
});

test("M1-e3 an arrow label that is a block reference to a block of several lines stays on one Connections line", () => {
  const graph = { ...GRAPH, tgtML: "# Shopping\n- kettle\n  - ferns" };
  const b = build([
    card("c1", 0, "Kitchen", 0, 0),
    card("c2", 1, "Stove", 300, 0),
    blk("cont", 2, "Connections", { type: "edges" }, {
      ":block/children": [blk("e1", 0, "((c1)) → ((tgtML)) → ((c2))", { type: "edge", from: "c1", to: "c2" })],
    }),
  ]);
  const out = boardToMarkdown(b, worldRects(b), { blockTexts: reader(graph).blockTexts });
  assert.equal(out, "- Kitchen\n- Stove\n\n## Connections\nKitchen -> # Shopping - kettle - ferns -> Stove\n");
});
