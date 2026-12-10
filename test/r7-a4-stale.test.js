import test from "node:test";
import assert from "node:assert/strict";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { ATLAS_ROW_PULL } from "../src/host/roam.js";
import { summarizeBoard } from "../src/model/board-delete.js";

// A made-up board whose children are typed in the page's outline: no plexus props, so each is a card by the one rule.
const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const kid = (uid, string, order) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order });

function manualTimers() {
  const queue = [];
  return {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runOne() { const job = queue.shift(); if (job?.live) job.fn(); return Boolean(job); },
    runAll(max = 1000) { let n = 0; while (queue.length && n < max) { this.runOne(); n += 1; } return n; },
  };
}

function rig() {
  const top = { ":block/uid": "outlnBrd1", ":block/string": "{{[[diagram]]:Typed}}", ":block/props": props({ v: 2 }), ":block/children": [kid("typed0001", "Group 1", 0), kid("typed0002", "Group 2", 1)] };
  const page = { ":block/uid": "outlnPg01", ":node/title": "Made Up Outline", ":page/edit-time": 100 };
  // Roam stamps neither the board block's :edit/time nor its :create/time when a child is made under it.
  const row = () => ({ ":block/uid": "outlnBrd1", ":block/string": "{{[[diagram]]:Typed}}", ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ...page }] });
  const host = {
    listDiagramBlocks: () => [row()],
    pullDiagramRows: () => [],
    scanDiagramUids: async () => [],
    pullBoardTop: () => JSON.parse(JSON.stringify(top)),
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullNative: () => null,
  };
  const type = (n) => {
    const kids = top[":block/children"];
    for (let i = 0; i < n; i += 1) kids.push(kid(`typed${String(kids.length + 1).padStart(4, "0")}`, `Group ${kids.length + 1}`, kids.length));
    page[":page/edit-time"] += 1; // every write tx stamps the page
  };
  return { top, host, type };
}

test("A4: children typed under a board outside the board view reach the tile once the index reads membership again", async () => {
  const { top, host, type } = rig();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { for (let i = 0; i < 6; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  index.ensureMinis(["outlnBrd1"]);
  await settle();
  assert.equal(index.get("outlnBrd1").cards, 2, "first read: 2 cards");
  type(8);
  // What the map does on open, and what the Undo rebuild does after it: membership read again, then the tile's mini.
  index.touchAll();
  const again = index.refresh();
  await settle();
  await again;
  index.ensureMinis(["outlnBrd1"]);
  await settle();
  assert.equal(summarizeBoard(top).own.cards, 10, "the dialog's count");
  assert.equal(index.get("outlnBrd1").cards, 10, "the tile says what the dialog says");
  assert.equal(index.get("outlnBrd1").mini.count, 10);
  index.dispose();
});

test("A4: the row pull reads the page's edit time, which Roam stamps on every write to the page", () => {
  assert.match(ATLAS_ROW_PULL, /\{:block\/_children \[[^\]]*:page\/edit-time[^\]]*\]\}/);
});

// Boards on pages; each page's stamp moves on a write under it. Counts every thumbnail read by board.
function pagesRig(spec) {
  const pages = new Map();
  const tops = new Map();
  const rows = [];
  for (const { page, boards } of spec) {
    const p = { ":block/uid": page, ":node/title": `Made Up ${page}`, ":page/edit-time": 100, ":page/edit-nonce": "n0" };
    pages.set(page, p);
    boards.forEach((b, i) => {
      tops.set(b, { ":block/uid": b, ":block/string": `{{[[diagram]]:${b}}}`, ":block/props": props({ v: 2 }), ":block/children": [kid(`${b}k1`, "Group 1", 0)] });
      rows.push(() => ({ ":block/uid": b, ":block/string": `{{[[diagram]]:${b}}}`, ":block/order": i, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ...p }] }));
    });
  }
  const reads = new Map();
  const host = {
    listDiagramBlocks: () => rows.map((r) => r()),
    pullDiagramRows: () => [],
    scanDiagramUids: async () => [],
    pullBoardTop: (uid) => { reads.set(uid, (reads.get(uid) || 0) + 1); return JSON.parse(JSON.stringify(tops.get(uid))); },
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullNative: () => null,
  };
  const write = (pageUid, boardUid = null) => {
    const p = pages.get(pageUid);
    p[":page/edit-time"] += 1;
    p[":page/edit-nonce"] = `n${p[":page/edit-time"]}`;
    if (boardUid) { const kids = tops.get(boardUid)[":block/children"]; kids.push(kid(`${boardUid}k${kids.length + 1}`, `Group ${kids.length + 1}`, kids.length)); }
  };
  return { host, reads, write };
}

async function openIndex(host) {
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { for (let i = 0; i < 6; i += 1) { timers.runAll(); await flush(); } };
  const reopen = async (uids) => { index.touchAll(); const p = index.refresh(); await settle(); await p; index.ensureMinis(uids); await settle(); };
  index.refresh();
  await settle();
  return { index, settle, reopen };
}

test("A4: an unchanged page reads nothing extra; a changed page re-reads only its own boards", async () => {
  const { host, reads, write } = pagesRig([{ page: "quietPg01", boards: ["quietBrd1"] }, { page: "busyPg001", boards: ["busyBrd01"] }]);
  const { index, reopen } = await openIndex(host);
  const all = ["quietBrd1", "busyBrd01"];
  await reopen(all);
  assert.deepEqual([reads.get("quietBrd1"), reads.get("busyBrd01")], [1, 1], "the first open reads each once");
  await reopen(all);
  assert.deepEqual([reads.get("quietBrd1"), reads.get("busyBrd01")], [1, 1], "nothing moved: no read");
  write("busyPg001", "busyBrd01");
  await reopen(all);
  assert.deepEqual([reads.get("quietBrd1"), reads.get("busyBrd01")], [1, 2], "only the board on the page that moved");
  assert.equal(index.get("busyBrd01").cards, 2);
  index.dispose();
});

test("A4: what one refresh costs on a busy page: one thumbnail read per board on it that the map shows, none elsewhere", async () => {
  const busy = Array.from({ length: 12 }, (_, i) => `dayBrd${String(i).padStart(3, "0")}`);
  const calm = Array.from({ length: 30 }, (_, i) => `calmBr${String(i).padStart(3, "0")}`);
  const { host, reads, write } = pagesRig([{ page: "dailyPg01", boards: busy }, { page: "calmPg001", boards: calm }]);
  const { index, reopen } = await openIndex(host);
  await reopen([...busy, ...calm]);
  const before = [...reads.values()].reduce((a, b) => a + b, 0);
  assert.equal(before, 42);
  write("dailyPg01"); // a line typed on the daily page, under none of its boards
  await reopen([...busy, ...calm]);
  const after = [...reads.values()].reduce((a, b) => a + b, 0);
  assert.equal(after - before, 12, "the 12 boards on the daily page, once each");
  assert.ok(calm.every((u) => reads.get(u) === 1));
  index.dispose();
});

test("A4: after a partial restore and a Retry, the tile says the full count", async () => {
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const { createBoardDeleter } = await import("../src/view/board-delete-flow.js");
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    // A board of 9 rows typed in the outline; the rebuild's 5th create fails (its parent was deleted meanwhile).
    const page = { ":block/uid": "restPg001", ":node/title": "Made Up Restore", ":page/edit-time": 100, ":page/edit-nonce": "n0" };
    const rowKids = Array.from({ length: 9 }, (_, i) => ({ ...kid(`rest${String(i).padStart(5, "0")}`, `Row ${i}`, i), ":block/children": [] }));
    const tree = { ":block/uid": "restBrd01", ":block/string": "{{[[diagram]]:Restore me}}", ":block/order": 0, ":block/props": props({ v: 2 }), ":block/_children": [{ ":block/uid": "restPg001" }], ":block/children": rowKids };
    const present = new Set(["restPg001", "restBrd01", ...rowKids.map((k) => k[":block/uid"])]);
    const stamp = () => { page[":page/edit-time"] += 1; page[":page/edit-nonce"] = `n${page[":page/edit-time"]}`; };
    const visible = () => ({ ...tree, ":block/children": tree[":block/children"].filter((k) => present.has(k[":block/uid"])) });
    let failAt = 4;
    let creates = 0;
    const host = {
      api: { data: { pull: (p, eid) => (eid[1] === "restBrd01" && present.has("restBrd01") ? visible() : null) } },
      pullMany: () => [],
      blockExists: (uid) => present.has(uid),
      deleteBlock: async () => { for (const u of [...present]) if (u !== "restPg001") present.delete(u); stamp(); },
      createBlock: async (op) => {
        if (creates === failAt) { failAt = null; throw new Error("parent gone"); }
        creates += 1;
        present.add(op.uid);
        stamp();
        return op.uid;
      },
      // The index reads the same tree.
      listDiagramBlocks: () => (present.has("restBrd01") ? [{ ":block/uid": "restBrd01", ":block/string": tree[":block/string"], ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ...page }] }] : []),
      pullDiagramRows: () => [],
      scanDiagramUids: async () => [],
      pullBoardTop: () => (present.has("restBrd01") ? JSON.parse(JSON.stringify(visible())) : null),
      pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
      pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
      pullNative: () => null,
    };
    const { index, settle } = await openIndex(host);
    const show = async () => { await settle(); index.ensureMinis(["restBrd01"]); await settle(); };
    await show();
    assert.equal(index.get("restBrd01").cards, 9);
    const toasts = [];
    const view = {
      isOpen: () => true,
      toast: (o) => { const h = { o, close() {}, update() {} }; toasts.push(h); return h; },
      dropTiles: async () => {},
      claimFocus: () => true,
    };
    const deleter = createBoardDeleter({
      doc: stub.document, win: stub.window, host, index: () => index, view: () => view, later: () => () => {}, sleep: async () => {},
      busy: () => null, forget: () => [], forgetStored: () => [],
    });
    const dlg = deleter.ask("restBrd01");
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await settle();
    toasts.find((t) => t.o.action?.label === "Undo").o.action.run();
    await show();
    const partial = toasts.at(-1);
    assert.equal(partial.o.action?.label, "Retry");
    assert.equal(index.get("restBrd01").cards, 3, "part-way: the root and three rows are back");
    partial.o.action.run();
    await show();
    assert.equal(toasts.at(-1).o.message, 'Restored "Restore me"');
    assert.equal(index.get("restBrd01").cards, 9, "after the Retry the tile says the full count");
    index.dispose();
  } finally { restore(); }
});
