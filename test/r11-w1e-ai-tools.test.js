// R11 W1-E HEP-17: seven more AI tools (text and shapes, mind maps, colours, moves, PDF highlights, delete and restore).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-ai-writes.js";
import { AI_META, createAiTools, installAiTools } from "../src/model/ai-tools.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { checkRestorePayload, mindOutlineSpec, textItemSpec } from "../src/model/board-writes.js";
import { SHAPES, canonicalShape } from "../src/model/shapes.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
afterEach(() => resetSessions());

function seed(fake) {
  fake.seedBoard({
    uid: "b1",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
      { uid: "c2", string: "[[B]]", props: { plexus: { x: 400, y: 0, w: 280, h: 160 } }, children: [{ uid: "c2k", string: "outline kid" }] },
      {
        uid: "s1",
        string: "Group",
        props: { plexus: { type: "section", x: 0, y: 300, w: 500, h: 300 } },
        children: [{ uid: "c3", string: "[[C]]", props: { plexus: { x: 20, y: 60, w: 280, h: 160 } } }],
      },
      { uid: "pin", string: "Pinned", props: { plexus: { x: 900, y: 0, w: 200, h: 100, pinned: true } } },
      {
        uid: "mm", string: "Topic", props: { plexus: { x: 1200, y: 600, mind: {} } },
        children: [{ uid: "k1", string: "First", children: [{ uid: "k11", string: "deep" }] }, { uid: "k2", string: "Second" }],
      },
    ],
  });
}

function recorder(fake) {
  const seen = [];
  for (const [ns, fns] of [["block", ["create", "update", "move", "delete"]], ["page", ["create"]]]) {
    for (const fn of fns) {
      const orig = fake.api.data[ns][fn];
      fake.api.data[ns][fn] = (arg) => { seen.push({ ns, fn, arg: structuredClone(arg) }); return orig(arg); };
    }
  }
  return seen;
}

function setup({ host: hostDeps = null, trackUndo = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  if (trackUndo) fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  seed(fake);
  const seen = recorder(fake);
  const tools = createAiTools({
    listBoards: () => [{ uid: "b1", title: "Main", pageTitle: "Lab", pageUid: "p1", count: 4 }],
    pullBoard: (uid) => host.pullBoard(uid),
    withSession: async (uid, fn) => {
      const session = acquireSession(uid, { host, linkDelay: 0 });
      try { return await fn(session); } finally { session.release(); }
    },
    ...(hostDeps ? { host: hostDeps } : {}),
  });
  const tool = (name) => tools.find((t) => t.name === name);
  const board = () => buildBoard(host.pullBoard("b1"));
  return { fake, host, seen, tools, tool, board };
}

const ctx = () => ({ tokenUserUid: "ai-user", asTokenUser: (fn) => fn() });
const writes = (seen) => seen.filter((e) => e.ns === "block");

test("W1-E: thirteen tools, each with a valid scope and a schema inside Roam's limits", () => {
  const { tools } = setup();
  assert.deepEqual(tools.map((t) => t.name), [
    "list_boards", "read_board", "add_cards", "add_section", "connect_cards", "arrange_board",
    "add_text_or_shape", "add_mindmap", "recolor_items", "move_items", "read_pdf_highlights", "delete_items", "restore_items",
  ]);
  for (const t of tools) {
    assert.ok(["read", "append", "edit"].includes(t.scope), `${t.name} scope`);
    assert.ok(t.description.length <= 2000);
    assert.ok(JSON.stringify(t.inputSchema).length <= 4000, `${t.name} schema size`);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) assert.ok(p.description, `${t.name}.${k}`);
  }
  assert.equal(tools.find((t) => t.name === "read_pdf_highlights").scope, "read");
  const added = [];
  installAiTools({ ai: { addTool: (t) => added.push(t.name), removeTool() {} } }, tools)();
  assert.equal(added.length, 13);
  assert.match(AI_META.guide, /restore_items/);
});

test("W1-E textItemSpec: shapes by name or alias, sizes, styles; bad values throw", () => {
  assert.equal(textItemSpec({ kind: "shape" }).shape, "rectangle");
  assert.equal(textItemSpec({ kind: "shape", shape: "rect" }).shape, "rectangle");
  assert.equal(textItemSpec({ kind: "shape", shape: "rounded" }).shape, "roundedRectangle");
  assert.equal(SHAPES.length, 35);
  for (const s of SHAPES) assert.equal(textItemSpec({ kind: "shape", shape: s }).shape, s);
  const full = textItemSpec({ kind: "shape", shape: "diamond", text: "Go?", color: "red", borderWidth: "thick", borderStyle: "dashed", textAlign: "center", fontSize: 20, x: 5, y: 6, w: 100, h: 90 });
  assert.deepEqual(full, { kind: "shape", string: "Go?", shape: "diamond", w: 100, h: 90, borderWidth: "thick", borderStyle: "dashed", color: "red", align: "center", fontSize: 20, x: 5, y: 6 });
  assert.throws(() => textItemSpec({ kind: "shape", shape: "blob" }), /Unknown shape "blob"/);
  assert.throws(() => textItemSpec({ kind: "text" }), /needs text/);
  assert.throws(() => textItemSpec({ text: "x", color: "chartreuse" }), /Unknown colour/);
  assert.throws(() => textItemSpec({ text: "x", fontSize: 99 }), /fontSize/);
  assert.throws(() => textItemSpec({ kind: "shape", borderWidth: "huge" }), /borderWidth/);
  assert.throws(() => textItemSpec({ text: "x", textAlign: "middle" }), /textAlign/);
});

test("W1-E add_text_or_shape: placed and auto-placed items, styles stored, one transaction attributed to the AI", async () => {
  const { tool, seen, board } = setup();
  const out = await tool("add_text_or_shape").handler({ board: "b1", items: [
    { kind: "text", text: "Label", fontSize: 18, textAlign: "right", x: 2000, y: 100 },
    { kind: "shape", shape: "rounded", text: "Step", color: "blue", borderStyle: "dashed" },
    { kind: "shape", shape: "cloud" },
  ] }, ctx());
  assert.equal(out.count, 3);
  const b = board();
  const rects = worldRects(b);
  const [label, step, cloud] = out.added.map((id) => b.items.get(id));
  assert.equal(label.type, "text");
  assert.equal(label.fontSize, 18);
  assert.equal(label.align, "right");
  assert.deepEqual([rects.get(label.uid).x, rects.get(label.uid).y], [2000, 100]);
  assert.equal(canonicalShape(step.shape), "roundedRectangle");
  assert.equal(step.color, "blue");
  assert.equal(step.borderStyle, "dashed");
  assert.equal(cloud.shape, "cloud");
  // Auto-placed below the lowest item (the mind map near y 600), in a row.
  assert.ok(rects.get(step.uid).y > 600);
  assert.equal(rects.get(step.uid).y, rects.get(cloud.uid).y);
  const creates = seen.filter((e) => e.fn === "create");
  assert.equal(creates.length, 3);
  assert.ok(creates.every((e) => e.arg.block["user-uid"] === "ai-user"));
});

test("W1-E add_text_or_shape: a section takes the auto-placed items; 46 items are refused before any write", async () => {
  const { tool, seen, board } = setup();
  const out = await tool("add_text_or_shape").handler({ board: "b1", section: "s1", items: [{ kind: "shape", shape: "hexagon" }] }, ctx());
  assert.equal(board().items.get(out.added[0]).parentUid, "s1");
  seen.length = 0;
  const many = Array.from({ length: 46 }, (_, i) => ({ text: `t${i}` }));
  await assert.rejects(tool("add_text_or_shape").handler({ board: "b1", items: many }, ctx()), /At most 45 items/);
  await assert.rejects(tool("add_text_or_shape").handler({ board: "b1", section: "c1", items: [{ text: "x" }] }, ctx()), /Not a section/);
  assert.equal(seen.length, 0);
});

test("W1-E add_text_or_shape is one undo step", async () => {
  const { fake, host, tool, board } = setup({ trackUndo: true });
  const before = board().items.size;
  await tool("add_text_or_shape").handler({ board: "b1", items: [{ text: "a" }, { text: "b" }, { kind: "shape" }] }, ctx());
  await fake.flush();
  assert.equal(board().items.size, before + 3);
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.undo();
  await fake.flush();
  session.release();
  assert.equal(board().items.size, before, "one Plexus undo takes all three back");
});

test("W1-E mindOutlineSpec counts nodes and refuses past the cap with the count", () => {
  const { count } = mindOutlineSpec({ text: "R", children: [{ text: "a", color: "red" }, { text: "b", children: [{ text: "c" }] }] });
  assert.equal(count, 4);
  const big = { text: "R", children: Array.from({ length: 45 }, (_, i) => ({ text: `n${i}` })) };
  assert.throws(() => mindOutlineSpec(big), /46 nodes, but one call makes at most 45/);
  assert.throws(() => mindOutlineSpec({ text: "" }), /central topic/);
  assert.throws(() => mindOutlineSpec({ text: "R", children: [{ text: "a", color: "plaid" }] }), /Unknown colour/);
});

test("W1-E add_mindmap: a mind card with nested node blocks, branch colours on the nodes, one transaction", async () => {
  const { fake, tool, seen, board } = setup({ trackUndo: true });
  const out = await tool("add_mindmap").handler({ board: "b1", x: 3000, y: 0, direction: "down", spacing: "airy", outline: {
    text: "Plan", children: [{ text: "Risks", color: "red", children: [{ text: "Supply" }] }, { text: "Wins" }],
  } }, ctx());
  assert.equal(out.nodes, 4);
  await fake.flush();
  const b = board();
  const map = b.items.get(out.uid);
  assert.deepEqual(map.mind, { dir: "down", spacing: "airy", colors: "branch" });
  const L = map.mindLayout;
  assert.equal(L.order.length, 4);
  const risks = [...L.nodes.values()].find((n) => n.text === "Risks");
  const supply = [...L.nodes.values()].find((n) => n.text === "Supply");
  assert.equal(risks.color, "red");
  assert.equal(supply.color, "red", "a branch colour carries down");
  // The node's own props hold only the colour, no card layout.
  assert.deepEqual(fake.block(risks.uid).props.plexus, { color: "red" });
  // Every write in the one call is attributed to the AI and the whole map is one undo step.
  const creates = seen.filter((e) => e.fn === "create");
  assert.equal(creates.length, 4);
  assert.ok(creates.every((e) => e.arg.block["user-uid"] === "ai-user"));
  await assert.rejects(tool("add_mindmap").handler({ board: "b1", direction: "sideways", outline: { text: "x" } }, ctx()), /direction/);
});

test("W1-E add_mindmap over 45 nodes is refused before any write", async () => {
  const { tool, seen } = setup();
  const outline = { text: "R", children: Array.from({ length: 9 }, (_, i) => ({ text: `b${i}`, children: Array.from({ length: 4 }, (_, j) => ({ text: `l${i}-${j}` })) })) };
  await assert.rejects(tool("add_mindmap").handler({ board: "b1", outline }, ctx()), /46 nodes/);
  assert.equal(seen.length, 0);
});

test("W1-E recolor_items: a card, a section, an arrow and a mind node; null clears; unknown uids write nothing", async () => {
  const { fake, tool, seen, board } = setup();
  const edge = await tool("connect_cards").handler({ board: "b1", from: "c1", to: "c2" }, ctx());
  seen.length = 0;
  const out = await tool("recolor_items").handler({ board: "b1", updates: [
    { uid: "c1", color: "red" }, { uid: "s1", color: "#00ff00" }, { uid: edge.uid, color: "blue" }, { uid: "k1", color: "purple" },
  ] }, ctx());
  assert.equal(out.recolored, 4);
  await fake.flush();
  const b = board();
  assert.equal(b.items.get("c1").color, "red");
  assert.equal(b.items.get("s1").color, "#00ff00");
  assert.equal(b.edges.get(edge.uid).color, "blue");
  assert.equal(b.items.get("mm").mindLayout.nodes.get("k11").color, "purple");
  assert.equal(fake.block("c1").string, "[[A]]", "strings untouched");
  assert.ok(writes(seen).every((e) => e.fn === "update" && e.arg.block["user-uid"] === "ai-user"));
  await tool("recolor_items").handler({ board: "b1", updates: [{ uid: "k1", color: "none" }, { uid: "c1", color: null }] }, ctx());
  await fake.flush();
  assert.equal(board().items.get("c1").color, undefined);
  assert.equal(board().items.get("mm").mindLayout.nodes.get("k1").color, undefined);
  seen.length = 0;
  await assert.rejects(tool("recolor_items").handler({ board: "b1", updates: [{ uid: "c1", color: "red" }, { uid: "zzz", color: "red" }] }, ctx()), /zzz/);
  await assert.rejects(tool("recolor_items").handler({ board: "b1", updates: [{ uid: "c1", color: "mauve" }] }, ctx()), /Unknown colour/);
  await sleep(5);
  assert.equal(seen.length, 0);
});

test("W1-E move_items: move and resize, into a section and out to the board, world positions kept", async () => {
  const { fake, tool, board } = setup();
  const out = await tool("move_items").handler({ board: "b1", moves: [
    { uid: "c3", section: null },
    { uid: "c1", x: 50, y: 330, section: "s1" },
    { uid: "c2", x: 700, w: 320, h: 200 },
  ] }, ctx());
  assert.equal(out.moved, 3);
  await fake.flush();
  const b = board();
  const r = worldRects(b);
  assert.equal(b.items.get("c3").parentUid, "b1");
  assert.deepEqual([r.get("c3").x, r.get("c3").y], [20, 360], "out of the section, same world place");
  assert.equal(b.items.get("c1").parentUid, "s1");
  assert.deepEqual([r.get("c1").x, r.get("c1").y], [50, 330]);
  assert.deepEqual([b.items.get("c1").x, b.items.get("c1").y], [50, 30], "stored relative to the section");
  assert.deepEqual([r.get("c2").x, r.get("c2").w, r.get("c2").h], [700, 320, 200]);
});

test("W1-E move_items: a mind map moves by its frame; pinned, unknown, self-nesting and empty moves are refused", async () => {
  const { fake, tool, board, seen } = setup();
  const before = worldRects(board()).get("mm");
  await tool("move_items").handler({ board: "b1", moves: [{ uid: "mm", x: before.x + 100 }] }, ctx());
  await fake.flush();
  const after = worldRects(board()).get("mm");
  assert.equal(after.x, before.x + 100);
  assert.equal(fake.block("mm").props.plexus.x, 1300, "the root's stored point moved by the same amount");
  seen.length = 0;
  await assert.rejects(tool("move_items").handler({ board: "b1", moves: [{ uid: "pin", x: 1 }] }, ctx()), /pinned/);
  await assert.rejects(tool("move_items").handler({ board: "b1", moves: [{ uid: "nope", x: 1 }] }, ctx()), /nope/);
  await assert.rejects(tool("move_items").handler({ board: "b1", moves: [{ uid: "s1", section: "s1" }] }, ctx()), /inside itself/);
  await assert.rejects(tool("move_items").handler({ board: "b1", moves: [{ uid: "c1" }] }, ctx()), /Nothing to change/);
  await assert.rejects(tool("move_items").handler({ board: "b1", moves: [{ uid: "c1", x: 1 }, { uid: "c1", y: 2 }] }, ctx()), /twice/);
  await sleep(5);
  assert.equal(seen.length, 0);
});

test("W1-E delete_items returns a restore payload; restore_items puts every block back with uid, text, props and order", async () => {
  const { fake, tool, seen, board } = setup({ trackUndo: true });
  const edge = await tool("connect_cards").handler({ board: "b1", from: "c2", to: "c3", label: "why" }, ctx());
  await fake.flush();
  const order0 = fake.block("b1").children.slice();
  const c2Props = structuredClone(fake.block("c2").props.plexus);
  seen.length = 0;
  const del = await tool("delete_items").handler({ board: "b1", uids: ["c2", "s1"] }, ctx());
  await fake.flush();
  assert.deepEqual(new Set(del.deleted), new Set(["c2", "s1", "c3"]));
  assert.deepEqual(del.arrows, [edge.uid]);
  assert.equal(del.restore.board, "b1");
  assert.ok(JSON.parse(JSON.stringify(del.restore)), "plain JSON");
  const b = board();
  assert.ok(!b.items.has("c2") && !b.items.has("s1") && !b.items.has("c3") && !b.edges.has(edge.uid));
  assert.equal(writes(seen).filter((e) => e.fn === "delete").length, 3, "c2, s1 (with c3) and the arrow");
  seen.length = 0;
  const back = await tool("restore_items").handler({ board: "b1", restore: del.restore }, ctx());
  assert.equal(back.restored, 5, "c2, its outline kid, s1, c3 and the arrow");
  await fake.flush();
  const r = board();
  assert.ok(r.items.has("c2") && r.items.has("s1") && r.items.has("c3"));
  assert.equal(r.items.get("c3").parentUid, "s1");
  assert.ok(r.edges.has(edge.uid));
  assert.equal(r.edges.get(edge.uid).from, "c2");
  assert.deepEqual(fake.block("c2").props.plexus, c2Props);
  assert.equal(fake.block("c2k").string, "outline kid");
  assert.deepEqual(fake.block("b1").children, order0, "the board's children are back in their order");
  assert.ok(writes(seen).every((e) => e.arg.block["user-uid"] === "ai-user"));
  // Restoring twice is refused: the blocks are on the board again.
  await assert.rejects(tool("restore_items").handler({ board: "b1", restore: del.restore }, ctx()), /already on the board/);
});

test("W1-E delete_items is one undo step, and refuses pinned items and deletes too big to restore", async () => {
  const { fake, host, tool, board, seen } = setup({ trackUndo: true });
  await tool("delete_items").handler({ board: "b1", uids: ["c1", "s1"] }, ctx());
  await fake.flush();
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.undo();
  await fake.flush();
  session.release();
  assert.ok(board().items.has("c1") && board().items.has("c3"), "one Plexus undo brings both back");
  fake.seedBoard({
    uid: "big", props: { plexus: { v: 2 } },
    children: [{ uid: "sb", string: "Big", props: { plexus: { type: "section", x: 0, y: 0, w: 900, h: 900 } },
      children: Array.from({ length: 50 }, (_, i) => ({ uid: `bk${i}`, string: `n${i}`, props: { plexus: { x: 0, y: i * 10 } } })) }],
  });
  seen.length = 0;
  await assert.rejects(tool("delete_items").handler({ board: "big", uids: ["sb"] }, ctx()), /51 blocks/);
  await assert.rejects(tool("delete_items").handler({ board: "b1", uids: ["pin"] }, ctx()), /pinned/);
  await assert.rejects(tool("delete_items").handler({ board: "b1", uids: ["ghost"] }, ctx()), /ghost/);
  await sleep(5);
  assert.equal(seen.length, 0);
});

test("W1-E restore payload checks: shape, board, cap and duplicate uids", () => {
  assert.throws(() => checkRestorePayload(null, "b1"), /restore object/);
  assert.throws(() => checkRestorePayload({ board: "b2", blocks: [{ uid: "a", parent: "b1" }] }, "b1"), /another board/);
  assert.throws(() => checkRestorePayload({ blocks: [] }, "b1"), /Nothing to restore/);
  assert.throws(() => checkRestorePayload({ blocks: [{ uid: "a b", parent: "b1" }] }, "b1"), /valid uid/);
  assert.throws(() => checkRestorePayload({ blocks: [{ uid: "a" }] }, "b1"), /valid parent/);
  assert.throws(() => checkRestorePayload({ blocks: [{ uid: "a", parent: "b1", children: [{ uid: "a" }] }] }, "b1"), /twice/);
  const many = { blocks: Array.from({ length: 46 }, (_, i) => ({ uid: `u${i}`, parent: "b1" })) };
  assert.throws(() => checkRestorePayload(many, "b1"), /46 blocks/);
  assert.equal(checkRestorePayload({ board: "((b1))", blocks: [{ uid: "a", parent: "b1", children: [{ uid: "b" }] }] }, "b1").count, 2);
});

test("W1-E read_pdf_highlights: every PDF card with its highlights, notes and whether each is on the board", async () => {
  const hl = (uid, string, page, children = []) => ({ uid, string, props: { "pdf-highlight": { position: { boundingRect: { pageNumber: page } } } }, children });
  const calls = [];
  const hostStub = {
    blockString: () => "",
    pdfCover: (source, opts) => { calls.push(["cover", source, opts]); return Object.assign({ pageUid: "pdfpage" }, {}); },
    pdfHighlightTree: (pageUid) => {
      calls.push(["tree", pageUid]);
      return [hl("h1", "First quote #h/yellow", 2, [{ uid: "n1", string: "my note", props: {}, children: [] }]), hl("h2", "Second #h/red", 5)];
    },
  };
  const { fake, tool, seen } = setup({ host: hostStub });
  fake.seedBoard({
    uid: "pb", props: { plexus: { v: 2 } },
    children: [
      { uid: "pdf1", string: "{{[[pdf]]: https://example.com/paper.pdf}}", props: { plexus: { x: 0, y: 0 } } },
      { uid: "ref1", string: "((h1))", props: { plexus: { x: 500, y: 0 } } },
    ],
  });
  fake.seedBlock?.({ uid: "h1", string: "First quote #h/yellow" });
  seen.length = 0;
  const out = await tool("read_pdf_highlights").handler({ board: "pb" });
  assert.equal(out.count, 2);
  assert.equal(out.pdfs.length, 1);
  const pdf = out.pdfs[0];
  assert.equal(pdf.card, "pdf1");
  assert.equal(pdf.url, "https://example.com/paper.pdf");
  assert.equal(pdf.pageUid, "pdfpage");
  assert.ok(pdf.title);
  const [a, b] = pdf.highlights;
  assert.deepEqual([a.uid, a.page, a.color, a.text, a.notes], ["h1", 2, "yellow", "First quote", ["my note"]]);
  assert.equal(a.placed, true);
  assert.deepEqual([b.uid, b.page, b.color, b.placed], ["h2", 5, "red", false]);
  assert.equal(seen.length, 0, "read only");
  assert.deepEqual(calls.find((c) => c[0] === "cover")[2], { fresh: true });
  // A board with no PDF card reads nothing from the host.
  calls.length = 0;
  const none = await tool("read_pdf_highlights").handler({ board: "b1" });
  assert.deepEqual(none.pdfs, []);
  assert.equal(calls.length, 0);
});

test("W1-E read_pdf_highlights stops at 500 highlights", async () => {
  const rows = Array.from({ length: 600 }, (_, i) => ({ uid: `h${i}`, string: `q${i}`, props: { "pdf-highlight": {} }, children: [] }));
  const { fake, tool } = setup({ host: { pdfCover: () => ({ pageUid: "pp" }), pdfHighlightTree: () => rows } });
  fake.seedBoard({ uid: "pb", props: { plexus: { v: 2 } }, children: [{ uid: "pdf1", string: "{{[[pdf]]: https://example.com/x.pdf}}", props: { plexus: { x: 0, y: 0 } } }] });
  const out = await tool("read_pdf_highlights").handler({ board: "pb" });
  assert.equal(out.count, 500);
  assert.equal(out.truncated, true);
});
