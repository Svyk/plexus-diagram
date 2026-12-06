// WS11: an echo shares every unchanged block with the optimistic tree (mergeIncoming). An echo equal to what the board
// shows settles without a rebuild; an echo that differs patches only what changed, and the tree the board was built
// from is never written. Undo and redo read the board the same way and patch.
import assert from "node:assert/strict";
import test from "node:test";
import { bigBoardTree } from "../src/model/stress-board.js";
import { buildBoard } from "../src/model/board.js";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { noteSpeedFlags } from "../src/settings.js";
import { acquireSession, extendSession, mergeIncoming, cloneTree, resetSessions } from "../src/session.js";

const UID = ":block/uid";
const STR = ":block/string";
const KIDS = ":block/children";
const PROPS = ":block/props";
const toSeed = (n) => ({ uid: n[UID], string: n[STR], props: n[PROPS] ? { plexus: n[PROPS].plexus } : undefined, heading: n[":block/heading"], open: n[":block/open"], children: (n[KIDS] || []).map(toSeed) });
const FIXTURE = { cards: 500, sections: 8, edges: 120, nested: 0, nestedCards: 0, nestedKids: 0, kids: 1 };

function open(flags = {}) {
  noteSpeedFlags(flags);
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const seed = toSeed(bigBoardTree(FIXTURE));
  fake.seedBoard({ uid: seed.uid, string: seed.string, props: seed.props, children: seed.children });
  const real = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const lookups = [];
  let inject = null;
  // The board watch is ours to fire: every echo below is one the test hands in.
  const host = {
    ...real,
    watchBoard: (_uid, cb) => { inject = cb; return () => {}; },
    blockProps: (id) => { lookups.push(id); return real.blockProps(id); },
    blockString: (id) => { lookups.push(id); return real.blockString?.(id); },
  };
  let api = null;
  const off = extendSession((_s, a) => { api = a; });
  const session = acquireSession(seed.uid, { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  off();
  return { fake, real, host, session, api, uid: seed.uid, lookups, echo: (tree) => inject(tree) };
}

function close() {
  resetSessions();
  noteSpeedFlags(null);
}

function shape(board) {
  const body = (nodes) => (nodes || []).map((n) => [n[UID], n[STR] ?? "", n[":block/open"] !== false, body(n[KIDS])]);
  const items = [...board.items.entries()].map(([id, item]) => {
    const { content, outlineRev, laneView, laneMark, ...rest } = item;
    return [id, rest, body(content)];
  }).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const edges = [...board.edges.entries()].map(([id, edge]) => {
    const { homeFrom, homeTo, ...rest } = edge;
    return [id, rest];
  }).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const { items: _i, edges: _e, outsides: _o, followDerived: _f, ...top } = board;
  return { top, items, edges };
}

// What a full build of the session's tree gives.
function fullBuild(run) {
  return buildBoard(run.api.rawNode(run.uid), {
    resolve: (id) => { const t = run.real.blockString?.(id); return typeof t === "string" ? t : null; },
    propsOf: (id) => run.real.blockProps(id),
    knownHighlight: () => false,
    plexusApi: null,
    autoBoard: () => false,
    pdfOfPage: () => null,
  });
}

function nodesOf(root) {
  const out = new Map();
  const walk = (n) => { out.set(n[UID], n); for (const k of n[KIDS] ?? []) walk(k); };
  if (root) walk(root);
  return out;
}

const cardsOf = (session) => [...session.board.items.values()].filter((it) => it.type === "card").map((it) => it.uid);

async function idle(run) {
  await run.api.queue.idle?.();
  await run.fake.flush();
}

test("mergeIncoming: an equal tree is the base itself, a change copies only its path", () => {
  const base = cloneTree({
    [UID]: "r", [STR]: "root", [PROPS]: { plexus: { v: 2 } },
    [KIDS]: [
      { [UID]: "a", [STR]: "A", [PROPS]: { plexus: { x: 1 } }, [KIDS]: [{ [UID]: "a1", [STR]: "a1" }] },
      { [UID]: "b", [STR]: "B", [KIDS]: [{ [UID]: "b1", [STR]: "b1", [KIDS]: [] }] },
      { [UID]: "c", [STR]: "C" },
    ],
  });
  // Host trees carry undefined fields and functions, which a clone drops.
  const host = JSON.parse(JSON.stringify(base));
  host.extra = undefined;
  host.fn = () => 1;
  host[KIDS][0].junk = undefined;
  assert.equal(mergeIncoming(host, base), base);

  const changed = JSON.parse(JSON.stringify(base));
  changed[KIDS][1][KIDS][0][STR] = "b1 edited";
  const fresh = new WeakSet();
  const merged = mergeIncoming(changed, base, fresh);
  assert.notEqual(merged, base);
  assert.deepEqual(merged, cloneTree(changed));
  assert.equal(merged[KIDS][0], base[KIDS][0], "an untouched card subtree is the base's object");
  assert.equal(merged[KIDS][2], base[KIDS][2]);
  assert.notEqual(merged[KIDS][1], base[KIDS][1]);
  assert.equal(merged[PROPS], base[PROPS], "an equal field keeps the base's value");
  assert.ok(fresh.has(merged) && fresh.has(merged[KIDS]) && fresh.has(merged[KIDS][1]) && fresh.has(merged[KIDS][1][KIDS][0]));
  assert.ok(!fresh.has(merged[KIDS][0]));

  // Reordered and inserted children match by uid.
  const moved = JSON.parse(JSON.stringify(base));
  moved[KIDS].reverse();
  moved[KIDS].push({ [UID]: "d", [STR]: "D" });
  const m2 = mergeIncoming(moved, base);
  assert.deepEqual(m2, cloneTree(moved));
  assert.equal(m2[KIDS][0], base[KIDS][2]);
  assert.equal(m2[KIDS][2], base[KIDS][0]);

  // The host's tree is never kept: writing it later changes nothing merged from it.
  const before = JSON.stringify(merged);
  changed[KIDS][1][KIDS][0][STR] = "host wrote this later";
  changed[KIDS][1][KIDS].push({ [UID]: "late" });
  changed[STR] = "late";
  assert.equal(JSON.stringify(merged), before);
  // Different roots, or no base, are a plain clone.
  assert.deepEqual(mergeIncoming(changed, null), cloneTree(changed));
  assert.deepEqual(mergeIncoming({ [UID]: "x" }, base), { [UID]: "x" });
});

test("an echo equal to the board settles with no rebuild and no reads", async () => {
  const run = open();
  try {
    const { session, api } = run;
    await idle(run);
    const card = cardsOf(session)[3];
    const written = session.setColor([card], "teal");
    // The echo arrives while the write is still pending in the ledger.
    const raw0 = api.rawNode(api.uid);
    const board0 = session.board;
    const hostTree = JSON.parse(JSON.stringify(raw0));
    const skips = session.echoSkips();
    const struct = session.structuralPatchHits();
    const layout = session.layoutPatchHits();
    run.lookups.length = 0;
    let changes = 0;
    const offChange = session.on?.("change", () => { changes += 1; });
    run.echo(hostTree);
    assert.equal(session.echoSkips(), skips + 1, "the exact echo was skipped");
    assert.equal(session.structuralPatchHits(), struct, "no structural patch");
    assert.equal(session.layoutPatchHits(), layout, "no layout patch");
    assert.equal(run.lookups.length, 0, "no reads");
    assert.equal(changes, 0, "no change event");
    assert.equal(api.rawNode(api.uid), raw0, "raw kept its identity");
    assert.equal(session.board, board0, "the board is the same object");
    // The host writes its tree later: raw does not see it.
    const json = JSON.stringify(raw0);
    hostTree[STR] = "host rewrote this";
    hostTree[KIDS][0][STR] = "host rewrote this too";
    hostTree[KIDS].length = 1;
    assert.equal(JSON.stringify(api.rawNode(api.uid)), json);
    await written;
    offChange?.();
    // A second exact echo after the write settled is skipped too, and the board still equals a full build.
    run.echo(JSON.parse(JSON.stringify(api.rawNode(api.uid))));
    assert.equal(session.echoSkips(), skips + 2);
    assert.deepEqual(shape(session.board), shape(fullBuild(run)));
  } finally {
    close();
  }
});

test("an echo that differs shares the unchanged cards and never writes the tree the board was built from", async () => {
  const run = open();
  try {
    const { session, api } = run;
    await idle(run);
    const cards = cardsOf(session);
    const external = cards[10];
    const pendingProps = cards[20];
    const pendingString = cards[30];
    const deleted = cards[40];
    // Roam's view before our writes, with someone else's edit on one card.
    const stale = JSON.parse(JSON.stringify(api.rawNode(api.uid)));
    nodesOf(stale).get(external)[STR] = "edited elsewhere";
    session.setColor([pendingProps], "teal");
    session.setString(pendingString, "typed here");
    session.deleteItems([deleted]);
    const raw0 = api.rawNode(api.uid);
    const snap = JSON.stringify(raw0);
    const before = nodesOf(raw0);
    const struct = session.structuralPatchHits();
    run.lookups.length = 0;
    run.echo(stale);
    assert.equal(JSON.stringify(raw0), snap, "the tree the board was built from was written");
    const raw1 = api.rawNode(api.uid);
    assert.notEqual(raw1, raw0);
    const after = nodesOf(raw1);
    assert.equal(after.get(external)[STR], "edited elsewhere", "the other edit is in");
    assert.equal(after.get(pendingString)[STR], "typed here", "the pending string stays");
    assert.equal(after.get(pendingProps)[PROPS]?.plexus?.color, before.get(pendingProps)[PROPS]?.plexus?.color, "the pending colour stays");
    assert.ok(!after.has(deleted), "the pending delete stays");
    let shared = 0;
    for (const id of cards) {
      if (id === external || id === pendingProps || id === pendingString || id === deleted) continue;
      assert.equal(after.get(id), before.get(id), `card ${id} keeps its object`);
      shared += 1;
    }
    assert.ok(shared > 400);
    assert.equal(session.structuralPatchHits(), struct + 1, "the publish patched");
    assert.ok(run.lookups.every((id) => id === external || id === pendingProps || id === pendingString), `reads: ${run.lookups.join(",")}`);
    assert.deepEqual(shape(session.board), shape(fullBuild(run)));
    // The index is the index of the new tree.
    const ix = api.ix();
    assert.equal(ix.size, after.size);
    for (const [id, node] of after) assert.equal(ix.get(id)?.node, node);
    await idle(run);
  } finally {
    close();
  }
});

test("echoes give the same board with the speed flag on and off", async () => {
  const runOne = async (flags) => {
    const run = open(flags);
    try {
      const { session, api } = run;
      await idle(run);
      const cards = cardsOf(session);
      const shots = [];
      const stale = JSON.parse(JSON.stringify(api.rawNode(api.uid)));
      nodesOf(stale).get(cards[5])[STR] = "elsewhere";
      const w = session.setColor([cards[6]], "red");
      run.echo(JSON.parse(JSON.stringify(api.rawNode(api.uid))));
      shots.push(shape(session.board));
      run.echo(stale);
      shots.push(shape(session.board));
      await w;
      await idle(run);
      run.echo(run.real.pullBoard(run.uid, { light: true }));
      shots.push(shape(session.board));
      return shots;
    } finally {
      close();
    }
  };
  assert.deepEqual(await runOne({}), await runOne({ fastStructuralPatch: false }));
});

test("undo and redo patch the board from a shared read", async () => {
  const run = open();
  try {
    const { session, api, fake } = run;
    await idle(run);
    const cards = cardsOf(session);
    const target = cards[7];
    const x0 = session.board.items.get(target).x;
    await session.setColor([target], "teal");
    await idle(run);
    // Roam's echo of the colour, so raw matches Roam before the undo.
    run.echo(run.real.pullBoard(run.uid, { light: true }));
    const color = session.board.items.get(target).color;
    assert.ok(color);
    const before = nodesOf(api.rawNode(api.uid));
    const struct = session.structuralPatchHits();
    run.lookups.length = 0;
    await session.undo();
    assert.equal(session.structuralPatchHits(), struct + 1, "undo patched");
    assert.ok(run.lookups.every((id) => id === target), `undo reads: ${run.lookups.join(",")}`);
    assert.notEqual(session.board.items.get(target).color, color);
    assert.equal(session.board.items.get(target).x, x0);
    const afterUndo = nodesOf(api.rawNode(api.uid));
    let shared = 0;
    for (const id of cards) if (id !== target && afterUndo.get(id) === before.get(id)) shared += 1;
    assert.equal(shared, cards.length - 1, "every untouched card keeps its object");
    assert.deepEqual(shape(session.board), shape(fullBuild(run)));

    run.lookups.length = 0;
    await session.redo();
    assert.equal(session.structuralPatchHits(), struct + 2, "redo patched");
    assert.ok(run.lookups.every((id) => id === target), `redo reads: ${run.lookups.join(",")}`);
    assert.equal(session.board.items.get(target).color, color);
    assert.deepEqual(shape(session.board), shape(fullBuild(run)));
    assert.ok(fake.calls.some((c) => c[0] === "undo") && fake.calls.some((c) => c[0] === "redo"));
  } finally {
    close();
  }
});

test("undo builds the whole board again with the speed flag off", async () => {
  const run = open({ fastStructuralPatch: false });
  try {
    const { session } = run;
    await idle(run);
    const target = cardsOf(session)[7];
    await session.setColor([target], "teal");
    await idle(run);
    const struct = session.structuralPatchHits();
    await session.undo();
    assert.equal(session.structuralPatchHits(), struct);
    assert.deepEqual(shape(session.board), shape(fullBuild(run)));
  } finally {
    close();
  }
});
