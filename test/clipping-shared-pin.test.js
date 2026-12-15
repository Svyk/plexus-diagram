// Poster round F1: a clipping never reuses an old {{[[plexus-region]]}} pin it cannot draw (CH-2), and reshaping one
// clipping leaves a pin that other blocks refer to as it is: the card gets a pin of its own (CH-3).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { clippingOfString, PIN_REFS_PULL } from "../src/model/clipping.js";
import { parseRegion } from "../src/model/regions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const pin = { pdfUid: "pdf1", page: 6, frac: [0.1, 0.2, 0.3, 0.1], caption: "Osmotic water flow" };
const pageSize = { w: 600, h: 800 };

function setup({ legacy = false } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "hlcard", string: "((hl0000001))", props: { plexus: { x: 0, y: 400, w: 280, h: 120 } } }] });
  const old = legacy ? [{ uid: "oldbox", string: "{{[[plexus-regions]]}}", open: false, children: [{ uid: "oldpin", string: "{{[[plexus-region]]: k=pdf d=pdf1 pg=6 f=0.1,0.2,0.3,0.1}} Osmotic water flow" }] }] : [];
  fake.seedPage({ uid: "page1", title: "Lab", children: [{ uid: "pdf1", string: "{{[[pdf]]: http://x/y.pdf}}", children: old }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}

test("CH-2: a clipping over an old-format pin gets a pin it can draw", async () => {
  const { fake, session } = setup({ legacy: true });
  const made = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  assert.equal(made.ok, true);
  assert.notEqual(made.pinUid, "oldpin");
  assert.ok(clippingOfString(fake.block(made.pinUid).string), "the card's pin is a clipping");
  assert.equal(fake.block(made.uid).string, `((${made.pinUid}))`);
  const shown = await session.showAsClipping("hlcard", { hlUid: "hl0000001", pin });
  assert.notEqual(shown.pinUid, "oldpin");
  assert.ok(clippingOfString(fake.block(shown.pinUid).string));
  assert.equal(fake.block("oldpin").string, "{{[[plexus-region]]: k=pdf d=pdf1 pg=6 f=0.1,0.2,0.3,0.1}} Osmotic water flow", "the old pin is untouched");
});

test("CH-3: reshaping one of two clippings that share a pin gives that card its own pin; the shared one stays", async () => {
  const { fake, host, session } = setup();
  const a = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  const b = await session.makeClipping({ pin, pageSize, x: 400, y: 0 });
  assert.equal(a.pinUid, b.pinUid, "the same paragraph clipped twice shares one pin");
  const shared = fake.block(a.pinUid).string;
  const res = await session.reshapeClipping({ cardUid: a.uid, pinUid: a.pinUid, frac: [0.1, 0.2, 0.3, 0.25], w: 360, h: 300 });
  assert.equal(res.ok, true);
  assert.equal(fake.block(a.pinUid).string, shared, "the shared pin is not rewritten");
  assert.equal(fake.block(b.uid).string, `((${a.pinUid}))`, "the other clipping still shows it");
  assert.notEqual(res.pinUid, a.pinUid);
  assert.equal(fake.block(a.uid).string, `((${res.pinUid}))`);
  assert.deepEqual(parseRegion(fake.block(res.pinUid).string).f, [0.1, 0.2, 0.3, 0.25]);
  assert.equal(fake.props(a.uid).plexus.h, 300);
  assert.equal(host.stats.lastAction.writes, 3, "the new pin, the card's ref and its size: one undo step");
  // Now the card's own pin: a reshape rewrites it in place.
  await session.reshapeClipping({ cardUid: a.uid, pinUid: res.pinUid, frac: [0.1, 0.2, 0.3, 0.3], w: 360, h: 360 });
  assert.deepEqual(parseRegion(fake.block(res.pinUid).string).f, [0.1, 0.2, 0.3, 0.3]);
  assert.equal(fake.block(a.pinUid).string, shared);
});

test("CH-3: the read of who refers to a pin is bounded", () => {
  assert.match(PIN_REFS_PULL, /\(limit :block\/_refs 3\)/);
});

// Live 2026-12-15 (2h): the board pull keeps each ref node with a bare {:db/id} reverse-ref list (the watch pattern).
// The pin read must not be answered from that cached node, or every pin looks shared and every reshape forks it.
function setupCachedRefs() {
  const fake = createFakeRoam();
  const roamPull = fake.api.data.pull;
  fake.api.data.pull = (pattern, entity) => {
    const out = roamPull(pattern, entity);
    const text = String(pattern);
    if (!out || text === PIN_REFS_PULL || !text.includes(":block/refs")) return out;
    const addRefs = (node) => {
      if (!node || typeof node !== "object") return;
      const m = /^\(\(([\w-]{9})\)\)$/.exec(String(node[":block/string"] ?? ""));
      if (m && fake.has(m[1])) node[":block/refs"] = [{ ...fake.pull(m[1]), ":block/_refs": [{ ":db/id": 1 }] }];
      for (const kid of node[":block/children"] || []) addRefs(kid);
    };
    addRefs(out);
    return out;
  };
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  fake.seedPage({ uid: "page1", title: "Lab", children: [{ uid: "pdf1", string: "{{[[pdf]]: http://x/y.pdf}}" }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  return { fake, host, session };
}

test("CH-3: a clipping whose pin only it uses reshapes in place, even after the board pull cached the pin", async () => {
  const { fake, host, session } = setupCachedRefs();
  const a = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  assert.equal(a.ok, true);
  host.pullBoard("b1");
  const kids = fake.children("pdf1").length;
  const res = await session.reshapeClipping({ cardUid: a.uid, pinUid: a.pinUid, frac: [0.1, 0.2, 0.3, 0.25], w: 360, h: 300 });
  assert.notEqual(res?.ok, false);
  assert.equal(fake.block(a.uid).string, `((${a.pinUid}))`, "the card keeps its pin");
  assert.deepEqual(parseRegion(fake.block(a.pinUid).string).f, [0.1, 0.2, 0.3, 0.25], "the pin is rewritten in place");
  assert.equal(fake.children("pdf1").length, kids, "no new block under the PDF");
});

test("CH-3: two clippings on one pin still fork after the board pull cached the pin", async () => {
  const { fake, host, session } = setupCachedRefs();
  const a = await session.makeClipping({ pin, pageSize, x: 0, y: 0 });
  const b = await session.makeClipping({ pin, pageSize, x: 400, y: 0 });
  assert.equal(a.pinUid, b.pinUid);
  host.pullBoard("b1");
  const shared = fake.block(a.pinUid).string;
  const res = await session.reshapeClipping({ cardUid: a.uid, pinUid: a.pinUid, frac: [0.1, 0.2, 0.3, 0.25], w: 360, h: 300 });
  assert.equal(res.ok, true);
  assert.notEqual(res.pinUid, a.pinUid);
  assert.equal(fake.block(a.pinUid).string, shared);
});
