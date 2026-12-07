import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import {
  CARD_KEYS, createAtlasActions, insertOrderOf, LABELS, plexusForBoard, plexusForPage,
} from "../src/model/atlas-actions.js";

const NESTED_PLEXUS = { v: 2, x: 10, y: 20, w: 300, h: 200, color: "teal", src: "page:abc", head: "h1", day: "2026-12-01", bg: "dots", pinned: true, follow: { kind: "page", uid: "zz" }, unknownKey: "keep" };

function seed(fake) {
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Reading list",
    uid: "rlPage001",
    children: [
      { uid: "rlIntro01", string: "intro" },
      {
        uid: "brdRead01",
        string: "{{[[diagram]]:Reading list}}",
        props: { plexus: { v: 2 } },
        children: [
          { uid: "card0001", string: "a card", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
          { uid: "brdNest01", string: "{{[[diagram]]:Nested}}", props: { plexus: NESTED_PLEXUS }, children: [{ uid: "nestKid1", string: "inside" }] },
          { uid: "conn0001", string: "Connections", props: { plexus: { type: "edges" } } },
        ],
      },
      { uid: "rlOutro1", string: "outro" },
    ],
  });
  fake.seedPage({
    title: "Brownies",
    uid: "brwPage01",
    children: [
      { uid: "brdBrown1", string: "{{[[diagram]]:Brownies}}", props: { plexus: { v: 2, bg: "grid" } } },
      { uid: "brdEmpty1", string: "{{[[diagram]]}}", children: [{ uid: "emptyKid", string: "a note" }] },
      { uid: "brdRestr1", string: "{{[[diagram]]:Restored}}", props: { plexus: { native: true } } },
      { uid: "brdFollw1", string: "{{[[diagram]]:Follows}}", props: { plexus: { v: 2, follow: { kind: "page", uid: "pg1" } } } },
      { uid: "plainBlk1", string: "{{[[diagram]]:Plain}}" },
    ],
  });
  fake.seedBoard({
    uid: "brdNatve1",
    string: "{{[[diagram]]:Native}}",
    parent: "brwPage01",
    children: [{ uid: "natKid01", string: "node" }],
    diagram: { nodes: [{ id: 1, blockUid: "natKid01", data: JSON.stringify({ position: { x: 0, y: 0 } }) }], edges: [] },
  });
}

async function setup({ settings = {}, minis = false } = {}) {
  const fake = createFakeRoam({ pullMany: true });
  seed(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const timers = { idle: (fn) => { fn(); return () => {}; } };
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  await index.refresh();
  if (minis) index.ensureMinis(index.entries().map((e) => e.uid));
  const touched = [];
  const touch = index.touch;
  index.touch = (uid) => { touched.push(uid); touch(uid); };
  const actions = createAtlasActions({ host, index, settings });
  fake.clearLog();
  return { fake, host, index, actions, touched };
}

const writes = (fake) => fake.writesLog().map((e) => (e[0] === "update" ? ["update", e[1], e[2].props ? { plexus: e[2].props.plexus ?? null } : { open: e[2].open }] : e));
const snapshot = (fake, uids) => Object.fromEntries(uids.map((u) => [u, { ...fake.block(u), children: undefined }]));

test("leaving keys: to a board only x, y and the follow-origin keys change; to a page every card key goes", () => {
  const onBoard = plexusForBoard(NESTED_PLEXUS, { x: 512.04, y: -3 });
  assert.deepEqual(onBoard, { v: 2, x: 512, y: -3, w: 300, h: 200, color: "teal", bg: "dots", pinned: true, follow: { kind: "page", uid: "zz" }, unknownKey: "keep" });
  assert.deepEqual(plexusForBoard(null, { x: 0, y: 0 }), { x: 0, y: 0, w: 320, h: 220 });
  const off = plexusForPage(NESTED_PLEXUS);
  assert.deepEqual(off, { plexus: { v: 2, bg: "dots", follow: { kind: "page", uid: "zz" }, unknownKey: "keep" }, changed: true });
  assert.deepEqual(plexusForPage({ x: 1, y: 2 }), { plexus: null, changed: true });
  assert.deepEqual(plexusForPage({ v: 2 }), { plexus: { v: 2 }, changed: false });
  assert.deepEqual(plexusForPage(null), { plexus: null, changed: false });
  for (const k of ["x", "y", "w", "h", "color", "collapsed", "pinned", "kids", "look", "fontSize", "textColor", "align", "fill", "border", "landmark", "glyph", "size", "fixedH"]) assert.ok(CARD_KEYS.includes(k), k);
});

test("insertOrderOf puts a new child before the Connections, snapshots, regions or trails container", () => {
  const k = (uid, order, type) => ({ ":block/uid": uid, ":block/order": order, ...(type ? { ":block/props": { ":plexus": { ":type": type } } } : {}) });
  assert.equal(insertOrderOf([k("a", 0), k("c", 2, "edges"), k("b", 1)]), 2);
  assert.equal(insertOrderOf([k("a", 0), k("t", 1, "trails")]), 1);
  assert.equal(insertOrderOf([k("a", 0)]), "last");
  assert.equal(insertOrderOf([]), "last");
});

test("canDrop answers from the index: targets, refusals and labels", async () => {
  const { actions } = await setup({ minis: true });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdBrown1" }), { ok: true, label: "Move into Brownies" });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdNest01" }), { ok: false, label: "" });
  assert.deepEqual(actions.canDrop("brdRead01", { type: "board", uid: "brdNest01" }), { ok: false, label: LABELS.intoItself });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdFollw1" }), { ok: false, label: LABELS.follows });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdNatve1" }), { ok: false, label: LABELS.convertFirst });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdRestr1" }), { ok: false, label: LABELS.convertFirst });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "board", uid: "brdRead01" }), { ok: false, label: "Already in Reading list" });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", uid: "brwPage01" }), { ok: true, label: "Move to page Brownies" });
  assert.deepEqual(actions.canDrop("brdBrown1", { type: "page", uid: "brwPage01" }), { ok: false, label: "Already on Brownies" });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "out" }), { ok: true, label: "Move out to Reading list" });
  assert.deepEqual(actions.canDrop("brdBrown1", { type: "out" }), { ok: false, label: "" });
  for (const type of ["year", "month", "namespace", "recent"]) assert.equal(actions.canDrop("brdNest01", { type }).ok, false);
});

test("drop on a v2 board: one move before nothing (last), one props write with the new spot; Undo restores exactly", async () => {
  const { fake, index, actions, touched } = await setup();
  const before = snapshot(fake, ["brdNest01"]);
  const res = await actions.move("brdNest01", { type: "board", uid: "brdBrown1" });
  assert.equal(res.ok, true);
  assert.equal(res.label, "Moved into Brownies");
  assert.deepEqual(writes(fake), [
    ["move", "brdNest01", "brdBrown1", "last"],
    ["update", "brdNest01", { plexus: { v: 2, x: 0, y: 0, w: 300, h: 200, color: "teal", bg: "dots", pinned: true, follow: { kind: "page", uid: "zz" }, unknownKey: "keep" } }],
  ]);
  assert.equal(fake.block("brdNest01").parent, "brdBrown1");
  assert.deepEqual(fake.children("brdNest01"), ["nestKid1"], "children ride along");
  assert.equal(index.get("brdNest01").parentUid, "brdBrown1");
  assert.equal(index.get("brdNest01").parent, "brdBrown1");
  assert.deepEqual(touched.sort(), ["brdBrown1", "brdRead01"]);
  fake.clearLog();
  await res.undo();
  assert.deepEqual(writes(fake).map((w) => w[0]), ["move", "update"]);
  assert.deepEqual(snapshot(fake, ["brdNest01"]), before);
  assert.deepEqual(fake.props("brdNest01").plexus, NESTED_PLEXUS);
  assert.deepEqual(fake.children("brdRead01"), ["card0001", "brdNest01", "conn0001"], "back at its order");
  assert.equal(index.get("brdNest01").parentUid, "brdRead01");
  fake.clearLog();
  await res.undo();
  assert.equal(writes(fake).length, 0, "a second undo writes nothing");
});

test("drop on a board with content: inserted before its Connections, placed right of its content", async () => {
  const { fake, actions } = await setup();
  await actions.move("brdBrown1", { type: "board", uid: "brdRead01" });
  const log = writes(fake);
  // card0001 (0,0,200x100) and brdNest01 (10,20,300x200): bounds x 0..310, so x = 310 + 48.
  assert.deepEqual(log[0], ["move", "brdBrown1", "brdRead01", 2]);
  assert.deepEqual(log[1], ["update", "brdBrown1", { plexus: { v: 2, bg: "grid", x: 358, y: 0, w: 320, h: 220 } }]);
  assert.deepEqual(fake.children("brdRead01"), ["card0001", "brdNest01", "brdBrown1", "conn0001"]);
});

test("drop on an empty diagram that is not v2: stamp, collapse, move, props; Undo leaves no plexus key and reopens", async () => {
  const { fake, actions } = await setup();
  const res = await actions.move("brdNest01", { type: "board", uid: "brdEmpty1" });
  assert.equal(res.ok, true);
  const log = writes(fake);
  assert.deepEqual(log.slice(0, 3), [
    ["update", "brdEmpty1", { plexus: { v: 2 } }],
    ["update", "brdEmpty1", { open: false }],
    ["move", "brdNest01", "brdEmpty1", "last"],
  ]);
  assert.equal(log.length, 4);
  assert.equal(log[3][1], "brdNest01");
  // The empty board's one note was auto-placed: the spot is right of it.
  assert.ok(log[3][2].plexus.x > 0);
  await res.undo();
  assert.equal(fake.props("brdEmpty1").plexus, undefined, "no plexus key, never native: true");
  assert.equal(fake.block("brdEmpty1").open, true);
  assert.equal(fake.block("brdNest01").parent, "brdRead01");
  assert.deepEqual(fake.props("brdNest01").plexus, NESTED_PLEXUS);
});

test("collapse-outline off: an empty target is stamped but not collapsed (3 writes)", async () => {
  const { fake, actions } = await setup({ settings: { "collapse-outline": false } });
  await actions.move("brdNest01", { type: "board", uid: "brdEmpty1" });
  assert.deepEqual(writes(fake).map((w) => w[0]), ["update", "move", "update"]);
  assert.equal(fake.block("brdEmpty1").open, true);
});

test("refusals write nothing: Roam shapes found by the read, restored, follow, itself, a board inside it, gone", async () => {
  const { fake, actions } = await setup();
  // The index has not read brdNatve1's thumbnail yet, so canDrop lets it through; the read refuses.
  assert.equal(actions.canDrop("brdNest01", { type: "board", uid: "brdNatve1" }).ok, true);
  assert.deepEqual(await actions.move("brdNest01", { type: "board", uid: "brdNatve1" }), { ok: false, label: LABELS.convertFirst });
  assert.deepEqual(await actions.move("brdNest01", { type: "board", uid: "brdRestr1" }), { ok: false, label: LABELS.convertFirst });
  assert.deepEqual(await actions.move("brdNest01", { type: "board", uid: "brdFollw1" }), { ok: false, label: LABELS.follows });
  assert.deepEqual(await actions.move("brdRead01", { type: "board", uid: "brdNest01" }), { ok: false, label: LABELS.intoItself });
  assert.equal((await actions.move("brdNest01", { type: "board", uid: "brdNest01" })).ok, false);
  fake.dropTree("plainBlk1");
  assert.deepEqual(await actions.move("plainBlk1", { type: "page", uid: "rlPage001" }), { ok: false, label: LABELS.gone });
  assert.equal(writes(fake).length, 0);
});

test("a stale index does not let a board into one inside it: the read's ancestors decide", async () => {
  const { fake, index, actions } = await setup();
  // Outline moved brdBrown1 under brdNest01 behind the index's back; the index still has it on Brownies.
  await fake.api.data.block.move({ location: { "parent-uid": "brdNest01", order: "last" }, block: { uid: "brdBrown1" } });
  fake.clearLog();
  assert.equal(index.get("brdBrown1").ancestors.includes("brdNest01"), false);
  assert.deepEqual(await actions.move("brdNest01", { type: "board", uid: "brdBrown1" }), { ok: false, label: LABELS.intoItself });
  assert.equal(writes(fake).length, 0);
});

test("drop on a page: move to its end and strip every card key; Undo restores parent, order and props", async () => {
  const { fake, index, actions, touched } = await setup();
  const res = await actions.move("brdNest01", { type: "page", uid: "brwPage01" });
  assert.equal(res.label, "Moved to page Brownies");
  assert.deepEqual(writes(fake), [
    ["move", "brdNest01", "brwPage01", "last"],
    ["update", "brdNest01", { plexus: { v: 2, bg: "dots", follow: { kind: "page", uid: "zz" }, unknownKey: "keep" } }],
  ]);
  assert.equal(index.get("brdNest01").pageTitle, "Brownies");
  assert.equal(index.get("brdNest01").root, null);
  assert.deepEqual(touched, ["brdRead01"]);
  await res.undo();
  assert.deepEqual(fake.props("brdNest01").plexus, NESTED_PLEXUS);
  assert.equal(fake.block("brdNest01").parent, "brdRead01");
  assert.equal(fake.block("brdNest01").order, 1);
  assert.equal(index.get("brdNest01").pageTitle, "Reading list");
});

test("drop on a page with no card keys to strip is one write", async () => {
  const { fake, actions } = await setup();
  const res = await actions.move("brdBrown1", { type: "page", uid: "rlPage001" });
  assert.deepEqual(writes(fake), [["move", "brdBrown1", "rlPage001", "last"]]);
  fake.clearLog();
  await res.undo();
  assert.deepEqual(writes(fake), [["move", "brdBrown1", "brwPage01", 0]]);
  assert.deepEqual(fake.children("brwPage01").slice(0, 2), ["brdBrown1", "brdEmpty1"]);
});

test("move out: the block becomes the next sibling of its root board, card keys stripped; Undo puts it back inside", async () => {
  const { fake, index, actions } = await setup();
  const res = await actions.move("brdNest01", { type: "out" });
  assert.equal(res.label, "Moved out to Reading list");
  assert.deepEqual(writes(fake), [
    ["move", "brdNest01", "rlPage001", 2],
    ["update", "brdNest01", { plexus: { v: 2, bg: "dots", follow: { kind: "page", uid: "zz" }, unknownKey: "keep" } }],
  ]);
  assert.deepEqual(fake.children("rlPage001"), ["rlIntro01", "brdRead01", "brdNest01", "rlOutro1"]);
  const e = index.get("brdNest01");
  assert.equal(e.parentUid, "rlPage001");
  assert.equal(e.root, null);
  assert.deepEqual(e.orderPath, [2]);
  await res.undo();
  assert.deepEqual(fake.children("brdRead01"), ["card0001", "brdNest01", "conn0001"]);
  assert.deepEqual(fake.props("brdNest01").plexus, NESTED_PLEXUS);
  assert.equal(index.get("brdNest01").root, "brdRead01");
});

test("a board under an ordinary bullet of a page is not offered 'Move to page' for that same page", async () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Golf",
    uid: "golfPage1",
    children: [{ uid: "golfBul01", string: "notes", children: [{ uid: "brdGolf01", string: "{{[[diagram]]:Swing}}", props: { plexus: { v: 2 } } }] }],
  });
  fake.seedPage({ title: "Other", uid: "otherPg01", children: [{ uid: "othKid01", string: "x" }] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const index = createAtlasIndex({ host, timers: { idle: (fn) => { fn(); return () => {}; } }, now: () => 0 });
  await index.refresh();
  const actions = createAtlasActions({ host, index });
  fake.clearLog();
  assert.deepEqual(actions.canDrop("brdGolf01", { type: "page", uid: "golfPage1" }), { ok: false, label: "" });
  assert.deepEqual(await actions.move("brdGolf01", { type: "page", uid: "golfPage1" }), { ok: false, label: "" });
  assert.equal(fake.writesLog().length, 0);
  assert.equal(actions.canDrop("brdGolf01", { type: "page", uid: "otherPg01" }).ok, true);
});

test("a write that throws part-way: every completed step is put back, newest first, and the index is untouched", async () => {
  const { fake, host, index, actions, touched } = await setup();
  const before = snapshot(fake, ["brdNest01", "brdEmpty1"]);
  const entryBefore = JSON.stringify(index.get("brdNest01"));
  const updateProps = host.updateProps;
  // Fail the moved block's props write: stamp, collapse and move have completed by then.
  host.updateProps = (uid, plexus) => {
    if (uid === "brdNest01") throw new Error("boom");
    return updateProps(uid, plexus);
  };
  const res = await actions.move("brdNest01", { type: "board", uid: "brdEmpty1" });
  host.updateProps = updateProps;
  assert.deepEqual(res, { ok: false, label: LABELS.failed });
  assert.deepEqual(writes(fake).map((w) => [w[0], w[1]]), [
    ["update", "brdEmpty1"], ["update", "brdEmpty1"], ["move", "brdNest01"],
    ["move", "brdNest01"], ["update", "brdEmpty1"], ["update", "brdEmpty1"],
  ]);
  assert.deepEqual(snapshot(fake, ["brdNest01", "brdEmpty1"]), before);
  assert.equal(fake.props("brdEmpty1").plexus, undefined);
  assert.deepEqual(fake.children("brdRead01"), ["card0001", "brdNest01", "conn0001"]);
  assert.equal(JSON.stringify(index.get("brdNest01")), entryBefore, "index untouched");
  assert.deepEqual(touched, []);
});

test("D4: a move onto an empty not-yet-Plexus target and its Undo leave the target's entry and tile menu as before", async () => {
  const { tileMenuItems } = await import("../src/view/atlas-view.js");
  const { fake, index, actions } = await setup({ minis: true });
  const labels = (uid) => tileMenuItems(index.get(uid)).map(([label]) => label);
  const before = { kind: index.get("brdEmpty1").kind, restored: index.get("brdEmpty1").restored };
  const menuBefore = labels("brdEmpty1");
  assert.equal(before.kind, "empty");
  assert.ok(menuBefore.includes("Convert to Plexus board"));
  const res = await actions.move("brdNest01", { type: "board", uid: "brdEmpty1" });
  assert.equal(res.ok, true);
  assert.equal(index.get("brdEmpty1").kind, "plexus", "stamped: the entry follows at once");
  assert.ok(!labels("brdEmpty1").includes("Convert to Plexus board"));
  await res.undo();
  assert.equal(fake.props("brdEmpty1").plexus, undefined);
  assert.deepEqual({ kind: index.get("brdEmpty1").kind, restored: index.get("brdEmpty1").restored }, before);
  assert.deepEqual(labels("brdEmpty1"), menuBefore);
  // The re-read the Undo asked for (touch) agrees.
  index.ensureMinis(["brdEmpty1"]);
  await new Promise((r) => setImmediate(r));
  assert.equal(index.get("brdEmpty1").kind, "empty");
  assert.deepEqual(labels("brdEmpty1"), menuBefore);
});

// ---- Atlas levels: a page by its title (docs/spec-plexus-levels.md section 8) ----

test("canDrop on a page by title reads nothing: refused on its own page, Move, or Create when the name tree says missing", async () => {
  const { fake, index, actions } = await setup();
  fake.pullLog = [];
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", title: "Brownies" }), { ok: true, label: "Move to page Brownies" });
  assert.deepEqual(actions.canDrop("brdBrown1", { type: "page", title: "Brownies" }), { ok: false, label: "" }, "a top-level block of that page");
  assert.equal(actions.canDrop("brdNest01", { type: "page", title: "Reading list" }).ok, true, "inside a board on that page: it can come out to the page");
  assert.equal(index.names().has("Someday"), null);
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", title: "Someday" }), { ok: true, label: "Move to page Someday" }, "unknown: offered as a page");
  index.names().load(["Projects/Alpha"]);
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", title: "Projects/Beta" }), { ok: true, label: "Create page Projects/Beta and move here" });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", title: "Projects/Alpha" }), { ok: true, label: "Move to page Projects/Alpha" });
  assert.deepEqual(actions.canDrop("brdNest01", { type: "page", title: "" }), { ok: false, label: "" });
  assert.deepEqual(fake.pullLog, []);
});

test("move to an existing page by title: the uid is resolved, the page move runs, the index gets the title", async () => {
  const { fake, index, actions } = await setup();
  const res = await actions.move("brdNest01", { type: "page", title: "Brownies" });
  assert.equal(res.ok, true);
  assert.equal(res.created, false);
  assert.equal(res.label, "Moved to page Brownies");
  assert.deepEqual(writes(fake).map((w) => w.slice(0, 4)), [["move", "brdNest01", "brwPage01", "last"], ["update", "brdNest01", writes(fake)[1][2]]]);
  assert.equal(index.get("brdNest01").pageUid, "brwPage01");
  assert.equal(index.get("brdNest01").pageTitle, "Brownies");
  assert.equal(index.created().size, 0);
});

test("move to a page that does not exist: it is made first and noted; the diagram shows on it; Undo leaves the page", async () => {
  const { fake, index, actions } = await setup();
  index.names().load(["Projects/Alpha"]);
  const heard = [];
  index.subscribe((c) => { if (c.names) heard.push(c); });
  const res = await actions.move("brdBrown1", { type: "page", title: "Projects/Beta" });
  assert.equal(res.ok, true);
  assert.equal(res.created, true);
  assert.equal(res.label, "Moved to page Projects/Beta");
  const log = fake.writesLog();
  assert.equal(log[0][0], "page-create");
  assert.equal(log[0][2], "Projects/Beta");
  const pageUid = fake.api.data.pull("[:block/uid]", [":node/title", "Projects/Beta"])[":block/uid"];
  assert.ok(pageUid);
  assert.deepEqual(writes(fake).slice(1), [["move", "brdBrown1", pageUid, "last"]]);
  const e = index.get("brdBrown1");
  assert.equal(e.pageUid, pageUid);
  assert.equal(e.pageTitle, "Projects/Beta", "so it shows in that page's level");
  assert.ok(index.created().has("Projects/Beta"));
  assert.equal(index.names().has("Projects/Beta"), true);
  assert.equal(heard.length, 1);
  fake.clearLog();
  await res.undo();
  assert.deepEqual(writes(fake), [["move", "brdBrown1", "brwPage01", 0]]);
  assert.equal(index.get("brdBrown1").pageTitle, "Brownies");
  assert.ok(fake.api.data.pull("[:block/uid]", [":node/title", "Projects/Beta"]), "the page stays");
});

test("move by title: a page that cannot be made writes nothing else; uid targets keep working", async () => {
  const { fake, host, actions } = await setup();
  host.ensurePage = async () => null;
  assert.deepEqual(await actions.move("brdBrown1", { type: "page", title: "Nowhere/Page" }), { ok: false, label: LABELS.failed });
  assert.deepEqual(writes(fake), []);
  const res = await actions.move("brdBrown1", { type: "page", uid: "rlPage001" });
  assert.equal(res.ok, true);
  assert.equal(res.created, false);
});

test("A3: a stale index entry is only a hint: a moved block, target board or root edited into prose is refused with no write", async () => {
  const all = ["brdBrown1", "brdEmpty1", "brdNest01", "brdRead01", "plainBlk1"];
  {
    const { fake, actions } = await setup();
    fake.quiet("brdEmpty1", { string: "Ordinary prose paragraph" });
    const before = snapshot(fake, all);
    assert.deepEqual(actions.canDrop("brdBrown1", { type: "board", uid: "brdEmpty1" }).ok, true, "the index still says diagram");
    assert.deepEqual(await actions.move("brdBrown1", { type: "board", uid: "brdEmpty1" }), { ok: false, label: LABELS.targetGone });
    assert.deepEqual(fake.writesLog(), []);
    assert.deepEqual(snapshot(fake, all), before);
  }
  {
    const { fake, actions } = await setup();
    fake.quiet("brdBrown1", { string: "Brownies, now just a note" });
    assert.deepEqual(await actions.move("brdBrown1", { type: "page", uid: "rlPage001" }), { ok: false, label: LABELS.gone });
    assert.deepEqual(await actions.move("brdBrown1", { type: "board", uid: "brdRead01" }), { ok: false, label: LABELS.gone });
    assert.deepEqual(fake.writesLog(), []);
  }
  {
    const { fake, actions } = await setup();
    fake.quiet("brdRead01", { string: "Reading list, no longer a diagram" });
    assert.deepEqual(await actions.move("brdNest01", { type: "out" }), { ok: false, label: LABELS.targetGone });
    assert.deepEqual(fake.writesLog(), []);
  }
});
