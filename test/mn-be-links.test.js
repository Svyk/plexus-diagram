// Margin notes round, unit BE item 2: links stored in the graph as attributes land on the highlight they name, also when
// that highlight is on the board only as a mark inside a clipping.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { coveredBy, reduceLinks } from "../src/model/links.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

test("reduceLinks: a ref to a highlight shown only as marks lands on each mark, keyed by it; a card for it wins", () => {
  const eidToItems = new Map([[1, ["note"]], [2, ["clipA"]]]);
  const eidToMarks = new Map([[10, [{ item: "clipA", block: "hl1" }]], [11, [{ item: "clipA", block: "hl2" }, { item: "clipB", block: "hl2" }]]]);
  const links = reduceLinks([
    [1, 10, "s1", "contradicts:: ((hl1))"],
    [1, 11, "s2", "supports:: ((hl2))"],
    [1, 2, "s3", "see ((pin))"],
  ], { eidToItems, eidToMarks });
  const byKey = new Map(links.map((l) => [l.key, l]));
  assert.deepEqual([...byKey.keys()].sort(), ["note->clipA", "note->clipA#hl1", "note->clipA#hl2", "note->clipB#hl2"]);
  assert.equal(byKey.get("note->clipA#hl1").toBlock, "hl1");
  assert.deepEqual(byKey.get("note->clipA#hl1").labels, ["contradicts"]);
  assert.equal(byKey.get("note->clipA#hl1").kind, "attr");
  assert.equal(byKey.get("note->clipA").toBlock, undefined);
  // the highlight has its own card: the card wins, marks are not used
  const withCard = reduceLinks([[1, 10, "s1", "contradicts:: ((hl1))"]], { eidToItems: new Map([[1, ["note"]], [10, ["hlcard"]]]), eidToMarks });
  assert.deepEqual(withCard.map((l) => [l.key, l.toBlock]), [["note->hlcard", undefined]]);
});

test("coveredBy: an edge onto the same mark hides the mark link; an edge to the whole clipping does not", () => {
  const links = [
    { key: "note->clipA#hl1", from: "note", to: "clipA", toBlock: "hl1" },
    { key: "note->clipA#hl2", from: "note", to: "clipA", toBlock: "hl2" },
    { key: "note->clipA", from: "note", to: "clipA" },
  ];
  const board = { edges: new Map([["e1", { from: "note", to: "clipA", toBlock: "hl1" }], ["e2", { from: "clipA", to: "note", fromBlock: "hl2" }]]) };
  const res = coveredBy(links, board);
  assert.deepEqual(res.visible.map((l) => l.key), []);
  assert.deepEqual([...res.coveredEdges].sort(), ["e1", "e2"]);
  const plain = coveredBy(links, { edges: new Map([["e3", { from: "note", to: "clipA" }]]) });
  assert.deepEqual(plain.visible.map((l) => l.key), ["note->clipA#hl1", "note->clipA#hl2"]);
});

function open({ withHlCard = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Essay on tea", uid: "teapage01", children: [
    { uid: "note00001", string: "Their second argument assumes what it sets out to prove", children: [
      { uid: "attr00001", string: "contradicts:: ((hl0000001))" },
      { uid: "attr00002", string: "supports:: ((hl0000002))" },
    ] },
  ] });
  fake.seedPage({ title: "tea.pdf", uid: "pdfpage01", children: [
    { uid: "hl0000001", string: "steeping time #h/yellow" },
    { uid: "hl0000002", string: "water temperature #h/yellow" },
    { uid: "pin000001", string: "{{[[plexus-pin]]: d=pdfblock1 pg=2 f=0.05,0.1,0.4,0.1}}" },
  ] });
  const children = [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "clipcard1", string: "((pin000001))", props: { plexus: { x: 400, y: 0, w: 360, h: 200 } } },
  ];
  if (withHlCard) children.push({ uid: "hlcard001", string: "((hl0000001))", props: { plexus: { x: 0, y: 300, w: 200, h: 100 } } });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children });
  const eid = (uid) => host.resolveEid({ uid });
  fake.setQ(() => [
    [eid("note00001"), eid("hl0000001"), "attr00001", "contradicts:: ((hl0000001))"],
    [eid("note00001"), eid("hl0000002"), "attr00002", "supports:: ((hl0000002))"],
  ]);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, host, session };
}

const settle = async (session) => {
  for (let i = 0; i < 5; i += 1) {
    await session.linksPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

test("session: two links from one note into two marks of one clipping are two arrows that keep their mark", async () => {
  const { session } = open();
  await settle(session);
  assert.equal(session.links.length, 0, "with no mark index the highlights are not on the board");
  const marks = new Map([["hl0000001", ["clipcard1"]], ["hl0000002", ["clipcard1"]]]);
  assert.equal(session.setLinkMarks(marks), true);
  assert.equal(session.setLinkMarks(new Map(marks)), false, "the same index does nothing");
  await settle(session);
  const got = session.links.map((l) => [l.key, l.toBlock, l.labels[0]]).sort();
  assert.deepEqual(got, [
    ["notecard1->clipcard1#hl0000001", "hl0000001", "contradicts"],
    ["notecard1->clipcard1#hl0000002", "hl0000002", "supports"],
  ]);
});

test("session: a highlight with its own card takes its link; the other still lands on its mark", async () => {
  const { session } = open({ withHlCard: true });
  session.setLinkMarks(new Map([["hl0000001", ["clipcard1"]], ["hl0000002", ["clipcard1"]]]));
  await settle(session);
  const got = session.links.map((l) => [l.key, l.toBlock ?? null]).sort();
  assert.deepEqual(got, [
    ["notecard1->clipcard1#hl0000002", "hl0000002"],
    ["notecard1->hlcard001", null],
  ]);
});

test("edge layer: a derived link into a mark ends on the mark, and moves when the mark is measured again", async () => {
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const { createEdgeLayer } = await import("../src/view/edges.js");
  const { buildBoard, worldRects } = await import("../src/model/board.js");
  const { pointInside, regionBox } = await import("../src/model/endpoints.js");
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    const labels = doc.createElement("div");
    const over = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    doc.body.append(svg, labels, over);
    const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: over });
    const plx = (o) => ({ ":plexus": o });
    const card = (uid, x) => ({ ":block/uid": uid, ":block/string": `((${uid}x))`, ":block/order": 0, ":block/props": plx({ ":x": x, ":y": 0, ":w": 200, ":h": 160 }), ":block/children": [] });
    const board = buildBoard({ ":block/uid": "b1", ":block/string": "{{[[diagram]]:T}}", ":block/props": plx({ ":v": 2 }), ":block/children": [card("note1", 0), card("clip1", 400)] });
    const rects = worldRects(board);
    const link = { key: "note1->clip1#hl1", from: "note1", to: "clip1", toBlock: "hl1", kind: "attr", labels: ["contradicts"], color: "gray" };
    layer.render({ board, rects, links: [link], zoom: 1 });
    const before = layer.linkGeometryOf(link.key);
    assert.equal(before.end.x, 400, "unmeasured: the card edge");
    const frac = { rx: 0.5, ry: 0.5, rw: 0.25, rh: 0.1 };
    const changed = layer.setLinkMeasures(new Map([[link.key, { to: { region: true, mark: true, frac, image: { x: 0, y: 40, w: 200, h: 100 } } }]]));
    assert.deepEqual([...changed], [link.key]);
    const geo = layer.linkGeometryOf(link.key);
    const box = regionBox({ x: 400, y: 40, w: 200, h: 100 }, frac);
    assert.ok(pointInside(geo.end, box), `the head sits on the mark: ${JSON.stringify(geo.end)}`);
    assert.equal(layer.setLinkMeasures(new Map([[link.key, { to: { region: true, mark: true, frac, image: { x: 0, y: 40, w: 200, h: 100 } } }]])).size, 0, "same measure: nothing to place");
    layer.setLinkMeasures(new Map());
    assert.equal(layer.linkGeometryOf(link.key).end.x, 400, "the mark gone: back to the card edge");
  } finally { restore(); }
});
