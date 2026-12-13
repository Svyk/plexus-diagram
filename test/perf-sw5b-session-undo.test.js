// SW5-B: session, edit and undo hot paths on a big board. Unchanged connections keep their objects (no label read),
// diffQuick compares without JSON text, parseEdgeLabel / readPlexus / plainKeys take allocation-free paths, a host
// tree merged again passes its known blocks on identity, and a split watch's refresh keeps unchanged blocks and does
// not publish the same change twice.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { bigBoardTree } from "../src/model/stress-board.js";
import { buildBoard } from "../src/model/board.js";
import { ARROWS, parseEdgeLabel, plainKeys, readPlexus, splitEdgeString } from "../src/model/schema.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, extendSession, mergeIncoming, resetSessions, sameJsonValue } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const UID = ":block/uid";
const STR = ":block/string";
const KIDS = ":block/children";
const toSeed = (n) => ({ uid: n[UID], string: n[STR], props: n[":block/props"] ? { plexus: n[":block/props"].plexus } : undefined, heading: n[":block/heading"], open: n[":block/open"], children: (n[KIDS] || []).map(toSeed) });

// ---- reference copies of the code before SW5-B ----
const TOKENS = Object.values(ARROWS);
function parseEdgeLabelRef(s, srcRef, dstRef) {
  const str = String(s ?? "").trim();
  if (srcRef && dstRef) {
    let rest = null;
    for (const a of TOKENS) {
      const prefix = `${srcRef} ${a} `;
      if (str.startsWith(prefix)) { rest = str.slice(prefix.length); break; }
    }
    if (rest !== null) {
      if (rest === dstRef) return "";
      for (const b of TOKENS) {
        const suffix = ` ${b} ${dstRef}`;
        if (rest.endsWith(suffix)) return rest.slice(0, rest.length - suffix.length).trim();
      }
    }
  }
  const split = splitEdgeString(str);
  if (split) return split.label;
  let out = str;
  for (const token of [srcRef, dstRef, ...TOKENS]) if (token) out = out.split(token).join(" ");
  return out.replace(/\s+/g, " ").trim();
}
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function plainKeysRef(value) {
  if (Array.isArray(value)) return value.map(plainKeysRef);
  if (isObj(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = plainKeysRef(v);
    return out;
  }
  return value;
}
function readPlexusRef(props) {
  if (!isObj(props)) return null;
  const plexus = plainKeysRef(props).plexus;
  return isObj(plexus) ? plexus : null;
}

// A small deterministic generator.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("parseEdgeLabel equals the reference on generated arrow strings", () => {
  const r = rng(7);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const refs = ["((abc))", "((x-1))", "[[Page A]]", "[[A → B]]", "[[]]", "((a))", "", "[[Page A]] "];
  const labels = ["", "rel", "two words", "  padded  ", "→", "a → b", "((abc))", "[[Page A]]", "x ↔ y"];
  const arrows = [...TOKENS, "->", ""];
  let n = 0;
  for (let i = 0; i < 6000; i += 1) {
    const src = pick(refs);
    const dst = pick(refs);
    const a1 = pick(arrows);
    const a2 = pick(arrows);
    const label = pick(labels);
    const shape = Math.floor(r() * 5);
    let s;
    if (shape === 0) s = `${src} ${a1} ${dst}`;
    else if (shape === 1) s = `${src} ${a1} ${label} ${a2} ${dst}`;
    else if (shape === 2) s = `  ${src} ${a1}${label}${a2} ${dst}  `;
    else if (shape === 3) s = `${label}`;
    else s = `${src}${a1}${dst}`;
    const sr = r() < 0.85 ? src : pick(refs);
    const dr = r() < 0.85 ? dst : pick(refs);
    assert.equal(parseEdgeLabel(s, sr, dr), parseEdgeLabelRef(s, sr, dr), JSON.stringify([s, sr, dr]));
    n += 1;
  }
  for (const s of [null, undefined, 3, "((a)) → ((b))", "((a)) → label → ((b))", "((a)) ↔ l ↔ ((b))", "((a)) — ((b))"]) {
    assert.equal(parseEdgeLabel(s, "((a))", "((b))"), parseEdgeLabelRef(s, "((a))", "((b))"));
  }
  assert.ok(n === 6000);
});

test("readPlexus and plainKeys equal the reference (colon keys, both keys, arrays, non-objects)", () => {
  const cases = [
    undefined, null, 3, "s", [], { plexus: { x: 1 } }, { ":plexus": { ":x": 1, y: [{ ":z": 2 }] } },
    { plexus: { a: 1 }, ":plexus": { b: 2 } }, { ":plexus": { b: 2 }, plexus: { a: 1 } }, { plexus: [1, 2] },
    { plexus: null }, { other: 1 }, { ":other": { ":deep": true }, plexus: { type: "edge", via: [{ x: 1, y: 2 }] } },
    { 1: "n", plexus: { 2: "m" } },
  ];
  for (const c of cases) {
    assert.deepStrictEqual(readPlexus(c), readPlexusRef(c), JSON.stringify(c));
    assert.deepStrictEqual(plainKeys(c), plainKeysRef(c), JSON.stringify(c));
  }
  // A fresh copy every call: callers may write it.
  const props = { plexus: { x: 1 } };
  assert.notEqual(readPlexus(props), props.plexus);
  assert.notEqual(readPlexus(props), readPlexus(props));
});

test("sameJsonValue is JSON text equality, written nowhere", () => {
  const values = [
    1, 2, "1", null, undefined, NaN, Infinity, true, [], {}, [1, undefined], [1, null], { a: 1 }, { a: 1, b: undefined },
    { b: 2, a: 1 }, { a: 1, b: 2 }, { a: () => 1 }, { a: [1, { b: NaN }] }, { a: [1, { b: null }] }, { d: new Date(9) },
    { d: new Date(9).toISOString() }, { m: new Map([[1, 2]]) }, { m: {} }, [[]], [{}], { x: { y: { z: [1, 2, 3] } } },
    { x: { y: { z: [1, 2, 4] } } }, new Number(3), 3, { content: [1], a: 1 }, { a: 1 },
  ];
  for (const a of values) {
    for (const b of values) {
      assert.equal(sameJsonValue(a, b), JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
  // The item-body form: one top-level key set aside on both sides.
  assert.equal(sameJsonValue({ a: 1, content: [1], b: 2 }, { a: 1, content: [9], b: 2 }, false, "content"), true);
  assert.equal(sameJsonValue({ a: 1, content: [1], b: 2 }, { a: 1, b: 3 }, false, "content"), false);
  assert.equal(sameJsonValue({ content: 1, a: 1 }, { a: 1, content: 2 }, false, "content"), true);
});

// ---- the session on a big board ----
const BIG = { cards: 1200, sections: 40, edges: 1800, nested: 0, nestedCards: 0, nestedKids: 0, kids: 2 };

function openBig(spec = BIG) {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const seed = toSeed(bigBoardTree(spec));
  fake.seedBoard({ uid: seed.uid, string: seed.string, props: seed.props, children: seed.children });
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  let api = null;
  const off = extendSession((_s, a) => { api = a; });
  const session = acquireSession(seed.uid, { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  off();
  return { fake, host, session, api, uid: seed.uid, restore };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
async function quiet(session) {
  let last = -1;
  for (let i = 0, same = 0; i < 100 && same < 3; i += 1) {
    await settle();
    const now = session.board.edges.size * 100000 + session.board.items.size;
    same = now === last ? same + 1 : 0;
    last = now;
  }
}
const edgeShape = (edge) => {
  const { homeFrom, homeTo, ...rest } = edge;
  return rest;
};
function sameAsFullBuild(api, session, label) {
  const full = buildBoard(api.rawNode(api.uid), { resolve: () => null, propsOf: () => null });
  assert.equal(session.board.edges.size, full.edges.size, `${label}: edge count`);
  for (const [id, edge] of full.edges) {
    const got = session.board.edges.get(id);
    assert.ok(got, `${label}: edge ${id}`);
    assert.deepEqual(edgeShape(got), edgeShape(edge), `${label}: edge ${id}`);
  }
}

test("a new card, a new connection and an undo keep every untouched connection object (no label read again)", async () => {
  const { session, api, restore } = openBig();
  try {
    await quiet(session);
    const before = new Map(session.board.edges);
    const ids = [...session.board.items.values()].filter((i) => i.type === "card").map((i) => i.uid);

    await session.createCard({ x: 90000, y: 90000, string: "new card" });
    await quiet(session);
    let kept = 0;
    for (const [id, edge] of before) if (session.board.edges.get(id) === edge) kept += 1;
    assert.equal(kept, before.size, "a card that touches no connection keeps all of them");
    sameAsFullBuild(api, session, "add card");

    const edgesBefore = new Map(session.board.edges);
    await session.addEdge({ from: ids[3], to: ids[700] });
    await quiet(session);
    assert.equal(session.board.edges.size, edgesBefore.size + 1);
    kept = 0;
    for (const [id, edge] of edgesBefore) if (session.board.edges.get(id) === edge) kept += 1;
    assert.equal(kept, edgesBefore.size, "a new connection rebuilds only itself");
    sameAsFullBuild(api, session, "connect");

    const afterConnect = new Map(session.board.edges);
    await session.undo();
    await quiet(session);
    assert.equal(session.board.edges.size, edgesBefore.size, "undo took the connection away");
    kept = 0;
    for (const [id, edge] of edgesBefore) if (session.board.edges.get(id) === afterConnect.get(id)) kept += 1;
    assert.ok(kept >= edgesBefore.size - 2, `undo kept ${kept} of ${edgesBefore.size} connection objects`);
    sameAsFullBuild(api, session, "undo");

    await session.redo();
    await quiet(session);
    assert.equal(session.board.edges.size, edgesBefore.size + 1, "redo put it back");
    sameAsFullBuild(api, session, "redo");
  } finally {
    restore();
  }
});

test("a connection whose card changes its ref is read again; its neighbours are not", async () => {
  const { session, api, restore } = openBig({ ...BIG, cards: 300, sections: 10, edges: 400 });
  try {
    await quiet(session);
    const edge = [...session.board.edges.values()].find((e) => e.valid);
    const other = [...session.board.edges.values()].find((e) => e.valid && e.from !== edge.from && e.to !== edge.from && e.from !== edge.to && e.to !== edge.to);
    const before = new Map(session.board.edges);
    // A card that is now a page ref: the connections that end at it get a new label read (semanticRef changed).
    await session.setString(edge.from, "[[SW5B target page]]");
    await quiet(session);
    sameAsFullBuild(api, session, "card turned page ref");
    assert.equal(session.board.edges.get(other.uid), before.get(other.uid), "an untouched connection keeps its object");
  } finally {
    restore();
  }
});

test("diffQuick marks only what changed after a card edit (no JSON text)", async () => {
  const { session, restore } = openBig({ ...BIG, cards: 300, sections: 10, edges: 400 });
  try {
    await quiet(session);
    const card = [...session.board.items.values()].find((i) => i.type === "card");
    const seen = [];
    session.on?.("change", (d) => seen.push(d));
    const stringify = JSON.stringify;
    let calls = 0;
    JSON.stringify = (...args) => { calls += 1; return stringify(...args); };
    try {
      await session.setString(card.uid, "edited once");
    } finally {
      JSON.stringify = stringify;
    }
    await quiet(session);
    assert.ok(seen.some((d) => d.dirty?.has?.(card.uid)), "the edited card is dirty");
    for (const d of seen) assert.ok(d.dirty.size <= 3, `a one-card edit dirtied ${d.dirty.size}`);
    assert.ok(calls < 200, `the edit stringified ${calls} values`);
  } finally {
    restore();
  }
});

test("mergeIncoming with a memo: a known host block passes on identity, a block the host wrote in place does not", () => {
  const owned = new WeakSet();
  const memo = { map: new WeakMap(), frozen: (n) => !owned.has(n) };
  const host = {
    [UID]: "r", [STR]: "root", [KIDS]: [
      { [UID]: "a", [STR]: "A", ":block/props": { plexus: { x: 1 } }, [KIDS]: [{ [UID]: "a1", [STR]: "a one" }] },
      { [UID]: "b", [STR]: "B", ":block/props": { plexus: { x: 2 } } },
    ],
  };
  const base = structuredClone(host);
  assert.equal(mergeIncoming(host, base, null, memo), base);
  assert.equal(mergeIncoming(host, base, null, memo), base, "again, from the memo");
  // The host writes a string in place (split watch, card cache): the merge sees it.
  host[KIDS][0][KIDS][0][STR] = "a one, typed";
  const merged = mergeIncoming(host, base, null, memo);
  assert.notEqual(merged, base);
  assert.equal(merged[KIDS][0][KIDS][0][STR], "a one, typed");
  assert.equal(merged[KIDS][1], base[KIDS][1], "the untouched block is shared");
  // A block made since the last build may be written in place: never answered from the memo.
  const live = { [UID]: "z", [STR]: "Z" };
  const zHost = { [UID]: "z", [STR]: "Z" };
  owned.add(live);
  assert.equal(mergeIncoming(zHost, live, null, memo), live);
  live[STR] = "changed in place";
  assert.notEqual(mergeIncoming(zHost, live, null, memo), live);
  // New props object with equal values: equal by value, then by reference.
  host[KIDS][1][":block/props"] = { plexus: { x: 2 } };
  const again = mergeIncoming(host, merged, null, memo);
  assert.equal(again[KIDS][1], merged[KIDS][1]);
  host[KIDS][1][":block/props"] = { plexus: { x: 3 } };
  const moved = mergeIncoming(host, again, null, memo);
  assert.deepEqual(moved[KIDS][1][":block/props"], { plexus: { x: 3 } });
});

// ---- split watch: refresh and its echo ----
const SECTIONS = 16;
const CARDS = 70;
function seedSplit(fake) {
  const children = [];
  for (let s = 0; s < SECTIONS; s += 1) {
    const kids = [];
    for (let c = 0; c < CARDS; c += 1) {
      kids.push({ uid: `c${s}x${c}`, string: `card ${s}.${c}`, props: { plexus: { type: "card", x: c * 10, y: 0, w: 200, h: 100 } }, children: [{ uid: `k${s}x${c}`, string: `kid ${s}.${c}` }] });
    }
    children.push({ uid: `s${s}`, string: `Section ${s}`, props: { plexus: { type: "section", x: 0, y: s * 1000, w: 900, h: 800 } }, children: kids });
  }
  children.push({ uid: "edges1", string: "Connections", props: { plexus: { type: "edges" } }, children: Array.from({ length: 30 }, (_, i) => ({ uid: `e${i}`, string: "[[a]] → x → [[b]]", props: { plexus: { type: "edge", from: `c0x${i}`, to: `c1x${i}` } } })) });
  fake.seedBoard({ uid: "big1", props: { plexus: { v: 2 } }, children });
}
const find = (n, id) => {
  if (!n) return null;
  if (n[UID] === id) return n;
  for (const k of n[KIDS] || []) { const hit = find(k, id); if (hit) return hit; }
  return null;
};

test("split watch: refresh keeps unchanged blocks; its change is published once; an unchanged refresh publishes nothing", async () => {
  const fake = createFakeRoam({ echoDelay: 1 });
  fake.roamWatch = true;
  seedSplit(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.pullBoard("big1");
  const trees = [];
  const off = host.watchBoard("big1", (t) => trees.push(t));
  try {
    const t1 = host.pullBoard("big1", { light: true });
    const t2 = host.pullBoard("big1", { light: true });
    assert.equal(find(t2, "c5x5"), find(t1, "c5x5"), "an unchanged card is the same block in both trees");
    assert.equal(find(t2, "s5"), find(t1, "s5"), "an unchanged section is the same block");
    await fake.flush();
    assert.equal(trees.length, 0, "nothing changed: nothing published");

    // A change read by a light pull (an undo's repull) before Roam's watch runs: the watch publishes it once.
    await fake.api.data.block.update({ block: { uid: "c3x4", string: "card edited" } });
    const t3 = host.pullBoard("big1", { light: true });
    assert.equal(find(t3, "c3x4")[STR], "card edited");
    assert.equal(find(t3, "c9x9"), find(t1, "c9x9"), "the other sections' cards stay shared");
    await fake.flush();
    assert.equal(trees.length, 1, "subscribers still get the change once");
    assert.equal(find(trees[0], "c3x4")[STR], "card edited");
    await fake.flush();
    assert.equal(trees.length, 1);

    // A plain write with no refresh: published once, as before.
    await fake.api.data.block.update({ block: { uid: "c7x1", string: "card seven" } });
    await fake.flush();
    assert.equal(trees.length, 2);
    assert.equal(find(trees[1], "c7x1")[STR], "card seven");
    assert.equal(find(trees[1], "c3x4")[STR], "card edited");

    // SW5-Review #1: a 4th-level child added under a why note (edges -> edge -> why -> child) still publishes.
    await fake.api.data.block.create({ location: { "parent-uid": "e0", order: "last" }, block: { uid: "why0", string: "Why note" } });
    await fake.flush();
    const afterWhy = trees.length;
    await fake.api.data.block.create({ location: { "parent-uid": "why0", order: "last" }, block: { uid: "whykid0", string: "detail" } });
    await fake.flush();
    assert.equal(trees.length, afterWhy + 1, "adding a child under a why note publishes");
    assert.equal(find(trees[trees.length - 1], "why0")?.[KIDS]?.length, 1);

    // SW5-Review #2: an external edit whose string was already patched in place on the cached block still publishes
    // when Roam's container watch fires (only echoes of refresh() itself are skipped).
    const cachedCard = find(trees[trees.length - 1], "c8x2");
    assert.ok(cachedCard);
    cachedCard[STR] = "patched in place";
    const beforeExt = trees.length;
    await fake.api.data.block.update({ block: { uid: "c8x2", string: "patched in place" } });
    await fake.flush();
    assert.equal(trees.length, beforeExt + 1, "external edit is not swallowed even if cached node string matched");
  } finally {
    off();
  }
});

test("undo and redo of a connection on a big board stay fast (session side)", async () => {
  const { session, restore } = openBig();
  try {
    await quiet(session);
    const ids = [...session.board.items.values()].filter((i) => i.type === "card").map((i) => i.uid);
    const times = [];
    for (let i = 0; i < 3; i += 1) {
      await session.addEdge({ from: ids[i], to: ids[i + 400] });
      await quiet(session);
      let t0 = performance.now();
      await session.undo();
      times.push(performance.now() - t0);
      await quiet(session);
      t0 = performance.now();
      await session.redo();
      times.push(performance.now() - t0);
      await quiet(session);
    }
    times.sort((a, b) => a - b);
    const median = times[times.length >> 1];
    // The fake Roam's own undo (a structuredClone of the whole graph) is most of this; the budget is generous for CI.
    assert.ok(median < (process.env.CI ? 1200 : 600), `undo/redo median ${median.toFixed(1)} ms`);
  } finally {
    restore();
  }
});
