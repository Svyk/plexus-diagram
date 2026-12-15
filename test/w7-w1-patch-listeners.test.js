// Speed Wave 7, W1-2 (patchListeners): one card added to a 1,500-item board is not a pass over every item.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createCardCache, createCardNoter } from "../src/model/card-cache.js";
import { createConnectionCache } from "../src/relchips.js";
import { createCardChips } from "../src/cardchips.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => {
  resetSessions();
  noteSpeedFlags(null);
});

function bigBoard(n = 1500) {
  const items = new Map();
  for (let i = 0; i < n; i += 1) {
    const uid = `c${i}`;
    const target = i % 3 === 0 ? { kind: "page", title: `P${i}` } : i % 3 === 1 ? { kind: "block", uid: `t${i}` } : { kind: "self", uid };
    items.set(uid, { uid, type: "card", string: i % 3 === 1 ? `((t${i}))` : `note ${i}`, target });
  }
  return { uid: "b1", title: "Big", items };
}
const withItems = (board, edit) => {
  const items = new Map(board.items);
  edit(items);
  return { ...board, items };
};
// What the cache says about one board, in a form two caches can be compared by.
function stateOf(cache, board) {
  const out = [];
  for (const item of board.items.values()) {
    const keys = [item.uid, item.target?.uid, `pg-${item.target?.title}`];
    for (const k of keys) if (k) out.push(`${k}:${cache.hasTarget(k)}:${cache.cardOn("b1", k)}:${cache.boardsOf(k).join(",")}`);
    out.push(`child ${item.uid}:${cache.hasChild(item.uid)}`);
  }
  out.push(`title:${cache.titleOf("b1")}`);
  return out.sort();
}
const pageUid = (title) => `pg-${title}`;

test("card noter: one card added, one changed and one removed on a 1,500-card board work out three entries", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const b0 = bigBoard();
  noter.note(b0, "Big");
  const r0 = noter.resolved();
  const w0 = cache.entriesWritten();
  const b1 = withItems(b0, (items) => {
    items.set("new1", { uid: "new1", type: "card", string: "((tnew))", target: { kind: "block", uid: "tnew" } });
    items.set("c4", { ...items.get("c4"), string: "((t4b))", target: { kind: "block", uid: "t4b" } });
    items.delete("c7");
  });
  noter.note(b1, "Big");
  assert.ok(noter.resolved() - r0 < 50, `resolved ${noter.resolved() - r0}`);
  assert.ok(cache.entriesWritten() - w0 < 50, `written ${cache.entriesWritten() - w0}`);
  // The same answers as a full setBoard of the new board.
  const ref = createCardCache();
  createCardNoter({ cache: ref, pageUid }).note(b1, "Big");
  assert.deepEqual(stateOf(cache, b1), stateOf(ref, b1));
  assert.equal(cache.hasTarget("t7"), false);
  assert.equal(cache.hasTarget("t4"), false);
  assert.equal(cache.cardOn("b1", "tnew"), "new1");
});

test("card noter: the old path (patch off) and a write it did not make both give a full pass", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const b0 = bigBoard(300);
  noter.note(b0, "Big");
  const r0 = noter.resolved();
  noter.note(b0, "Big", { patch: false });
  assert.equal(noter.resolved() - r0, 300);
  cache.setBoard("b1", "", []);
  const r1 = noter.resolved();
  noter.note(b0, "Big");
  assert.equal(noter.resolved() - r1, 300, "a foreign setBoard makes the next note full");
  assert.equal(cache.hasChild("c5"), true);
});

test("card noter: a target two cards share falls back to the full pass and keeps the last card", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const b0 = withItems(bigBoard(30), (items) => {
    items.set("dupA", { uid: "dupA", type: "card", string: "((same))", target: { kind: "block", uid: "same" } });
    items.set("dupB", { uid: "dupB", type: "card", string: "((same))", target: { kind: "block", uid: "same" } });
  });
  noter.note(b0, "Big");
  assert.equal(cache.cardOn("b1", "same"), "dupB");
  const b1 = withItems(b0, (items) => items.delete("dupB"));
  noter.note(b1, "Big");
  assert.equal(cache.cardOn("b1", "same"), "dupA");
  assert.equal(cache.hasTarget("same"), true);
});

test("connection cache: the same connections again index nothing; a changed string indexes the board again", () => {
  const conn = createConnectionCache({ host: {} });
  const edges = new Map();
  for (let i = 0; i < 200; i += 1) edges.set(`e${i}`, { uid: `e${i}`, string: `((a${i})) → ((b${i}))` });
  const board = { uid: "b1", title: "Big", edges };
  conn.setBoard("b1", [...edges.keys()], board);
  const n0 = conn.indexedRows();
  assert.equal(n0, 200);
  conn.setBoard("b1", [...edges.keys()], { ...board, edges: new Map(edges) });
  assert.equal(conn.indexedRows(), n0, "a publish that did not touch a connection indexes nothing");
  assert.equal(conn.endpointOf("a3")?.edgeUid, "e3");
  const next = new Map(edges);
  next.set("e3", { uid: "e3", string: "((z3)) → ((b3))" });
  conn.setBoard("b1", [...next.keys()], { ...board, edges: next });
  assert.equal(conn.indexedRows(), n0 + 200);
  assert.equal(conn.endpointOf("a3"), null);
  assert.equal(conn.endpointOf("z3")?.edgeUid, "e3");
  noteSpeedFlags({ patchListeners: false });
  conn.setBoard("b1", [...next.keys()], { ...board, edges: next });
  assert.equal(conn.indexedRows(), n0 + 400, "flag off: every call indexes");
});

test("card chips: a scan of blocks found by their textarea does not copy the cache's target set per block", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const cache = createCardCache();
    cache.setBoard("b1", "Big", Array.from({ length: 50 }, (_, i) => ({ uid: `c${i}`, target: `blk${i}` })));
    let copies = 0;
    const real = cache.targets.bind(cache);
    cache.targets = () => { copies += 1; return real(); };
    const chips = createCardChips({ doc: stub.document, cache, onOpen: () => {}, onPreview: () => null });
    const root = stub.document.createElement("div");
    for (let i = 0; i < 40; i += 1) {
      const container = stub.document.createElement("div");
      container.className = "roam-block-container";
      const area = stub.document.createElement("textarea");
      area.id = `block-input-xyz-blk${i}`;
      container.append(area);
      root.append(container);
    }
    stub.document.body.append(root);
    chips.scan(root);
    assert.equal(copies, 0);
    chips.dispose();
  } finally {
    restore();
  }
});

function seedBig(fake) {
  const children = [];
  for (let s = 0; s < 30; s += 1) {
    const kids = [];
    for (let i = 0; i < 49; i += 1) kids.push({ uid: `c${s}_${i}`, string: `note ${s} ${i}`, props: { plexus: { x: 20 + (i % 7) * 300, y: 60 + Math.floor(i / 7) * 200, w: 280, h: 160 } } });
    children.push({ uid: `s${s}`, string: `Section ${s}`, props: { plexus: { type: "section", x: (s % 6) * 2400, y: Math.floor(s / 6) * 1800, w: 2300, h: 1700 } }, children: kids });
  }
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children });
}

test("structural patch: a card added to a 1,500-item board reads fewer than 50 items again, and the board equals the old path's", async () => {
  const run = async (flags) => {
    noteSpeedFlags(flags);
    const fake = createFakeRoam();
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
    seedBig(fake);
    const session = acquireSession("b1", { host, linkDelay: 0 });
    assert.equal(session.board.items.size, 1500);
    const hits0 = session.sameBlockHits();
    const p0 = session.structuralPatchHits();
    const id = await session.createCard({ x: 30000, y: 30000, string: "new" });
    const patches = session.structuralPatchHits() - p0;
    assert.ok(patches >= 1, "the create was patched, not built again");
    const kept = (session.sameBlockHits() - hits0) / patches;
    const items = [...session.board.items.values()].map((it) => ({ ...it, uid: it.uid === id ? "NEW" : it.uid, parentUid: it.parentUid }));
    resetSessions();
    return { kept, items, size: items.length };
  };
  const on = await run(null);
  const off = await run({ patchListeners: false });
  assert.ok(on.size - on.kept < 50, `read again: ${on.size - on.kept}`);
  assert.equal(off.kept, 0);
  assert.deepEqual(on.items, off.items);
});
