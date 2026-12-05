// WS4: structural publishes patch the board instead of building it again, link rows are not read again for edits that
// cannot change them, the chip layer loads in parts and skips boards, and derived badges store only card targets.
import assert from "node:assert/strict";
import test from "node:test";
import { bigBoardTree } from "../src/model/stress-board.js";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { noteSpeedFlags } from "../src/settings.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { DERIVED_MAX, packDerived, unpackDerived } from "../src/host/model-store.js";
import { createConnectionCache, createRelChips } from "../src/relchips.js";

const toSeed = (n) => ({ uid: n[":block/uid"], string: n[":block/string"], props: n[":block/props"] ? { plexus: n[":block/props"].plexus } : undefined, heading: n[":block/heading"], open: n[":block/open"], children: (n[":block/children"] || []).map(toSeed) });
const SMALL = { cards: 120, sections: 6, edges: 160, nested: 2, nestedCards: 6, nestedKids: 2, kids: 2 };

function open(flags, { linkDelay = 0, settings = null, wrapHost = null } = {}) {
  noteSpeedFlags(flags);
  const fake = createFakeRoam({ echoDelay: 0 });
  const seed = toSeed(bigBoardTree(SMALL));
  seed.children.push({ uid: "brefcard", string: "((outsideref))", props: { plexus: { type: "card", x: 9000, y: 9000, w: 200, h: 80 } }, children: [] });
  fake.seedBoard({ uid: seed.uid, string: seed.string, props: seed.props, children: seed.children });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let lookups = 0;
  const read = host.blockString.bind(host);
  host.blockString = (id) => { lookups += 1; return read(id); };
  wrapHost?.(host);
  const session = acquireSession(seed.uid, { host, linkDelay, settings });
  lookups = 0;
  return { fake, host, session, uid: seed.uid, lookups: () => lookups, reset() { lookups = 0; } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// The board as the view sees it: every item and connection field, card bodies by uid and string.
function shape(board) {
  const body = (nodes) => (nodes || []).map((n) => [n[":block/uid"], n[":block/string"] ?? "", n[":block/open"] !== false, body(n[":block/children"])]);
  const items = [...board.items.entries()].map(([id, item]) => {
    const { content, ...rest } = item;
    return [id, rest, body(content)];
  });
  const edges = [...board.edges.entries()].map(([id, edge]) => {
    const { homeFrom, homeTo, ...rest } = edge;
    return [id, rest];
  });
  const { items: _i, edges: _e, outsides: _o, ...top } = board;
  return { top, items, edges };
}

async function script(flags) {
  const run = open(flags);
  const { session } = run;
  const shots = [];
  // Echoes land on timers: a shot waits until the board stopped changing, so both runs are compared settled.
  const look = async (label) => {
    let last = "";
    for (let quiet = 0, guard = 0; quiet < 3 && guard < 200; guard += 1) {
      await settle();
      const now = JSON.stringify(shape(session.board));
      quiet = now === last ? quiet + 1 : 0;
      last = now;
    }
    shots.push([label, shape(session.board)]);
  };
  try {
    await look("open");
    const made = await session.createCard({ x: 20000, y: 20000, string: "WS4 note" });
    await look("create");
    const second = await session.createCard({ x: 21000, y: 20000, string: "WS4 second" });
    await look("create 2");
    const cards = [...session.board.items.values()].filter((it) => it.type === "card").map((it) => it.uid);
    await session.addEdge({ from: made, to: second, label: "ws4" });
    await look("connect");
    await session.addEdge({ from: cards[0], to: made });
    await look("connect 2");
    const edge = [...session.board.edges.values()].find((e) => e.from === cards[0] && e.to === made);
    await session.deleteEdges([edge.uid]);
    await look("delete edge");
    await session.setString(second, "WS4 second, edited");
    await look("edit");
    await session.commitMove([made], 40, 30);
    await look("move");
    await session.deleteItems([second]);
    await look("delete card");
    await session.deleteItems([cards[3]]);
    await look("delete seeded card");
    await session.undo();
    await look("undo");
    await session.setString(made, "WS4 note [[Page X]] and ((brefcard))");
    await look("edit with refs");
    const inSection = [...session.board.items.values()].find((it) => it.type === "card" && it.parentUid !== run.uid);
    await session.createCard({ x: inSection.x + 600, y: inSection.y, string: "beside a section card" });
    await look("create near a section");
    await session.commitMove([inSection.uid], 30000, 30000);
    await look("move out of its section");
    const section = [...session.board.items.values()].find((it) => it.type === "section");
    await session.deleteItems([section.uid]);
    await look("delete section");
    return { shots, hits: session.structuralPatchHits(), layoutHits: session.layoutPatchHits() };
  } finally {
    session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
}

test("WS4: create, connect, delete and undo patch the board, and the patched board equals the full build at every step", { timeout: 120000 }, async () => {
  const on = await script(null);
  const off = await script({ fastStructuralPatch: false });
  assert.equal(off.hits, 0, "the flag off never patches structure");
  assert.ok(on.hits >= 6, `structural patches: ${on.hits}`);
  assert.equal(on.shots.length, off.shots.length);
  for (let i = 0; i < on.shots.length; i += 1) {
    const [label, a] = on.shots[i];
    const b = off.shots[i][1];
    assert.deepStrictEqual(a.top, b.top, `${label}: board fields`);
    assert.deepStrictEqual(a.items.map((r) => r[0]), b.items.map((r) => r[0]), `${label}: item order`);
    assert.deepStrictEqual(a.items, b.items, `${label}: items`);
    assert.deepStrictEqual(a.edges, b.edges, `${label}: connections`);
  }
});

test("WS4+WS7: a new card and a new section patch the board without building it (no ref lookups)", { timeout: 60000 }, async () => {
  const run = open(null);
  try {
    const before = run.session.structuralPatchHits();
    const made = await run.session.createCard({ x: 20000, y: 20000, string: "New" });
    await settle();
    assert.equal(run.lookups(), 0, "the ((outsideref)) card was not resolved again");
    const afterCard = run.session.structuralPatchHits();
    assert.ok(afterCard > before);
    assert.equal(run.session.board.items.get(made)?.string, "New");
    run.reset();
    const section = await run.session.createSection({ rect: { x: 30000, y: 30000, w: 400, h: 300 }, title: "Far" });
    await settle();
    assert.equal(run.lookups(), 0, "WS7: a new section also patches without rebuilding the whole board");
    assert.ok(run.session.structuralPatchHits() > afterCard);
    assert.equal(run.session.board.items.get(section)?.title, "Far");
  } finally {
    run.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
  const off = open({ fastStructuralPatch: false });
  try {
    await off.session.createCard({ x: 20000, y: 20000, string: "New" });
    await settle();
    assert.ok(off.lookups() > 0, "flag off: a create builds the board");
    assert.equal(off.session.structuralPatchHits(), 0);
  } finally {
    off.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
});

test("WS4: a card move compares the tree without stringifying every block's props", { timeout: 60000 }, async () => {
  const run = open(null);
  try {
    const card = [...run.session.board.items.values()].find((it) => it.type === "card").uid;
    let calls = 0;
    const real = JSON.stringify;
    JSON.stringify = function (...args) { calls += 1; return real.apply(this, args); };
    try {
      await run.session.commitMove([card], 25, 5);
    } finally {
      JSON.stringify = real;
    }
    await settle();
    assert.ok(run.session.layoutPatchHits() > 0, "the move took the layout patch");
    assert.equal(run.lookups(), 0);
    const items = run.session.board.items.size;
    // The old compare stringified the props of every block that has props (every card and connection) twice per
    // publish; what is left is the board diff's own per-item compare.
    assert.ok(calls < items * 3, `JSON.stringify calls ${calls} for ${items} items`);
  } finally {
    run.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
});

function linkProbe(flags, settings) {
  const reads = [];
  const run = open(flags, {
    settings,
    wrapHost: (host) => {
      const real = host.linkRows?.bind(host);
      host.linkRows = (boardEid, eids, targets) => { reads.push([...targets]); return real ? real(boardEid, eids, targets) : []; };
    },
  });
  return { ...run, reads };
}

test("WS4: graph links are never read with the links setting off", { timeout: 60000 }, async () => {
  const run = linkProbe(null, { "graph-links": "off" });
  try {
    await settle();
    const made = await run.session.createCard({ x: 20000, y: 20000, string: "off" });
    await run.session.deleteItems([made]);
    await settle();
    await settle();
    assert.equal(run.reads.length, 0);
  } finally {
    run.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
});

test("WS4: connecting reads no link rows, a new note card reads only its own, a delete reads none", { timeout: 60000 }, async () => {
  const run = linkProbe(null, { "graph-links": "all" });
  try {
    for (let i = 0; i < 10 && !run.reads.length; i += 1) await settle();
    assert.ok(run.reads.length > 0, "the open reads the board's link rows");
    const full = run.reads.flat().length;
    await settle();
    run.reads.length = 0;
    const cards = [...run.session.board.items.values()].filter((it) => it.type === "card").map((it) => it.uid);
    await run.session.addEdge({ from: cards[0], to: cards[1] });
    await settle(); await settle();
    assert.equal(run.reads.length, 0, "a connection does not change the cards");
    const made = await run.session.createCard({ x: 20000, y: 20000, string: "note" });
    await settle(); await settle();
    assert.ok(run.reads.flat().length <= 1, `a note card reads its own refs only: ${JSON.stringify(run.reads)}`);
    assert.ok(full > 1);
    run.reads.length = 0;
    await run.session.deleteItems([made]);
    await settle(); await settle();
    assert.equal(run.reads.length, 0, "a delete reads nothing");
    run.reads.length = 0;
    await run.session.refreshLinks();
    assert.equal(run.reads.flat().length >= full - 1, true, "an explicit refresh reads every card");
  } finally {
    run.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
  const off = linkProbe({ fastStructuralPatch: false }, { "graph-links": "all" });
  try {
    for (let i = 0; i < 10 && !off.reads.length; i += 1) await settle();
    const full = off.reads.flat().length;
    off.reads.length = 0;
    await off.session.createCard({ x: 20000, y: 20000, string: "note" });
    await settle(); await settle();
    assert.ok(off.reads.flat().length >= full, "flag off: an edit reads every card again");
  } finally {
    off.session.release?.();
    resetSessions();
    noteSpeedFlags(null);
  }
});

// ---- relchips

const relRows = [
  ["edge1", "boardA", "((cardA)) → x → ((blk1))", "Board A"],
  ["edge2", "boardA", "((blk1)) → y → ((cardB))", "Board A"],
  ["edge3", "boardB", "((cardC)) → z → ((blk2))", "Board B"],
];

test("WS4: the load in parts leaves the cache load() leaves, with or without the host's rows job", () => {
  const whole = createConnectionCache({ host: { listConnectionRefs: () => relRows } });
  whole.load();
  for (const rowsJob of [null, { n: 0, step() { this.n += 1; return this.n > 2; }, result: () => relRows }]) {
    const parts = createConnectionCache({ host: { listConnectionRefs: () => relRows } });
    const job = parts.loadJob(rowsJob);
    let steps = 0;
    while (!job.step()) {
      steps += 1;
      if (steps === 1) assert.equal(parts.size(), 0, "nothing shows before the last part");
      assert.ok(steps < 50);
    }
    assert.ok(steps >= 2);
    assert.deepStrictEqual([...parts.uids()], [...whole.uids()]);
    assert.deepStrictEqual([...parts.endpointUids()].sort(), [...whole.endpointUids()].sort());
    for (const uid of whole.endpointUids()) assert.deepStrictEqual(parts.endpointOf(uid), whole.endpointOf(uid));
    assert.equal(parts.isLoaded(), true);
  }
  const blocksOnly = createConnectionCache({ host: { listConnectionBlocks: () => [["e1", "b1"]] } });
  const job = blocksOnly.loadJob(null);
  while (!job.step());
  assert.equal(blocksOnly.boardOf("e1"), "b1");
  assert.equal(blocksOnly.endpointUids().size, 0);
});

test("WS4: the body pass skips rows inside a board, so they do not use up the scan cap", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const mk = (tag, cls, parent, id) => { const n = doc.createElement(tag); n.className = cls; if (id) n.id = id; parent?.append(n); return n; };
    const boardRoot = mk("div", "pxd-root", doc.body);
    for (let i = 0; i < 80; i += 1) {
      const c = mk("div", "roam-block-container", boardRoot);
      mk("div", "roam-block", c, `block-input-x-boardrow${i}`);
    }
    const outline = mk("div", "roam-article", doc.body);
    const container = mk("div", "roam-block-container", outline);
    mk("div", "roam-block", container, "block-input-x-edge1");
    const inBoard = mk("div", "roam-block-container", boardRoot);
    mk("div", "roam-block", inBoard, "block-input-x-edge2");
    const host = {
      listConnectionRefs: () => relRows,
      pullBoard: () => null,
      blockString: () => null,
    };
    const chips = createRelChips({ doc, win: stub.window, host, graph: () => "g", timers: { later: () => () => {}, frame: () => () => {} } });
    chips.start();
    const tagged = (c) => [...(c.children || [])].some((k) => k.getAttribute?.("data-edge"));
    // The outline's connection block is reached past 81 board rows; the one inside the board gets no chip.
    assert.equal(chips.cache.size(), 3);
    assert.equal(tagged(inBoard), false, "no chip inside a board");
    // buildChip needs the board model; without one (pullBoard null) no chip is made, so check the candidate list.
    let asked = [];
    const realOf = chips.cache.boardOf;
    chips.cache.boardOf = (uid) => { asked.push(uid); return realOf(uid); };
    chips.scan(doc.body);
    assert.ok(asked.includes("edge1"), `the outline block was examined: ${asked.join(",")}`);
    assert.equal(asked.includes("edge2"), false, "the block inside the board was not");
    asked = [];
    chips.scan(inBoard);
    assert.ok(asked.includes("edge2"), "a node inside a board, scanned by itself, is examined as before");
    chips.dispose();
  } finally {
    restore();
  }
});

test("WS4: with the host's rows job and idle callbacks, start() loads in background parts", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const queue = [];
  const prevRic = globalThis.requestIdleCallback;
  const win = stub.window;
  const prevWinRic = win.requestIdleCallback;
  const ric = (fn) => { queue.push(fn); return queue.length; };
  globalThis.requestIdleCallback = ric;
  win.requestIdleCallback = ric;
  try {
    const { resetSharedBgBudget } = await import("../src/bg-budget.js");
    resetSharedBgBudget();
    let jobSteps = 0;
    const host = {
      listConnectionRefs: () => { throw new Error("not the one read"); },
      connectionRefsJob: () => ({ step() { jobSteps += 1; return jobSteps >= 3; }, result: () => relRows }),
      pullBoard: () => null,
      blockString: () => null,
    };
    const chips = createRelChips({ doc: stub.document, win, host, graph: () => "g", timers: { later: () => () => {}, frame: () => () => {} } });
    chips.start();
    assert.equal(chips.cache.size(), 0, "start() returns before reading");
    for (let guard = 0; guard < 200 && queue.length; guard += 1) {
      const fn = queue.shift();
      fn({ timeRemaining: () => 0.5, didTimeout: false });
      await new Promise((r) => setTimeout(r, 0));
      if (chips.cache.isLoaded()) break;
    }
    // The budget may wait out its quiet time on timers; give those a turn.
    for (let guard = 0; guard < 200 && !chips.cache.isLoaded(); guard += 1) {
      await new Promise((r) => setTimeout(r, 20));
      while (queue.length) queue.shift()({ timeRemaining: () => 0.5, didTimeout: false });
    }
    assert.equal(chips.cache.isLoaded(), true);
    assert.equal(chips.cache.size(), 3);
    assert.ok(jobSteps >= 3, "the host job ran in steps");
    chips.dispose();
    resetSharedBgBudget();
  } finally {
    globalThis.requestIdleCallback = prevRic;
    win.requestIdleCallback = prevWinRic;
    restore();
  }
});

// ---- derived badges

test("WS4: packDerived keeps only card targets and no all-zero rows; a 1,570-card board fits and round-trips", () => {
  const badges = new Map();
  const keys = new Set();
  // 1,570 cards (a third with counts) plus 28,000 body blocks: the KT_KHnsXe shape that went over the cap.
  for (let i = 0; i < 1570; i += 1) {
    const key = i % 10 === 0 ? `page:Page number ${i}` : `uid:card${String(i).padStart(5, "0")}`;
    keys.add(key);
    badges.set(key, i % 3 === 0 ? { refs: i % 7, boards: i % 2, open: i % 5, done: 1 } : { refs: 0, boards: 0, open: 0, done: 0 });
  }
  for (let i = 0; i < 28000; i += 1) badges.set(`uid:body${String(i).padStart(6, "0")}`, { refs: i % 4 === 0 ? 1 : 0, boards: 0, open: i % 9 === 0 ? 1 : 0, done: 0 });
  const links = Array.from({ length: 2116 }, (_, i) => ({ from: `card${String(i % 1570).padStart(5, "0")}`, to: `card${String((i * 7 + 1) % 1570).padStart(5, "0")}`, kind: "ref", labels: ["mentions"], sources: [{ uid: `src${i}` }] }));
  const before = packDerived(badges, links, { search: true });
  const packed = packDerived(badges, links, { search: true, keys });
  assert.ok(packed, "the board's derived data is stored");
  const size = JSON.stringify(packed).length;
  assert.ok(size <= DERIVED_MAX, `${size} bytes`);
  assert.equal(packed.l.length, links.length, "every link is kept");
  assert.ok(packed.b.length <= 1570);
  assert.ok(packed.b.every((r) => r[2] || r[3] || r[4] || r[5]), "no all-zero rows");
  assert.equal(packed.b.some((r) => String(r[1]).startsWith("body")), false, "no body-block rows");
  if (before) assert.ok(JSON.stringify(before).length >= size);
  const back = unpackDerived(packed);
  // seedStoredBadges: every card reads its row, zeros where the store has none.
  const zero = { refs: 0, boards: 0, open: 0, done: 0 };
  for (const key of keys) {
    const stat = badges.get(key);
    assert.deepStrictEqual({ ...zero, ...(back.badges.get(key) || zero) }, stat, key);
  }
  assert.equal(back.links.length, links.length);
  // Without keys the zero rows still go.
  const noKeys = packDerived(new Map([["uid:a", zero], ["uid:b", { refs: 1, boards: 0, open: 0, done: 0 }]]), []);
  assert.deepStrictEqual(noKeys.b, [["u", "b", 1, 0, 0, 0]]);
});

test("connectionRefsJob reads every edge of every board in parts, past the 1,000-children pull cap", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  const edges = (pre, n) => Array.from({ length: n }, (_, i) => ({ uid: `${pre}${i}`, string: `[[A${i}]] → x → [[B${i}]]` }));
  fake.seedBoard({ uid: "bA", string: "{{[[diagram]]}} Alpha", children: [{ uid: "cA", string: "Connections", children: edges("ea", 1200) }] });
  fake.seedBoard({ uid: "bB", children: [{ uid: "cB", string: "Connections", children: edges("eb", 3) }] });
  fake.seedPage({ uid: "pg", title: "Plain", children: [{ uid: "cP", string: "Connections", children: edges("ep", 2) }] });
  const ids = ["cA", "cB", "cP"].map((u) => fake.pull(u)[":db/id"]);
  fake.onQuery(/:block\/string "Connections"\]\]$/, () => ids.map((id) => [id]));
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const job = host.connectionRefsJob();
  let steps = 0;
  while (!job.step()) steps += 1;
  const rows = job.result();
  assert.equal(steps, 1);
  assert.equal(rows.length, 1203);
  assert.ok(rows.every(([, bu]) => bu === "bA" || bu === "bB"));
  assert.deepEqual(rows.find((r) => r[0] === "ea1199").slice(1), ["bA", "[[A1199]] → x → [[B1199]]", rows.find((r) => r[0] === "ea0")[3]]);
  assert.equal(rows.filter((r) => r[1] === "bB").length, 3);
});
