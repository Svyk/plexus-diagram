import test from "node:test";
import assert from "node:assert/strict";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { countsLine } from "../src/model/atlas-layout.js";
import { readDeletePlan, summarizeBoard } from "../src/model/board-delete.js";
import { countCards } from "../src/model/board-counts.js";

// A made-up board: 40 note cards and 10 nested boards straight under it.
const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const kid = (uid, string, order, extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ...extra });
const cards = Array.from({ length: 40 }, (_, i) => kid(`note${String(i).padStart(5, "0")}`, `Note ${i}`, i, { ":block/props": props({ x: i * 10, y: 0 }) }));
const rooms = Array.from({ length: 10 }, (_, i) => kid(`room${String(i).padStart(5, "0")}`, `{{[[diagram]]:Room ${i}}}`, 40 + i, { ":block/children": [kid(`inner${String(i).padStart(4, "0")}`, "inside", 0)] }));
const SECTIONS = {};
const TOP = { ":block/uid": "bigBoard1", ":block/string": "{{[[diagram]]:Big}}", ":block/props": props({ v: 2 }), ":block/children": [...cards, ...rooms] };
const ROW = { ":block/uid": "bigBoard1", ":block/string": "{{[[diagram]]:Big}}", ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ":block/uid": "bigPage01", ":node/title": "Made Up" }] };

function manualTimers() {
  const queue = [];
  return {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runOne() { const job = queue.shift(); if (job?.live) job.fn(); return Boolean(job); },
    runAll(max = 1000) { let n = 0; while (queue.length && n < max) { this.runOne(); n += 1; } return n; },
  };
}
const host = {
  listDiagramBlocks: () => [ROW, ...rooms.map((r, i) => ({ ":block/uid": r[":block/uid"], ":block/string": r[":block/string"], ":block/order": 40 + i, ":create/time": 1, ":edit/time": 2, ":block/_children": [{ ":block/uid": "bigBoard1", ":block/string": "{{[[diagram]]:Big}}", ":block/order": 0, ":block/_children": [{ ":block/uid": "bigPage01", ":node/title": "Made Up" }] }] }))],
  pullDiagramRows: () => [],
  scanDiagramUids: async () => [],
  pullBoardTop: () => TOP,
  pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": u.startsWith("room") ? [kid("x", "inside", 0)] : [] })),
  pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": SECTIONS[u] ?? [] })),
  pullNative: () => null,
};

test("A2: the tile, the unfold header and the delete dialog count a board of 40 cards and 10 nested boards the same", async () => {
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["bigBoard1"]);
  timers.runAll();
  const entry = index.get("bigBoard1");
  assert.equal(entry.cards, 40, "nested boards are not cards");
  assert.equal(entry.boards, 10);
  assert.equal(countsLine(entry), "40 cards · 10 boards");
  const s = summarizeBoard(TOP);
  assert.equal(s.own.cards, 40, "the delete dialog says 40 too");
  assert.equal(s.boards.length, 10);
  assert.equal(countCards(TOP[":block/children"]), 40);
  index.dispose();
});

test("A2: cards inside a section count, the section itself and the arrows do not", () => {
  const section = kid("sect00001", "Group", 0, { ":block/props": props({ type: "section" }), ":block/children": [kid("c1", "a", 0), kid("c2", "b", 1), kid("b1", "{{[[diagram]]}}", 2)] });
  const arrows = kid("arrows001", "Connections", 1, { ":block/props": props({ type: "edges" }), ":block/children": [kid("e1", "x", 0)] });
  const loose = kid("c3", "c", 2);
  assert.equal(countCards([section, arrows, loose]), 3);
});

test("A2: a section past the thumbnail's 60-member read still counts whole; the Atlas tile, list_boards and the dialog agree", async () => {
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  const many = Array.from({ length: 70 }, (_, i) => ({ uid: `sc${String(i).padStart(7, "0")}`, string: `In section ${i}`, props: { plexus: { x: i, y: 0 } } }));
  fake.seedPage({
    title: "Made Up Counts",
    uid: "countPg01",
    children: [{
      uid: "cntBoard1",
      string: "{{[[diagram]]:Counted}}",
      props: { plexus: { v: 2 } },
      children: [
        { uid: "sectBig01", string: "Big group", props: { plexus: { type: "section", x: 0, y: 0, w: 900, h: 600 } }, children: many },
        { uid: "headSec01", string: "Heading group", heading: 2, children: [{ uid: "hk0000001", string: "under the heading" }, { uid: "hk0000002", string: "{{[[diagram]]:Deep}}" }] },
        { uid: "headCard1", string: "A lone heading", heading: 1 },
        { uid: "loose0001", string: "loose card", props: { plexus: { x: 0, y: 700 } } },
        { uid: "nestBrd01", string: "{{[[diagram]]:Nested}}", props: { plexus: { v: 2, x: 400, y: 700, w: 300, h: 200 } } },
      ],
    }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const timers = manualTimers();
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const settle = async () => { for (let i = 0; i < 8; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  index.ensureMinis(["cntBoard1"]);
  await settle();
  const want = 70 + 1 + 1 + 1; // big section's 70, the heading section's one, the lone heading, the loose card
  assert.equal(index.get("cntBoard1").cards, want);
  const plan = readDeletePlan({ pull: (pattern, eid) => fake.api.data.pull(pattern, eid), pullMany: () => [] }, "cntBoard1");
  assert.equal(plan.summary.own.cards, want, "the delete dialog");
  fake.onQuery(/re-pattern/, () => [["cntBoard1", "{{[[diagram]]:Counted}}", "Made Up Counts", "countPg01"]]);
  const row = host.listBoards().find((r) => r.uid === "cntBoard1");
  assert.equal(row.cards, want, "list_boards and the board list");
  assert.equal(row.boards, 1, "the nested board straight under it");
  index.dispose();
});
