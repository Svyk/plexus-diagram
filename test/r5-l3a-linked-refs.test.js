// L3-A Unit 2: page card linked-refs count/list live refresh on watch & remount, plus non-9-char Roam uids.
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
  const watchCbs = new Map();
  let watchCount = 0;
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
    watchPage(title, cb) {
      watchCount += 1;
      watchCbs.set(title, cb);
      return () => { watchCbs.delete(title); };
    },
  };
  const idleQueue = [];
  const laterQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later(fn) { laterQueue.push(fn); return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, now: nowFn });
  const board = buildBoard({
    ":block/uid": "boardL3A2",
    ":block/string": "{{[[diagram]]:L3A2}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "pgCard001",
      ":block/string": "[[Page Ref]]",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 260 } },
      ":block/children": [],
    }],
  });
  const drain = () => {
    let guard = 0;
    while ((idleQueue.length || laterQueue.length) && guard++ < 100) {
      if (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
      else laterQueue.shift()();
    }
  };
  const mount = () => {
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    drain();
    return r.shellOf("pgCard001");
  };
  return {
    stub,
    r,
    calls,
    watchCbs,
    watchCount: () => watchCount,
    drain,
    mount,
    done() {
      r.dispose();
      restore();
    },
  };
}

test("L3A-2: linkedRefCard and filterLinkedRefs accept valid non-9-char Roam uids (7-char fixtures, daily dates, imported)", () => {
  const raw = [
    { uid: "pxR7rf1", string: "7-char fixture ref 1" },
    { uid: "pxR7rf2", string: "7-char fixture ref 2" },
    { uid: "refGood01", string: "9-char Roam uid" },
    { uid: "12-08-2026", string: "10-char daily uid" },
    { uid: "imported_uid_12345", string: "18-char imported uid" },
    { uid: "short", string: "too short (5 chars)" },
    { uid: "has space", string: "invalid space" },
    { uid: "", string: "empty" },
    { uid: "a".repeat(65), string: "over max length" },
  ];
  assert.equal(linkedRefCard("pxR7rf1"), "((pxR7rf1))");
  assert.equal(linkedRefCard("12-08-2026"), "((12-08-2026))");
  assert.equal(linkedRefCard("imported_uid_12345"), "((imported_uid_12345))");
  assert.equal(linkedRefCard("short"), null);
  assert.equal(linkedRefCard("has space"), null);
  assert.equal(linkedRefCard("a".repeat(65)), null);
  assert.deepEqual(
    filterLinkedRefs(raw).map((r) => r.uid),
    ["pxR7rf1", "pxR7rf2", "refGood01", "12-08-2026", "imported_uid_12345"],
  );

  const h = makePageRenderer({ linkedRefs: () => raw.slice(0, 2) });
  try {
    const card = h.mount();
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "2 linked references", "7-char fixture uids are counted");
    toggle.click();
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 2, "7-char fixture uids are rendered");
  } finally {
    h.done();
  }
});

test("L3A-2: existing watchPage refreshes both closed count and open list when refs change (no new pull watch)", async () => {
  let clock = 1000;
  let liveRefs = [
    { uid: "pxR7rf1", string: "Ref 1" },
    { uid: "pxR7rf2", string: "Ref 2" },
  ];
  const h = makePageRenderer({ linkedRefs: () => liveRefs, nowFn: () => clock });
  try {
    const card = h.mount();
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "2 linked references");
    assert.equal(h.watchCount(), 1, "one existing watchPage only");

    // Open the list; it shows 2 rows.
    toggle.click();
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 2);

    // 2 more references arrive elsewhere in Roam while the list stays open.
    liveRefs = [
      ...liveRefs,
      { uid: "pxR7rf3", string: "Ref 3" },
      { uid: "pxR7rf4", string: "Ref 4" },
    ];
    clock += 1000;
    const cb = h.watchCbs.get("Page Ref");
    assert.equal(typeof cb, "function", "watchPage callback is registered");
    cb({});
    h.drain();
    await Promise.resolve();

    assert.equal(toggle.textContent, "4 linked references", "open toggle count updates live without close/reopen");
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 4, "open list re-renders with all 4 rows");
    assert.equal(h.watchCount(), 1, "no new pull watch added");
  } finally {
    h.done();
  }
});

test("L3A-2: refreshLinkedRefs updates mounted page cards on keep-alive resume without pan/zoom queries", () => {
  let clock = 1000;
  let liveRefs = [];
  const h = makePageRenderer({ linkedRefs: () => liveRefs, nowFn: () => clock });
  try {
    const card = h.mount();
    const toggle = card.querySelector(".pxd-refs__toggle");
    assert.equal(toggle.textContent, "0 linked references");
    const callsAfterMount = h.calls.length;

    // Pan/zoom cycle within LINKED_FRESH_MS must not query host.linkedRefs again.
    clock += 500;
    h.r.setLod("map", 0.3);
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    h.drain();
    assert.equal(h.calls.length, callsAfterMount, "no new linkedRefs query on pan/zoom");

    // Two new refs arrive while the board was parked, then the board resumes (remounts).
    liveRefs = [
      { uid: "pxR7rf1", string: "Ref 1" },
      { uid: "pxR7rf2", string: "Ref 2" },
    ];
    clock += 500;
    assert.equal(typeof h.r.refreshLinkedRefs, "function", "renderer exposes refreshLinkedRefs for board resume");
    h.r.refreshLinkedRefs();
    assert.equal(h.r.shellOf("pgCard001").querySelector(".pxd-refs__toggle").textContent, "2 linked references", "closed count updates on resume/remount");

    // Open list, add 2 more while parked, resume again -> open list updates too.
    h.r.shellOf("pgCard001").querySelector(".pxd-refs__toggle").click();
    assert.equal(h.r.shellOf("pgCard001").querySelectorAll(".pxd-refs__row").length, 2);
    liveRefs = [
      ...liveRefs,
      { uid: "pxR7rf3", string: "Ref 3" },
      { uid: "pxR7rf4", string: "Ref 4" },
    ];
    clock += 500;
    h.r.refreshLinkedRefs();
    assert.equal(h.r.shellOf("pgCard001").querySelector(".pxd-refs__toggle").textContent, "4 linked references", "open count updates on resume/remount");
    assert.equal(h.r.shellOf("pgCard001").querySelectorAll(".pxd-refs__row").length, 4, "open list updates on resume/remount");
  } finally {
    h.done();
  }
});

test("L3A-2: host pullBoard clears linkedMemo on remount and watchPage/watchBoard patterns cover :block/_refs", () => {
  const fake = createFakeRoam();
  fake.seedPage({ title: "Page Ref", children: [{ uid: "pgRow0001", string: "Line 1" }] });
  fake.seedBoard({
    uid: "bHostL3A2",
    props: { plexus: { v: 2 } },
    children: [{ uid: "pgCard001", string: "[[Page Ref]]", props: { plexus: { x: 0, y: 0, w: 320, h: 260 } } }],
  });
  let pullRows = [];
  const origPull = fake.api.data.pull;
  fake.api.data.pull = (pattern, eid) => {
    const p = String(pattern);
    if (p.includes(":block/_refs")) return { ":db/id": 999, ":block/_refs": pullRows };
    const res = origPull(pattern, eid);
    if (res && p.includes("{:block/refs") && Array.isArray(res[":block/children"])) {
      for (const kid of res[":block/children"]) {
        if (kid?.[":block/uid"] === "pgCard001") {
          kid[":block/refs"] = [{ ":db/id": 999, ":block/uid": "pgRefUid1", ":node/title": "Page Ref", ":block/children": [] }];
        }
      }
    }
    return res;
  };
  const patterns = [];
  const watchCallbacks = [];
  const origWatch = fake.api.data.addPullWatch.bind(fake.api.data);
  fake.api.data.addPullWatch = (pattern, entity, cb) => {
    patterns.push({ pattern: String(pattern), entity: String(entity) });
    watchCallbacks.push({ pattern: String(pattern), entity: String(entity), cb });
    return origWatch(pattern, entity, cb);
  };
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });

  // Initial board open & linkedRefs read caches 0 refs in linkedMemo.
  const item = { uid: "pgCard001", type: "card", kind: "page", title: "Page Ref", target: { kind: "page", title: "Page Ref" } };
  assert.equal(host.linkedRefs(item).length, 0);

  // Two external refs added in Roam within LINKED_MEMO_MS, then board remounts via pullBoard (with prime throwing/skipping fetchLinked so only linkedMemo could stay stale).
  pullRows = [
    { ":block/uid": "pxR7rf1", ":block/string": "Ref 1", ":block/page": { ":node/title": "Other" } },
    { ":block/uid": "pxR7rf2", ":block/string": "Ref 2", ":block/page": { ":node/title": "Other" } },
  ];
  fake.setQ(() => { throw new Error("skip fetchLinked"); });
  host.pullBoard("bHostL3A2");
  // Even a non-fresh linkedRefs call on the remounted card must NOT get stale 0 from linkedMemo.
  assert.equal(host.linkedRefs(item).length, 2, "pullBoard clears stale host linkedMemo for board page titles");

  // Standalone watchPage pattern must include :block/_refs and clear linked caches when it fires.
  let fired = 0;
  const offPage = host.watchPage("Page Ref", () => { fired += 1; });
  const pageWatch = watchCallbacks.find((p) => p.entity.includes("Page Ref"));
  assert.ok(pageWatch?.pattern.includes(":block/_refs"), "standalone watchPage pattern covers :block/_refs");
  pullRows = [
    ...pullRows,
    { ":block/uid": "pxR7rf3", ":block/string": "Ref 3", ":block/page": { ":node/title": "Other" } },
    { ":block/uid": "pxR7rf4", ":block/string": "Ref 4", ":block/page": { ":node/title": "Other" } },
  ];
  pageWatch.cb({}, {});
  assert.equal(fired, 1);
  assert.equal(host.linkedRefs(item).length, 4, "watchPage firing clears stale linked cache/memo so next read sees 4 refs");
  offPage();

  // Shared board OPEN_PATTERN watch must also include :block/_refs on REF_BODY.
  const offBoard = host.watchBoard("bHostL3A2", () => {});
  const boardWatch = patterns.find((p) => p.entity.includes("bHostL3A2"));
  assert.ok(boardWatch?.pattern.includes(":block/_refs"), "OPEN_PATTERN board watch covers :block/_refs for shared page watches");
  offBoard();
});
