// R11 W1-A: the Kanban/Table/lanes watch gap and the watch cap. A first value added under an empty bare Name::, or a
// value edited inside roam/meta::, repaints once; proxy blocks are watched; the cap counts every pull watch.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { attrWatchUids } from "../src/model/attr-model.js";
import { buildBoard } from "../src/model/board.js";
import { createAttrExtra, EXTRA_WATCH_CAP } from "../src/view/attr-extra.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-lanes.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const tick = () => new Promise((r) => setTimeout(r, 0));

test("W1-A 4: attrWatchUids: Name:: blocks with children, empty bare Name::, and inside roam/meta::", () => {
  const kids = [
    { uid: "t1", string: "Status:: Todo", kids: 0 },
    { uid: "b1", string: "Priority::", kids: 0 },
    { uid: "b2", string: "Owner::", kids: 1, children: [{ uid: "b2v", string: "[[Jane]]", kids: 0 }] },
    { uid: "r1", string: "Role:: lead", kids: 1, children: [{ uid: "r1a", string: "Since:: 2020", kids: 0 }] },
    { uid: "m1", string: "roam/meta::", kids: 2, children: [
      { uid: "m1a", string: "Phase:: One", kids: 0 },
      { uid: "m1b", string: "Area::", kids: 0 },
      { uid: "m1c", string: "Team::", kids: 1, children: [{ uid: "m1cv", string: "Blue", kids: 0 }] },
    ] },
    { uid: "p1", string: "plain text", kids: 0 },
    { uid: "p2", string: "plain with kids", kids: 2 },
  ];
  assert.deepEqual(attrWatchUids(kids, new Set()), ["b1", "b2", "r1", "m1", "m1b", "m1c"]);
  assert.deepEqual(attrWatchUids(kids, new Set(), 3), ["b1", "b2", "r1"], "max bounds the list");
  // A pass-through page marked :attr/proxy is walked like roam/meta.
  const proxied = [{ uid: "x", string: "Hidden::", kids: 1, children: [{ uid: "xa", string: "Mood::", kids: 0 }] }];
  assert.deepEqual(attrWatchUids(proxied, new Set(["Hidden"])), ["x", "xa"]);
});

// A graph of page entities with pull watches by uid; `fire(uid)` runs every watch on that block.
function watchHost(pages, { proxies = {} } = {}) {
  const watchers = new Map();
  const calls = { many: 0 };
  const host = {
    q: () => [],
    blockString: () => "",
    pageUid: (title) => `pg-${title}`,
    attrKidsMany(refs) {
      calls.many += 1;
      return new Map(refs.map((r) => [`t:${r.title}`, pages[r.title] ? structuredClone(pages[r.title]) : null]));
    },
    attrProxyUids: (ref) => proxies[ref.title] || [],
    forgetAttrKids() {},
    passThroughNames: () => new Set(),
    watchBlock(uid, cb) {
      if (!watchers.has(uid)) watchers.set(uid, new Set());
      watchers.get(uid).add(cb);
      return () => watchers.get(uid)?.delete(cb);
    },
    updateString() {},
    createBlock() {},
    group: async (fn) => fn(),
  };
  const fire = (uid) => { for (const cb of [...(watchers.get(uid) || [])]) cb(); };
  const watched = () => [...watchers.entries()].filter(([, set]) => set.size).map(([uid]) => uid).sort();
  const count = () => [...watchers.values()].reduce((n, set) => n + set.size, 0);
  return { host, calls, fire, watched, count };
}

function boardOf(titles) {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": titles.map((t, i) => ({
      ":block/uid": `pcard${String(i).padStart(4, "0")}`,
      ":block/string": `[[${t}]]`,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": i * 300, ":y": 0, ":w": 200, ":h": 100 } },
    })),
  });
}

function kanbanOn(board, host, field) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  board.plexus = { ...(board.plexus || {}), kanban: field };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board });
  view.open();
  const columnOf = (uid) => root.querySelector(`[data-uid="${uid}"]`)?.closest?.(".pxd-kanban__column")?.getAttribute("data-column") ?? null;
  return { view, columnOf };
}

test("W1-A 4: Kanban: the first value added under an empty bare Status:: repaints the card", async () => {
  const pages = { Apollo: [{ uid: "ap1", string: "Status::", kids: 0 }] };
  const g = watchHost(pages);
  const k = kanbanOn(boardOf(["Apollo"]), g.host, "Status");
  try {
    assert.equal(k.columnOf("pcard0000"), "");
    assert.ok(g.watched().includes("ap1"), "the empty bare attribute block is watched");
    pages.Apollo = [{ uid: "ap1", string: "Status::", kids: 1, children: [{ uid: "ap1v", string: "Doing", kids: 0 }] }];
    g.fire("ap1");
    await tick();
    assert.equal(k.columnOf("pcard0000"), "Doing", "the new first child is the card's column");
  } finally { k.view.dispose(); }
});

test("W1-A 4: Kanban: a value edited inside roam/meta:: repaints the card", async () => {
  const meta = (value) => [{ uid: "m1", string: "roam/meta::", kids: 1, children: [
    { uid: "m1s", string: "Status::", kids: 1, children: [{ uid: "m1v", string: value, kids: 0 }] },
  ] }];
  const pages = { Apollo: meta("Todo") };
  const g = watchHost(pages);
  const k = kanbanOn(boardOf(["Apollo"]), g.host, "Status");
  try {
    assert.equal(k.columnOf("pcard0000"), "Todo");
    assert.ok(g.watched().includes("m1s"), "the bare Status:: inside roam/meta:: is watched");
    pages.Apollo = meta("Done");
    g.fire("m1s");
    await tick();
    assert.equal(k.columnOf("pcard0000"), "Done");
  } finally { k.view.dispose(); }
});

test("W1-A 5: the proxy blocks that stand for an entity are watched and repaint the card", async () => {
  const pages = { Apollo: [{ uid: "own", string: "Status:: Todo", kids: 0 }] };
  const g = watchHost(pages, { proxies: { Apollo: ["px1"] } });
  const k = kanbanOn(boardOf(["Apollo"]), g.host, "Status");
  try {
    assert.ok(g.watched().includes("px1"));
    pages.Apollo = [{ uid: "own", string: "Status:: Done", kids: 0 }];
    g.fire("px1");
    await tick();
    assert.equal(k.columnOf("pcard0000"), "Done");
  } finally { k.view.dispose(); }
});

test("W1-A 4: the Kanban/Table watch cap counts every pull watch, not entities", () => {
  const pages = {};
  const titles = [];
  for (let i = 0; i < 150; i += 1) {
    const t = `Page ${i}`;
    titles.push(t);
    pages[t] = [
      { uid: `a${i}`, string: "Status::", kids: 0 },
      { uid: `b${i}`, string: "Owner::", kids: 0 },
      { uid: `c${i}`, string: "Area::", kids: 0 },
    ];
  }
  const g = watchHost(pages);
  const extra = createAttrExtra(g.host, { onChange() {} });
  extra.load(boardOf(titles));
  assert.equal(extra.watchCount(), EXTRA_WATCH_CAP, "150 entities x 4 watches stop at the cap");
  assert.equal(g.count(), EXTRA_WATCH_CAP, "and the host holds exactly that many");
  extra.clear();
  assert.equal(g.count(), 0);
  assert.equal(extra.watchCount(), 0);
});

const card = (uid, string, x, y) => ({ uid, string, props: { plexus: { x, y, w: 120, h: 60 } }, children: [] });
const lane = (children) => ({
  uid: "L",
  string: "Lane",
  props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: "Priority", bands: ["High", "Low"] } },
  children,
});

test("W1-A 4: lanes watch an empty bare Priority:: and the attributes inside roam/meta::", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Apollo", uid: "pgApollo", children: [{ uid: "ap1", string: "Priority::" }] });
  fake.seedPage({ title: "Gemini", uid: "pgGemini", children: [
    { uid: "gm", string: "roam/meta::", children: [{ uid: "gms", string: "Priority::", children: [{ uid: "gmv", string: "High" }] }] },
  ] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("p", "[[Apollo]]", 20, 40), card("q", "[[Gemini]]", 200, 40)])] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  await fake.flush();
  const uids = new Set(fake.watchList().map((w) => w.uid));
  assert.ok(uids.has("ap1"), "the empty bare Priority:: is watched");
  assert.ok(uids.has("gms"), "the Priority:: inside roam/meta:: is watched");
  assert.ok(session.board.items.get("p").laneMark?.none);
});

test("W1-A 4: the lane watch cap counts every pull watch", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  const cards = [];
  for (let i = 0; i < 150; i += 1) {
    fake.seedPage({ title: `Lane page ${i}`, uid: `lp${i}`, children: [
      { uid: `la${i}`, string: "Priority::" },
      { uid: `lb${i}`, string: "Owner::" },
      { uid: `lc${i}`, string: "Area::" },
    ] });
    cards.push(card(`c${i}`, `[[Lane page ${i}]]`, 10 + (i % 10) * 50, 10 + Math.floor(i / 10) * 15));
  }
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane(cards)] });
  const before = fake.watchCount();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  acquireSession("BRD", { host, linkDelay: 0 });
  await fake.flush();
  const laneWatches = fake.watchList().filter((w) => /^(lp|la|lb|lc)\d+$/.test(w.uid)).length;
  assert.ok(fake.watchCount() > before, "lanes watch something");
  assert.equal(laneWatches, 400, "150 entities x 4 blocks stop at 400 pull watches");
});
