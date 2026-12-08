import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { filterLinkedRefs, linkedRefCard } from "../src/model/refs.js";
import { createHost } from "../src/host/roam.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function makePageRenderer({ linkedRefs, nowFn = () => Date.now() }) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);

  const calls = [];
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.textContent = `block:${uid}`; },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageOutline: () => ({ uid: "uid-PgRef", exists: true, blocks: [{ uid: "rowPg0001", string: "Body line", children: [] }] }),
    pageUid: () => "uid-PgRef",
    linkedRefs: (item, opts) => {
      calls.push({ item, opts });
      return linkedRefs(item, opts);
    },
    openPage() {},
    watchPage() { return () => {}; },
  };
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, now: nowFn });
  const board = buildBoard({
    ":block/uid": "boardL2A4",
    ":block/string": "{{[[diagram]]:L2A4}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "pgCard001",
      ":block/string": "[[Page Ref]]",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 260 } },
      ":block/children": [],
    }],
  });
  const mount = () => {
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
    return r.shellOf("pgCard001");
  };
  return {
    stub,
    r,
    calls,
    mount,
    done() {
      r.dispose();
      restore();
    },
  };
}

test("L2A-4: linked-refs count uses the same 9-char uid filter as linkedRefCard so label matches rendered rows", () => {
  const raw = [
    { uid: "refGood01", string: "First valid mention" },
    { uid: "short", string: "Bad short uid" },
    { uid: "refGood02", string: "Second valid mention" },
    { uid: "tooLongUid12345", string: "Bad long uid" },
  ];
  assert.deepEqual(filterLinkedRefs(raw).map((r) => r.uid), ["refGood01", "refGood02"]);
  assert.equal(linkedRefCard("refGood01"), "((refGood01))");
  assert.equal(linkedRefCard("short"), null);

  const h = makePageRenderer({ linkedRefs: () => raw });
  try {
    const card = h.mount();
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "2 linked references", "label counts only refs linkedRefCard renders");
    toggle.click();
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 2, "rendered row count agrees with label");
  } finally {
    h.done();
  }
});

test("L2A-4: opening linked refs or remounting the card refreshes stale counts (and host.linkedRefs bypasses eternal card-cache on fresh/expiry)", () => {
  let clock = 1000;
  let liveRefs = [
    { uid: "refInit01", string: "Mention 1" },
    { uid: "refInit02", string: "Mention 2" },
  ];
  const h = makePageRenderer({ linkedRefs: () => liveRefs, nowFn: () => clock });
  try {
    const card = h.mount();
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "2 linked references");

    // Two new references land elsewhere in the graph.
    liveRefs = [
      ...liveRefs,
      { uid: "refNew003", string: "Mention 3" },
      { uid: "refNew004", string: "Mention 4" },
    ];
    clock += 2000;

    // Opening the refs drawer refreshes the count and list immediately using fresh: true.
    toggle.click();
    assert.equal(toggle.textContent, "4 linked references", "opening refs refreshes count");
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 4, "opening refs renders all 4 rows");
    assert.equal(h.calls.at(-1).opts?.fresh, true, "open click asks host for a fresh read");

    // Closing and adding a 5th reference, then remounting the card refreshes on remount.
    toggle.click();
    liveRefs = [...liveRefs, { uid: "refNew005", string: "Mention 5" }];
    h.r.expireContent(["pgCard001"]);
    const remounted = h.mount();
    assert.equal(remounted.querySelector(".pxd-refs__toggle").textContent, "5 linked references", "remount refreshes count");
  } finally {
    h.done();
  }

  // Host-level check: card-cache populated by pullBoard must not trap linkedRefs forever on fresh: true or past TTL.
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bHostL2A4",
    props: { plexus: { v: 2 } },
    children: [{ uid: "pgCard001", string: "[[Page Ref]]", props: { plexus: { x: 0, y: 0, w: 320, h: 260 } } }],
  });
  let currentRows = [
    ["Page Ref", "refInit01", "Mention 1", "Other"],
    ["Page Ref", "refInit02", "Mention 2", "Other"],
  ];
  let pullRows = [
    { ":block/uid": "refInit01", ":block/string": "Mention 1", ":block/page": { ":node/title": "Other" } },
    { ":block/uid": "refInit02", ":block/string": "Mention 2", ":block/page": { ":node/title": "Other" } },
  ];
  fake.setQ((q) => (String(q).includes(":block/refs") ? currentRows : []));
  const origPull = fake.api.data.pull;
  fake.api.data.pull = (pattern, eid) => {
    if (String(pattern).includes(":block/_refs")) return { ":db/id": 999, ":block/_refs": pullRows };
    return origPull(pattern, eid);
  };
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.pullBoard("bHostL2A4"); // populates card-cache.linkedReads with 2 refs

  const item = { uid: "pgCard001", type: "card", kind: "page", title: "Page Ref", target: { kind: "page", title: "Page Ref" } };
  assert.equal(host.linkedRefs(item).length, 2, "warm cache serves initial 2 refs");

  // Two new references added outside the board (without extension reload).
  pullRows = [
    ...pullRows,
    { ":block/uid": "refNew003", ":block/string": "Mention 3", ":block/page": { ":node/title": "Other" } },
    { ":block/uid": "refNew004", ":block/string": "Mention 4", ":block/page": { ":node/title": "Other" } },
  ];
  assert.equal(host.linkedRefs(item, { fresh: true }).length, 4, "fresh: true bypasses card-cache and returns 4 refs");
  assert.equal(host.linkedRefs(item).length, 4, "fresh read updates cache so subsequent warm reads also see 4");
});
