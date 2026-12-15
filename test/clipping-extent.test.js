// Poster C2-2: "Set highlight to this extent" rewrites the clipping's highlight to cover the clipping rectangle.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import * as clipping from "../src/model/clipping.js";
import { handleParseDrop } from "../src/model/drop.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const oldPosition = { boundingRect: { x1: 60, y1: 160, x2: 120, y2: 180, width: 600, height: 800, pageNumber: 6 }, rects: [{ x1: 60, y1: 160, x2: 120, y2: 180, width: 600, height: 800, pageNumber: 6 }], pageNumber: 6 };
const record = () => ({ "pdf-highlight": { type: "text", id: "hl0000001", content: { text: "Osmotic" }, position: structuredClone(oldPosition) }, "pdf-content-hash": "abc" });
const pin = { pdfUid: "pdf1", page: 6, frac: [0.1, 0.2, 0.3, 0.1], caption: "Osmotic water flow" };
const pageSize = { w: 600, h: 800 };

function setup() {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  fake.seedPage({ uid: "page1", title: "Lab", children: [{ uid: "pdf1", string: "{{[[pdf]]: http://x/y.pdf}}" }, { uid: "hl0000001", string: "Osmotic #h/yellow", props: record() }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}

test("the highlight covers the clipping rectangle in Roam's position shape, and undo puts it back", async () => {
  const { fake, host, session } = setup();
  const made = await session.makeClipping({ pin, pageSize, x: 0, y: 0, hlUid: "hl0000001" });
  assert.equal(session.clipOfCard(made.uid), "hl0000001");
  const res = await session.setHighlightExtent(made.uid);
  assert.equal(res.ok, true);
  assert.equal(res.writes, 1);
  const rec = host.pullProps("hl0000001")["pdf-highlight"];
  const rect = { x1: 60, y1: 160, x2: 240, y2: 240, width: 600, height: 800, pageNumber: 6 };
  assert.deepEqual(rec.position, { boundingRect: rect, rects: [rect], pageNumber: 6 });
  assert.equal(rec.content.text, "Osmotic");
  assert.equal(host.pullProps("hl0000001")["pdf-content-hash"], "abc");
  await session.undo();
  assert.deepEqual(host.pullProps("hl0000001")["pdf-highlight"].position, oldPosition);
  assert.ok(fake.block("hl0000001"));
});

test("a clipping with no highlight, or a highlight on another page, writes nothing", async () => {
  const { host, session } = setup();
  const plain = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  assert.equal((await session.setHighlightExtent(plain.uid)).ok, false);
  const other = await session.makeClipping({ pin: { ...pin, page: 7 }, pageSize, x: 0, y: 400, hlUid: "hl0000001" });
  assert.equal((await session.setHighlightExtent(other.uid)).ok, false);
  assert.deepEqual(host.pullProps("hl0000001")["pdf-highlight"].position, oldPosition);
});

test("the menu row shows only for a clipping whose highlight has a position on that page", () => {
  const ids = (ctx) => flattenMenu(buildMenu("card", ctx)).map((row) => row.id);
  assert.ok(ids({ clipOf: "hl1", canSetExtent: true }).includes("set-highlight-extent"));
  assert.ok(!ids({ clipOf: "hl1" }).includes("set-highlight-extent"));
  assert.ok(!ids({ isHighlight: true }).includes("set-highlight-extent"));
  const string = "{{[[plexus-pin]]: d=pdf1 pg=6 f=0.1,0.2,0.3,0.1}} c";
  assert.equal(clipping.canSetExtent(string, record()), true);
  assert.equal(clipping.canSetExtent(string, {}), false);
  assert.equal(clipping.canSetExtent(string.replace("pg=6", "pg=2"), record()), false);
  assert.equal(clipping.canSetExtent("plain text", record()), false);
});

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test("a selection over a highlight is clipped with that highlight, and a drag carries it", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    let leaf = null;
    let span = null;
    const clips = [];
    // The highlight sits at x 60..180, y 160..180 on a 600 x 800 page; the selection covers the same words.
    const tree = [{ uid: "hl0000001", string: "Osmotic #h/yellow", children: [], props: { "pdf-highlight": { position: { boundingRect: { x1: 60, y1: 160, x2: 180, y2: 180, width: 600, height: 800, pageNumber: 4 }, rects: [], pageNumber: 4 } } } }];
    const pane = createReadPane({
      doc,
      root,
      onClip: (spec) => clips.push(spec),
      host: {
        pdfHighlightTree: () => tree,
        renderBlock(node) {
          const wrap = doc.createElement("div");
          wrap.className = "rm-pdf-container";
          leaf = doc.createElement("div");
          leaf.className = "page";
          leaf.setAttribute("data-page-number", "4");
          const layer = doc.createElement("div");
          layer.className = "textLayer";
          layer.getBoundingClientRect = () => box(100, 100, 600, 800);
          span = doc.createElement("span");
          span.textContent = "Osmotic water flow";
          span.getBoundingClientRect = () => box(160, 260, 300, 16);
          layer.append(span);
          leaf.append(layer);
          wrap.append(leaf);
          node.append(wrap);
        },
      },
    });
    pane.open({ blockUid: "pdf1", cardUid: "card", title: "Paper", pageUid: "page" });
    const range = { getClientRects: () => [box(160, 260, 120, 16)], getBoundingClientRect: () => box(160, 260, 120, 16) };
    doc.getSelection = () => ({ isCollapsed: false, rangeCount: 1, toString: () => "Osmotic", anchorNode: span, focusNode: span, getRangeAt: () => range, removeAllRanges() {} });
    stub.dispatch(leaf.parentElement.parentElement, "mouseup", {});
    stub.flushTimers();
    root.querySelector('[data-act="clip"]').click();
    assert.equal(clips[0].hlUid, "hl0000001");
    pane.dispose();
  } finally {
    restore();
  }
  const calls = [];
  const session = { makeClipping: async (info) => { calls.push(info); return { ok: true, uid: "new1" }; } };
  await handleParseDrop({ payload: { kind: "text", text: "Osmotic", page: 4, clip: { pin, pageSize, hlUid: "hl0000001" } }, session, point: { x: 1, y: 2 } });
  assert.equal(calls[0].hlUid, "hl0000001");
});
