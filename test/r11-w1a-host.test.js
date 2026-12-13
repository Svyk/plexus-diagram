// R11 W1-A host polish: the proxy lookup is bounded before the cap and names the proxy blocks for watching; export's
// block-tree pull is as deep as what it prints; a page card's page watch reads the board's links again only when a
// ref on the page came or went. Fake Roam and stubs only.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost, treePattern } from "../src/host/roam.js";
import { assertionsOf, pageRefsChanged, refSignature, setAttrOptions } from "../src/model/attr-model.js";
import { MD_KIDS_DEPTH, MD_KIDS_LIMIT } from "../src/model/export.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => setAttrOptions({ commaRefs: false, remoteProxies: false }));

function proxyFake(rowsFor) {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Apollo", uid: "pageApollo", children: [{ uid: "own", string: "Status:: Active" }] });
  const kids = [];
  for (let i = 0; i < 30; i += 1) kids.push({ uid: `px${i}`, string: "[[Apollo]]", children: [{ uid: `px${i}a`, string: `Note${i}:: x` }] });
  fake.seedPage({ title: "Daily", uid: "daily", children: kids });
  const seen = [];
  fake.setQ((q, ...args) => {
    const s = String(q);
    if (s.includes(":attr/proxy")) return [];
    if (s.includes(":block/refs")) { seen.push({ q: s, args }); return rowsFor(args); }
    return [];
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host, seen };
}

test("W1-A 5: the proxy query asks only for strings short enough to be the bare ref, and stops walking at the cap", () => {
  let walked = 0;
  const rows = function* () {
    for (let i = 0; i < 1000; i += 1) { walked += 1; yield [i < 30 ? `px${i}` : `m${i}`, "[[Apollo]]"]; }
  };
  const { host, seen } = proxyFake(() => rows());
  setAttrOptions({ remoteProxies: true });
  const kids = host.attrKids({ title: "Apollo" });
  assert.equal(seen.length, 1);
  assert.match(seen[0].q, /\(count \?s\) \?n\] \[\(<= \?n \?max\)\]/, "the length filter runs inside the query");
  assert.deepEqual(seen[0].args, ["Apollo", "Apollo".length + 5 + 64]);
  assert.ok(walked <= 21, `walked ${walked} rows for a cap of 20`);
  const names = assertionsOf(kids).map((a) => a.name);
  assert.equal(names[0], "Status");
  assert.equal(names.length, 21, "its own attribute and 20 proxies'");
});

test("W1-A 5: attrProxyUids names the proxy blocks the last read found, and nothing with the setting off", () => {
  const { host, seen } = proxyFake(() => [["px1", "[[Apollo]]"], ["px2", "#Apollo"], ["m", "Met [[Apollo]]"]]);
  assert.deepEqual(host.attrProxyUids({ title: "Apollo" }), []);
  setAttrOptions({ remoteProxies: true });
  host.attrKids({ title: "Apollo" });
  const q = seen.length;
  assert.deepEqual(host.attrProxyUids({ title: "Apollo" }), ["px1", "px2"]);
  assert.equal(seen.length, q, "no query of its own");
  setAttrOptions({ remoteProxies: false });
  assert.deepEqual(host.attrProxyUids({ title: "Apollo" }), []);
});

test("W1-A 7: pullTree pulls only the levels it keeps; export prints three levels, 200 blocks", () => {
  assert.equal(MD_KIDS_DEPTH, 3);
  assert.equal(MD_KIDS_LIMIT, 200);
  assert.equal((treePattern(3).match(/:block\/children/g) || []).length, 3);
  assert.ok(!treePattern(3).includes("..."), "no recursive pull");
  assert.ok(treePattern(99).includes("..."), "past the bounded depths the board pattern stays");
  const fake = createFakeRoam();
  const deep = (d) => (d > 6 ? [] : [{ uid: `d${d}`, string: `level ${d}`, children: deep(d + 1) }]);
  fake.seedPage({ title: "Deep", uid: "deep", children: [{ uid: "top", string: "top", children: deep(1) }] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.pullLog = [];
  const tree = host.pullTree("top", MD_KIDS_DEPTH, MD_KIDS_LIMIT);
  const pulled = fake.pullLog.filter((p) => JSON.stringify(p.entity).includes("top"));
  assert.equal(pulled.length, 1);
  assert.equal((pulled[0].pattern.match(/:block\/children/g) || []).length, 3);
  assert.ok(!pulled[0].pattern.includes("..."));
  assert.equal(tree[0].uid, "d1");
  assert.equal(tree[0].children[0].children[0].uid, "d3");
  assert.deepEqual(tree[0].children[0].children[0].children, [], "three levels kept");
});

test("W1-A 6: refSignature changes when a ref or an attribute comes or goes, not for plain text", () => {
  const page = (strings) => ({ ":block/uid": "pg", ":block/children": strings.map((s, i) => ({ ":block/uid": `b${i}`, ":block/string": s })) });
  const base = refSignature(page(["Status:: Todo", "plain words"]));
  assert.equal(refSignature(page(["Status:: Todo", "plain words, more of them"])), base);
  assert.notEqual(refSignature(page(["Status:: Todo", "plain words", "Owner:: [[Jane]]"])), base);
  assert.notEqual(refSignature(page(["Status:: Todo", "plain [[Jane]] words"])), base);
  assert.notEqual(refSignature(page(["Status:: Todo", "plain ((abcdefghi)) words"])), base);
});

test("W1-A 6: pageRefsChanged: the first fire compares with Roam's before pull; later fires with the last one", () => {
  const memo = new Map();
  const a = { ":block/children": [{ ":block/uid": "b0", ":block/string": "Status:: Todo" }] };
  const typed = { ":block/children": [{ ":block/uid": "b0", ":block/string": "Status:: Todo" }, { ":block/uid": "b1", ":block/string": "typing" }] };
  const owner = { ":block/children": [...typed[":block/children"], { ":block/uid": "b2", ":block/string": "Owner:: [[Jane]]" }] };
  assert.equal(pageRefsChanged(memo, "Gamma", typed, a), false, "plain typing reads nothing");
  assert.equal(pageRefsChanged(memo, "Gamma", owner, null), true, "a new Owner:: [[Jane]] reads the links again");
  assert.equal(pageRefsChanged(memo, "Gamma", owner, null), false);
  assert.equal(pageRefsChanged(new Map(), "Beta", owner, null), true, "with no baseline it counts as a change");
});

test("W1-A 6: a page card's page watch hands the title and Roam's after and before pulls to onPageWatch", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const handlers = new Map();
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.textContent = `live:${uid}`; },
    unmount() {},
    renderPage() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageOutline: (title) => ({ uid: `uid-${title}`, exists: true, blocks: [{ uid: "r1", string: "row", children: [] }] }),
    pageUid: (t) => `uid-${t}`,
    openPage() {},
    watchPage(title, cb) { handlers.set(title, cb); return () => handlers.delete(title); },
  };
  const heard = [];
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer);
  doc.body.append(itemsLayer);
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later(fn, ms) { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    frame() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, onPageWatch: (...args) => heard.push(args) });
  try {
    const board = buildBoard({
      ":block/uid": "board0001",
      ":block/string": "{{[[diagram]]:Test}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [{ ":block/uid": "pg0000001", ":block/string": "[[Gamma]]", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 360, ":h": 480 } }, ":block/children": [] }],
    });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -1e4, y: -1e4, w: 2e4, h: 2e4 }, zoom: 1, tier: "detail" });
    let guard = 0;
    while (idleQueue.length && guard++ < 400) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
    assert.ok(handlers.has("Gamma"), "the page card watches its page");
    const after = { ":block/uid": "uid-Gamma" };
    const before = { ":block/uid": "uid-Gamma", old: true };
    handlers.get("Gamma")(after, before);
    assert.deepEqual(heard, [["Gamma", after, before]]);
  } finally { r.dispose(); restore(); }
});

test("W1-A 6: host.watchPage passes Roam's before pull as the second argument", () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Gamma", uid: "pgGamma", children: [{ uid: "g1", string: "Status:: Todo" }] });
  const pageCbs = [];
  const add = fake.api.data.addPullWatch.bind(fake.api.data);
  fake.api.data.addPullWatch = (pattern, entity, cb, ...rest) => {
    if (String(entity).includes(":node/title")) pageCbs.push(cb);
    return add(pattern, entity, cb, ...rest);
  };
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const got = [];
  const off = host.watchPage("Gamma", (...args) => got.push(args));
  assert.equal(pageCbs.length, 1, "a page watch is registered");
  const before = { ":block/uid": "pgGamma", n: 1 };
  const after = { ":block/uid": "pgGamma", n: 2 };
  pageCbs[0](before, after);
  assert.deepEqual(got, [[after, before]]);
  off();
});
