// LIVE-B (live, 2026-12-15): renaming a graph-link arrow in the board's label editor (double-click the arrow) saves
// through commitWhy. It must move the graph value like updateEdge does, in one undo step, and refuse a label that
// cannot name an attribute with a toast, writing nothing.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createEdgeLayer } from "../src/view/edges.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

function open() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Note on bridges", uid: "brpage001", children: [
    { uid: "note00001", string: "A note on bridges" },
  ] });
  fake.seedPage({ title: "bridges.pdf", uid: "pdfpage01", children: [
    { uid: "hl0000001", string: "A stone arch carries its load #h/yellow" },
    { uid: "hl0000002", string: "The keystone locks the arch #h/yellow" },
  ] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "hlcard001", string: "((hl0000001))", props: { plexus: { x: 400, y: 0, w: 200, h: 100 } } },
    { uid: "hlcard002", string: "((hl0000002))", props: { plexus: { x: 400, y: 300, w: 200, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, session };
}

const attrKids = (fake) => fake.children("note00001").map((u) => fake.block(u).string);

test("commitWhy label on a graph arrow moves the value to the new attribute; one undo puts both back", async () => {
  const { fake, session } = open();
  const e1 = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  await session.addEdge({ from: "notecard1", to: "hlcard002", graphLink: true });
  assert.deepEqual(attrKids(fake), ["about:: ((hl0000001)) ((hl0000002))"]);
  await session.commitWhy(e1, { label: "supports", why: "" });
  assert.equal(session.board.edges.get(e1).label, "supports");
  assert.deepEqual(attrKids(fake), ["about:: ((hl0000002))", "supports:: ((hl0000001))"], "the arrow and the graph say the same thing");
  assert.equal(fake.block("note00001").string, "A note on bridges", "the note's own text is untouched");
  await session.undo();
  assert.equal(session.board.edges.get(e1).label || "", "");
  assert.deepEqual(attrKids(fake), ["about:: ((hl0000001)) ((hl0000002))"], "one undo step");
});

test("commitWhy refuses quote, a:b and BT_attrDue on a graph arrow: toast, old label kept, nothing written", async () => {
  const { fake, session } = open();
  const toasts = [];
  session.on?.("toast", (t) => toasts.push(t?.message || ""));
  const e1 = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  await session.commitWhy(e1, { label: "supports", why: "" });
  const edgeString = fake.block(e1).string;
  for (const bad of ["quote", "a:b", "BT_attrDue"]) {
    const before = toasts.length;
    const res = await session.commitWhy(e1, { label: bad, why: "" });
    assert.equal(res?.refused, true, `${bad}: the editor is told the save was refused`);
    assert.equal(session.board.edges.get(e1).label, "supports", bad);
    assert.equal(fake.block(e1).string, edgeString, `${bad}: the edge block is unchanged`);
    assert.deepEqual(attrKids(fake), ["supports:: ((hl0000001))"], `${bad}: the graph is unchanged`);
    assert.equal(toasts.length, before + 1, `${bad}: one toast`);
    assert.match(toasts.at(-1), /label stays|cannot/, bad);
  }
});

test("commitWhy on a plain arrow (no graph link) still saves any label", async () => {
  const { fake, session } = open();
  const e1 = await session.addEdge({ from: "notecard1", to: "hlcard001" });
  await session.commitWhy(e1, { label: "quote", why: "" });
  assert.equal(session.board.edges.get(e1).label, "quote");
  assert.deepEqual(attrKids(fake), []);
});

test("the label pill shows the stored label again after a refused save (live: it kept the typed BT_attrDue)", async (t) => {
  const stub = createDomStub();
  t.after(stub.install());
  const doc = stub.document;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const labels = doc.createElement("div");
  doc.body.append(svg, labels);
  const plx = (o) => ({ plexus: o });
  const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });
  const board = buildBoard(raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("c1", "[[A]]", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("c2", "[[B]]", plx({ x: 500, y: 0, w: 200, h: 100 }), [], 1),
    raw("ec", "Connections", plx({ type: "edges" }), [raw("e12", "((c1)) → supports → ((c2))", plx({ type: "edge", from: "c1", to: "c2" }))], 2),
  ]));
  const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: svg });
  layer.render({ board, rects: worldRects(board), zoom: 1 });
  const label = layer.labelEl("e12");
  const shown = label.textContent;
  layer.editLabel("e12", { text: "supports", onCommit: () => Promise.resolve({ ok: false, refused: true }) });
  label.textContent = "BT_attrDue";
  stub.dispatch(label, "keydown", { key: "Enter" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(label.textContent, shown, "the pill matches the stored label");
  layer.editLabel("e12", { text: "supports", onCommit: () => Promise.resolve(undefined) });
  label.textContent = "carries";
  stub.dispatch(label, "keydown", { key: "Enter" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(label.textContent, "carries", "a save that went through keeps the typed text until the repaint");
});
