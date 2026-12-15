// Poster P2 item 2: making a clipping from the reader, resizing it, and switching a highlight card.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { handleParseDrop } from "../src/model/drop.js";
import { reshapedCardSize } from "../src/model/clipping.js";
import { parseRegion } from "../src/model/regions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

function setup(cards = []) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: cards });
  fake.seedPage({ uid: "page1", title: "Lab", children: [{ uid: "pdf1", string: "{{[[pdf]]: http://x/y.pdf}}" }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}
const pin = { pdfUid: "pdf1", page: 6, frac: [0.1, 0.2, 0.3, 0.1], caption: "Osmotic water flow" };
const pageSize = { w: 600, h: 800 };
const pinsOf = (fake) => {
  const box = fake.children("pdf1").find((id) => fake.block(id).string === "{{[[plexus-pins]]}}");
  return box ? fake.children(box) : [];
};

test("a clipping is a new pin and a card that refers to it, in one undo", async () => {
  const { fake, host, session } = setup();
  const made = await session.makeClipping({ pin, pageSize, x: 40, y: 60 });
  assert.equal(made.ok, true);
  const [pinUid] = pinsOf(fake);
  assert.equal(made.pinUid, pinUid);
  assert.equal(fake.block(made.uid).string, `((${pinUid}))`);
  assert.equal(parseRegion(fake.block(pinUid).string).pg, 6);
  const layout = fake.props(made.uid).plexus;
  assert.equal(layout.x, 40);
  assert.equal(layout.y, 60);
  assert.ok(layout.w > 0 && layout.h > 0);
  assert.equal(host.stats.lastAction.writes, 3);
});

test("reshaping writes the pin's rectangle and the card's size together", async () => {
  const { fake, host, session } = setup();
  const made = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  await session.reshapeClipping({ cardUid: made.uid, pinUid: made.pinUid, frac: [0.1, 0.2, 0.3, 0.2], w: 360, h: 300 });
  const region = parseRegion(fake.block(made.pinUid).string);
  assert.deepEqual(region.f, [0.1, 0.2, 0.3, 0.2]);
  assert.equal(region.pg, 6);
  assert.equal(region.caption, "Osmotic water flow");
  assert.equal(fake.props(made.uid).plexus.h, 300);
  assert.equal(host.stats.lastAction.writes, 2);
  assert.deepEqual(reshapedCardSize({ w: 360, h: 200 }, { w: 344, h: 100 }, [0, 0, 0.5, 0.1], [0, 0, 0.5, 0.2]), { w: 360, h: 300 });
});

test("a highlight card becomes a clipping and goes back", async () => {
  const { fake, session } = setup([{ uid: "hlcard", string: "((hl0000001))", props: { plexus: { x: 0, y: 0, w: 280, h: 120 } } }]);
  const res = await session.showAsClipping("hlcard", { hlUid: "hl0000001", pin });
  assert.equal(res.ok, true);
  assert.equal(fake.block("hlcard").string, `((${res.pinUid}))`);
  assert.equal(fake.props("hlcard").plexus.clipOf, "hl0000001");
  assert.equal(session.clipOfCard("hlcard"), "hl0000001");
  await session.showAsHighlight("hlcard");
  assert.equal(fake.block("hlcard").string, "((hl0000001))");
  assert.equal("clipOf" in fake.props("hlcard").plexus, false);
});

test("the card menu offers both switches", () => {
  const ids = (ctx) => flattenMenu(buildMenu("card", ctx)).map((row) => row.id);
  assert.ok(ids({ isHighlight: true }).includes("show-clipping"));
  assert.ok(!ids({ isHighlight: true }).includes("show-highlight"));
  assert.ok(ids({ clipOf: "hl1" }).includes("show-highlight"));
});

test("a selection drag drops a clipping; Alt keeps the quote card", async () => {
  const calls = [];
  const session = {
    makeClipping: async (info) => { calls.push(["clip", info]); return { ok: true, uid: "new1" }; },
    insertParsedCard: async (info) => { calls.push(["card", info]); return { ok: true, uid: "new2" }; },
  };
  const clip = { pin, pageSize };
  const a = await handleParseDrop({ payload: { kind: "text", text: "Osmotic", page: 6, clip }, session, point: { x: 5, y: 7 } });
  assert.deepEqual(a.uids, ["new1"]);
  assert.deepEqual(calls[0], ["clip", { pin, pageSize, x: 5, y: 7 }]);
  const b = await handleParseDrop({ payload: { kind: "text", text: "Osmotic", page: 6, quote: true, clip }, session, point: { x: 5, y: 7 } });
  assert.deepEqual(b.uids, ["new2"]);
});

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test("Clip to board in the reader sends the paragraph around the selection", () => {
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
    const pane = createReadPane({
      doc,
      root,
      onClip: (spec) => clips.push(spec),
      host: {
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
    assert.equal(clips.length, 1);
    assert.equal(clips[0].pin.pdfUid, "pdf1");
    assert.equal(clips[0].pin.page, 4);
    assert.equal(clips[0].pin.caption, "Osmotic");
    assert.deepEqual(clips[0].pageSize, { w: 600, h: 800 });
    assert.ok(clips[0].pin.frac[0] < 0.11 && clips[0].pin.frac[2] > 0.45);
    pane.dispose();
  } finally {
    restore();
  }
});
