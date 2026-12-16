// Margin notes round, unit BE item 5: arrow ends on highlights cost nothing on a board with no clippings, and a board
// with 20 clippings and 200 marks resolves its mark ends in under 4 ms per settle.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { reduceLinks } from "../src/model/links.js";
import { clipMarkMeasure, markIndexKey, markIndexOf } from "../src/model/mark-ends.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createEdgeLayer } from "../src/view/edges.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const CI = process.env.CI ? 2 : 1;

test("400-item board, no clippings: an empty mark index changes nothing and asks Roam nothing", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const kids = [];
  for (let i = 0; i < 400; i += 1) kids.push({ uid: `card${String(i).padStart(5, "0")}`, string: `a note on bridges ${i}`, props: { plexus: { x: (i % 20) * 240, y: Math.floor(i / 20) * 140, w: 200, h: 100 } } });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: kids });
  let queries = 0;
  fake.setQ(() => { queries += 1; return []; });
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  for (let i = 0; i < 5; i += 1) { await session.linksPromise; await new Promise((r) => setTimeout(r, 0)); }
  const before = queries;
  const links = session.links;
  assert.equal(session.setLinkMarks(new Map()), false);
  await session.linksPromise;
  assert.equal(queries, before, "no Roam query");
  assert.equal(session.links, links, "the same links object");
});

test("400 items, 400 link rows, no marks: reduceLinks does no mark work", () => {
  const eidToItems = new Map();
  const rows = [];
  for (let i = 0; i < 400; i += 1) {
    eidToItems.set(i + 1, [`card${i}`]);
    rows.push([i + 1, ((i + 1) % 400) + 1, `s${i}`, `next:: ((b${i}))`]);
  }
  const plain = reduceLinks(rows, { eidToItems });
  const best = [];
  for (let run = 0; run < 5; run += 1) {
    const sw = stopwatch();
    const withNull = reduceLinks(rows, { eidToItems, eidToMarks: null });
    best.push(sw());
    assert.deepEqual(withNull.map((l) => l.key), plain.map((l) => l.key));
  }
  assert.ok(plain.every((l) => l.toBlock === undefined));
  const ms = Math.min(...best);
  assert.ok(ms < 20 * CI, `${ms.toFixed(2)} ms`);
});

test("20 clippings, 200 marks: resolving the mark ends takes under 4 ms per settle", () => {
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
    const card = (uid, x, y, order) => ({ ":block/uid": uid, ":block/string": `((${uid}x))`, ":block/order": order, ":block/props": plx({ ":x": x, ":y": y, ":w": 360, ":h": 240 }), ":block/children": [] });
    const children = [card("note0", -600, 0, 0)];
    for (let c = 0; c < 20; c += 1) children.push(card(`clip${c}`, (c % 5) * 400, Math.floor(c / 5) * 300, c + 1));
    const board = buildBoard({ ":block/uid": "b1", ":block/string": "{{[[diagram]]:T}}", ":block/props": plx({ ":v": 2 }), ":block/children": children });
    const rects = worldRects(board);
    const links = [];
    const entries = [];
    for (let c = 0; c < 20; c += 1) {
      const uids = [];
      for (let m = 0; m < 10; m += 1) {
        const hl = `hl${c}x${m}`;
        uids.push(hl);
        links.push({ key: `note0->clip${c}#${hl}`, from: "note0", to: `clip${c}`, toBlock: hl, kind: "attr", labels: ["about"], color: "gray" });
      }
      entries.push({ cardUid: `clip${c}`, uids });
    }
    layer.render({ board, rects, links, zoom: 1 });
    const settle = () => {
      const index = markIndexOf(entries);
      markIndexKey(index);
      const next = new Map();
      for (const l of links) {
        const c = Number(l.to.slice(4));
        const m = Number(l.toBlock.split("x")[1]);
        const cx = (c % 5) * 400;
        const cy = Math.floor(c / 5) * 300;
        const x = clipMarkMeasure({
          card: { x: cx, y: cy, w: 360, h: 240 },
          face: { x: cx, y: cy + 40, w: 360, h: 200 },
          clipTo: { x: cx, y: cy + 40, w: 360, h: 200 },
          marks: [{ x: cx + 20, y: cy + 50 + m * 18, w: 200, h: 14 }],
          zoom: 1,
        });
        if (x) next.set(l.key, { to: x });
      }
      return layer.setLinkMeasures(next);
    };
    const first = settle();
    assert.equal(first.size, 200, "first settle places every mark end");
    const times = [];
    for (let run = 0; run < 7; run += 1) {
      const sw = stopwatch();
      const changed = settle();
      times.push(sw());
      assert.equal(changed.size, 0, "a still board re-places nothing");
    }
    const ms = Math.min(...times);
    console.log(`20 clippings, 200 mark ends, per settle: ${ms.toFixed(2)} ms`);
    assert.ok(ms < 4 * CI, `${ms.toFixed(2)} ms`);
  } finally { restore(); }
});
