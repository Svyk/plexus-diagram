import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import {
  candidatesFromRows,
  candidatesFromSelection,
  DAY_PATTERN,
  groupByLinks,
  groupByMeaning,
  journalDaysOnBoard,
  looseDayRows,
  makeCandidate,
  normalizePileRequest,
  PILE_SEMANTIC_CAP,
  PILE_WRITE_CAP,
  pilesTarget,
  planPiles,
  readDayFragments,
  recentDayUids,
  refsInText,
  registerPilesTarget,
  waitPilesTarget,
} from "../src/model/piles.js";
import { createPublicApi } from "../src/model/public-api.js";
import { openPilesOverlay, openPilesPicker } from "../src/view/piles-overlay.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

function pulledBoard() {
  return raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("s1", "Lane", plx({ type: "section", x: 0, y: 0, w: 600, h: 400 }), [
      raw("c1", "Fix the [[Design]] review #urgent", plx({ type: "card", x: 30, y: 60, w: 200, h: 100 }), [], 0),
      raw("c2", "((blk00002))", plx({ type: "card", x: 260, y: 60, w: 200, h: 100 }), [], 1),
    ], 0),
    raw("c3", "[[Design]] system notes", plx({ type: "card", x: 800, y: 0, w: 200, h: 100 }), [], 1),
    raw("c4", "[[December 10th, 2026]]", plx({ type: "card", x: 800, y: 200, w: 200, h: 100 }), [], 2),
    raw("t1", "Label", plx({ type: "text", x: 800, y: 400, w: 100, h: 40 }), [], 3),
  ]);
}
const sample = () => buildBoard(pulledBoard(), { resolve: () => null });
const rows = (list) => list.map(([uid, string, pageTitle = ""]) => ({ uid, string, pageTitle }));

test("W1-C piles: links and tags a fragment names, once each; macros, code and roam/ pages are not links", () => {
  assert.deepEqual(refsInText("See [[Design]] and #urgent, also #[[Big Idea]] and [[design]]").map((r) => [r.key, r.tag]), [["design", false], ["urgent", true], ["big idea", true]]);
  assert.deepEqual(refsInText("{{[[TODO]]}} ship [[A]] `[[Not]]` {{embed: [[E]]}} [[roam/js]] [[outer [[inner]] page]]").map((r) => r.title), ["A", "outer [[inner]] page"]);
  assert.deepEqual(refsInText(""), []);
  assert.deepEqual(refsInText(null), []);
});

test("W1-C piles: a candidate holds a ref string; a page is its link; on-board cards are moved, not copied", () => {
  const block = makeCandidate({ uid: "abc", refUid: "abc", raw: "Note on [[X]]" });
  assert.equal(block.string, "((abc))");
  assert.deepEqual(block.refs.map((r) => r.title), ["X"]);
  const page = makeCandidate({ kind: "page", title: "Design" });
  assert.equal(page.string, "[[Design]]");
  assert.equal(page.id, "page:design");
  const moved = makeCandidate({ uid: "c1", raw: "x", onBoard: true, cardUid: "c1" });
  assert.equal(moved.cardUid, "c1");
  assert.equal(makeCandidate({}), null);
});

test("W1-C piles: selection expands sections, skips text labels and reads block refs through resolve", () => {
  const b = sample();
  const cands = candidatesFromSelection(b, ["s1", "c3", "c4", "t1", "c1"], { resolve: (uid) => (uid === "blk00002" ? "Ref text on #urgent" : null) });
  assert.deepEqual(cands.map((c) => c.id), ["c1", "c2", "c3", "c4"]);
  assert.ok(cands.every((c) => c.onBoard && c.cardUid));
  assert.equal(cands.find((c) => c.id === "c2").refUid, "blk00002");
  assert.deepEqual(cands.find((c) => c.id === "c2").refs.map((r) => r.key), ["urgent"]);
  assert.equal(cands.find((c) => c.id === "c4").string, "[[December 10th, 2026]]");
});

test("W1-C piles: rows already on the board are left out; strings fill rows that have none", () => {
  const b = sample();
  const strings = new Map([["n2", "From strings [[Q]]"]]);
  const cands = candidatesFromRows([
    { uid: "blk00002", string: "already a card" },
    { kind: "page", title: "december 10th, 2026" },
    { kind: "page", title: "New Page" },
    { uid: "n1", string: "Fresh [[Q]]", pageTitle: "Day" },
    { uid: "n2" },
    { uid: "n3", string: "   " },
    { uid: "n1", string: "dupe" },
  ], { board: b, strings });
  assert.deepEqual(cands.map((c) => c.id), ["page:new page", "n1", "n2"]);
  assert.equal(cands[1].pageTitle, "Day");
  assert.equal(cands[2].text.includes("From strings"), true);
});

test("W1-C piles: journal days come from journal page cards; recent days end today; one read for all days", () => {
  assert.deepEqual(journalDaysOnBoard(sample()), ["12-10-2026"]);
  const days = recentDayUids(new Date(2026, 11, 12, 15).getTime(), 3);
  assert.deepEqual(days, ["12-10-2026", "12-11-2026", "12-12-2026"]);
  const reads = [];
  const pullMany = (pattern, uids) => {
    reads.push([pattern, uids]);
    return [
      { ":block/uid": "12-11-2026", ":node/title": "December 11th, 2026", ":block/children": [
        { ":block/uid": "d2", ":block/string": "Later [[Design]]", ":block/order": 1 },
        { ":block/uid": "d1", ":block/string": "First #idea", ":block/order": 0 },
        { ":block/uid": "dq", ":block/string": "{{[[query]]: x}}", ":block/order": 2 },
        { ":block/uid": "de", ":block/string": "  ", ":block/order": 3 },
      ] },
      { ":block/uid": "12-12-2026", ":node/title": "December 12th, 2026", ":block/children": [
        { ":block/uid": "blk00002", ":block/string": "on the board already", ":block/order": 0 },
        { ":block/uid": "d3", ":block/string": "Today [[Design]]", ":block/order": 1 },
      ] },
    ];
  };
  const cands = readDayFragments({ pullMany, uids: days, board: sample() });
  assert.equal(reads.length, 1);
  assert.equal(reads[0][0], DAY_PATTERN);
  assert.match(DAY_PATTERN, /\(limit :block\/children nil\)/);
  assert.deepEqual(cands.map((c) => c.id), ["d3", "d1", "d2"], "newest day first, blocks in page order");
  assert.equal(cands[0].pageTitle, "December 12th, 2026");
  assert.deepEqual(readDayFragments({ pullMany: () => { throw new Error("x"); }, uids: days }), []);
  assert.deepEqual(looseDayRows(null), []);
});

function frags() {
  return candidatesFromRows(rows([
    ["f1", "Talk about [[Design]] tokens #ux"],
    ["f2", "[[Design]] review notes"],
    ["f3", "#ux research plan"],
    ["f4", "More [[Design]] and #ux"],
    ["f5", "#ux interview"],
    ["f6", "Groceries"],
    ["f7", "[[Budget]] for Q1"],
  ]));
}

test("W1-C piles: grouping by shared links names the reason; the rest is ungrouped", () => {
  const { piles, ungrouped } = groupByLinks(frags());
  assert.deepEqual(piles.map((p) => [p.title, p.reason, p.members]), [
    ["ux", "4 tagged #ux", ["f1", "f3", "f4", "f5"]],
  ]);
  assert.deepEqual(ungrouped, ["f2", "f6", "f7"], "Design is left with one free fragment");
  const tie = groupByLinks(candidatesFromRows(rows([["a", "[[Zed]] #alpha"], ["b", "[[Zed]] #alpha"], ["c", "x"]])));
  assert.equal(tie.piles[0].title, "Zed", "ties go to pages over tags");
  assert.equal(tie.piles[0].reason, "2 mention [[Zed]]");
  assert.equal(groupByLinks(candidatesFromRows(rows([["a", "#[[Big Idea]] a"], ["b", "#[[Big Idea]] b"]]))).piles[0].reason, "2 tagged #[[Big Idea]]");
});

test("W1-C piles: a link every fragment shares is trivial; excluded pages never make a pile", () => {
  const all = candidatesFromRows(rows([["a", "[[Home]] [[X]]"], ["b", "[[Home]] [[X]]"], ["c", "[[Home]] one"]]));
  const g = groupByLinks(all);
  assert.deepEqual(g.piles.map((p) => p.title), ["X"]);
  assert.deepEqual(g.ungrouped, ["c"]);
  const ex = groupByLinks(candidatesFromRows(rows([["a", "[[Linked]] one"], ["b", "[[Linked]] two"]])), { exclude: ["linked"] });
  assert.equal(ex.piles.length, 0);
  assert.equal(groupByLinks([]).piles.length, 0);
});

test("W1-C piles: grouping by meaning asks at most the cap, joins mutual hits and stops when cancelled", async () => {
  const cands = candidatesFromRows(rows(Array.from({ length: 30 }, (_, i) => [`m${i}`, `meaning ${i}`])));
  const ids = cands.map((c) => c.id);
  const asked = [];
  const search = async (text) => {
    asked.push(text);
    const i = Number(/\d+/.exec(text)[0]);
    if (i === 0) return [{ uid: "m1" }];
    if (i === 2) return [{ uid: "zz", topUids: ["m3", "m4"] }];
    return [];
  };
  const res = await groupByMeaning(cands, ids, { search });
  assert.equal(res.queries, PILE_SEMANTIC_CAP);
  assert.equal(asked.length, PILE_SEMANTIC_CAP);
  assert.deepEqual(res.piles.map((p) => p.members), [["m0", "m1"], ["m2", "m3", "m4"]]);
  assert.equal(res.piles[0].reason, "Grouped by meaning");
  assert.equal(res.ungrouped.length, 25);
  let n = 0;
  const stopped = await groupByMeaning(cands, ids, { search, isCancelled: () => { n += 1; return n > 3; } });
  assert.equal(stopped.cancelled, true);
  assert.equal(stopped.queries, 3);
  const failing = await groupByMeaning(cands, ids.slice(0, 3), { search: async () => { throw new Error("offline"); } });
  assert.deepEqual(failing.piles, []);
  assert.equal(failing.queries, 3);
});

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("W1-C piles: the layout sits right of the board, piles never overlap, slots sit inside their pile", () => {
  const b = sample();
  const rects = worldRects(b);
  const cands = frags();
  const g = groupByLinks(cands);
  const plan = planPiles(b, g.piles, cands, { rects, ungrouped: g.ungrouped, keepUngrouped: true });
  assert.equal(plan.ghosts.length, 2);
  assert.deepEqual(plan.ghosts.map((x) => x.title), ["ux", "Ungrouped"]);
  const right = Math.max(...b.roots.map((u) => rects.get(u).x + rects.get(u).w));
  for (const ghost of plan.ghosts) {
    assert.ok(ghost.rect.x > right, "right of the board's content");
    for (const r of rects.values()) assert.equal(overlaps(ghost.rect, r), false);
    for (const s of ghost.slots) {
      assert.ok(s.x >= ghost.rect.x && s.y >= ghost.rect.y + 40 && s.x + s.w <= ghost.rect.x + ghost.rect.w && s.y + s.h <= ghost.rect.y + ghost.rect.h);
    }
    for (let i = 0; i < ghost.slots.length; i += 1) for (let j = i + 1; j < ghost.slots.length; j += 1) assert.equal(overlaps(ghost.slots[i], ghost.slots[j]), false);
  }
  assert.equal(overlaps(plan.ghosts[0].rect, plan.ghosts[1].rect), false);
  assert.equal(plan.writes, 2 + 4 + 2 + 3);
  assert.equal(plan.notice, "");
  assert.equal(planPiles(b, g.piles, cands, { rects, ungrouped: g.ungrouped }).ghosts.length, 1, "Ungrouped only on request");
});

test("W1-C piles: past 45 writes the plan stops and says how many it sorted", () => {
  const many = candidatesFromRows(rows(Array.from({ length: 70 }, (_, i) => [`p${i}`, `#t${i % 7} item ${i}`])));
  const g = groupByLinks(many);
  const plan = planPiles(null, g.piles, many, { origin: { x: 0, y: 0 } });
  assert.ok(plan.writes <= PILE_WRITE_CAP);
  assert.ok(plan.placed < 70);
  assert.equal(plan.dropped, 70 - plan.placed);
  assert.equal(plan.notice, `Sorted ${plan.placed} of 70 (Roam undo holds 50 changes)`);
  for (let i = 0; i < plan.ghosts.length; i += 1) for (let j = i + 1; j < plan.ghosts.length; j += 1) assert.equal(overlaps(plan.ghosts[i].rect, plan.ghosts[j].rect), false);
  const sel = candidatesFromSelection(sample(), ["c1", "c3"]);
  const moved = planPiles(sample(), [{ id: "x", kind: "links", title: "Design", reason: "", members: ["c1", "c3"] }], sel);
  assert.equal(moved.writes, 2 + 2 * 2, "a moved card costs two writes");
  assert.equal(moved.ghosts[0].slots[0].cardUid, "c1");
});

test("W1-C piles: API input forms normalize to uids, rows and a source", () => {
  assert.deepEqual(normalizePileRequest(["abc", "((def))", "abc", "  "]), { uids: ["abc", "def"], rows: [], source: "api", days: 7, title: "" });
  const o = normalizePileRequest({ fragments: [{ uid: "((x1))", string: "hi", pageTitle: "P" }, { uid: "x2" }], source: "journal", days: 99, title: "  T " });
  assert.deepEqual(o, { uids: ["x2"], rows: [{ uid: "x1", string: "hi", pageTitle: "P" }], source: "journal", days: 31, title: "T" });
  assert.equal(normalizePileRequest(undefined).source, "recent");
  assert.equal(normalizePileRequest({ source: "bogus" }).source, "recent");
  assert.deepEqual(normalizePileRequest("one").uids, ["one"]);
});

test("W1-C piles: a view registers per board; a waiter gets it when it mounts, or null after the timeout", async () => {
  const handler = () => "ok";
  const off = registerPilesTarget("bx", handler);
  assert.equal(pilesTarget("bx"), handler);
  assert.equal(await waitPilesTarget("bx"), handler);
  off();
  assert.equal(pilesTarget("bx"), null);
  const pending = waitPilesTarget("by", { timeoutMs: 5000 });
  const late = () => "late";
  const offLate = registerPilesTarget("by", late);
  assert.equal(await pending, late);
  offLate();
  let fire = null;
  const timed = waitPilesTarget("bz", { timeoutMs: 10, setTimer: (fn) => { fire = fn; return 1; }, clearTimer: () => {} });
  fire();
  assert.equal(await timed, null);
  const other = () => "other";
  const offA = registerPilesTarget("bw", handler);
  const offB = registerPilesTarget("bw", other);
  offA();
  assert.equal(pilesTarget("bw"), other, "an old view's off does not drop the newer one");
  offB();
});

function apiFor({ openBoard = null, session = null, pilesWaitMs = 30 } = {}) {
  const pulled = pulledBoard();
  const host = { graphName: () => "g", pull: (uid) => (uid === "b1" ? pulled : uid === "notboard" ? raw("notboard", "x", {}) : null) };
  const withSession = session ? async (uid, fn) => fn(session) : undefined;
  return createPublicApi({ host, openBoard, withSession, pilesWaitMs });
}

test("W1-C API: sortIntoPiles hands the request to the open board's preview and writes nothing itself", async () => {
  const seen = [];
  const off = registerPilesTarget("b1", (req) => { seen.push(req); return { previewed: true, piles: 2 }; });
  try {
    const api = apiFor();
    const out = await api.sortIntoPiles("((b1))", ["u1", { uid: "u2", string: "two [[X]]" }]);
    assert.deepEqual(out, { previewed: true, piles: 2 });
    assert.deepEqual(seen, [{ uids: ["u1"], rows: [{ uid: "u2", string: "two [[X]]", pageTitle: "" }], source: "api", days: 7, title: "" }]);
    await assert.rejects(api.sortIntoPiles("notboard", ["u1"]), /Not a Plexus board/);
  } finally {
    off();
  }
});

test("W1-C API: sortIntoPiles opens a board that is not on screen and waits for its view", async () => {
  const opened = [];
  let off = () => {};
  const api = apiFor({ openBoard: (uid) => { opened.push(uid); setTimeout(() => { off = registerPilesTarget(uid, (req) => ({ previewed: true, source: req.source })); }, 1); } });
  try {
    assert.deepEqual(await api.sortIntoPiles("b1", { source: "recent" }), { previewed: true, source: "recent" });
    assert.deepEqual(opened, ["b1"]);
  } finally {
    off();
  }
  const never = apiFor({ openBoard: () => {}, pilesWaitMs: 5 });
  await assert.rejects(never.sortIntoPiles("b1", ["x"]), /Open the board first/);
});

test("W1-C API: sendFragmentsToBoard sorts by default; sort:false adds ref cards, 45 at most", async () => {
  const seen = [];
  const off = registerPilesTarget("b1", (req) => { seen.push(req); return { previewed: true }; });
  try {
    const api = apiFor();
    await api.sendFragmentsToBoard("b1", ["a1", { uid: "a2", string: "text" }]);
    assert.deepEqual(seen[0].uids, ["a1"]);
    assert.deepEqual(seen[0].rows, [{ uid: "a2", string: "text", pageTitle: "" }], "rows with text survive the hand-off");
    await assert.rejects(api.sendFragmentsToBoard("b1", []), /at least one/);
  } finally {
    off();
  }
  const added = [];
  const session = {
    board: buildBoard(pulledBoard()),
    asUser: (_who, fn) => fn(),
    addRefCards: (planned) => { added.push(...planned); return planned.map((_, i) => `n${i}`); },
  };
  const api = apiFor({ session });
  const uids = Array.from({ length: 50 }, (_, i) => `z${i}`);
  const out = await api.sendFragmentsToBoard("b1", uids, { sort: false });
  assert.equal(out.count, 45);
  assert.equal(out.skipped, 5);
  assert.equal(added[0].string, "((z0))");
});

// ---- the overlay

function overlayFixture({ semantic = null, keepUngrouped = true, cands = frags() } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const world = doc.createElement("div");
  root.append(world);
  doc.body.append(root);
  const b = sample();
  const accepted = [];
  const closed = [];
  const ctl = openPilesOverlay({
    doc, world, mount: root, board: b, rects: worldRects(b), cands, grouping: groupByLinks(cands), keepUngrouped, semantic, sourceLabel: "Recent fragments",
    onAccept: (ghosts, info) => { accepted.push({ ghosts, info }); return ghosts.length; },
    onClose: (written) => closed.push(written),
  });
  return { stub, restore, doc, root, world, ctl, accepted, closed };
}

test("W1-C overlay: ghost sections in the world layer with title, reason, previews and a status bar", (t) => {
  const f = overlayFixture();
  t.after(f.restore);
  const ghosts = f.world.querySelectorAll(".pxd-piles__ghost");
  assert.equal(ghosts.length, 2);
  assert.equal(ghosts[0].querySelector(".pxd-piles__title").value, "ux");
  assert.equal(ghosts[0].querySelector(".pxd-piles__reason").textContent, "4 tagged #ux");
  assert.equal(ghosts[0].querySelectorAll(".pxd-piles__slot").length, 4);
  assert.ok(ghosts[1].classList.contains("pxd-piles__ghost--ungrouped"));
  const status = f.root.querySelector(".pxd-piles__status").textContent;
  assert.equal(status, "Recent fragments · 2 piles · 7 fragments");
  assert.equal(f.root.querySelector(".pxd-piles__meaning").style.display, "none", "no semantic search, no button");
});

test("W1-C overlay: removing a pile and renaming one change what Accept hands over", async (t) => {
  const f = overlayFixture();
  t.after(f.restore);
  f.world.querySelectorAll(".pxd-piles__remove")[1].click();
  assert.equal(f.world.querySelectorAll(".pxd-piles__ghost").length, 1);
  const title = f.world.querySelector(".pxd-piles__title");
  title.value = "User research";
  f.stub.dispatch(title, "input", { target: title });
  await f.ctl.accept();
  assert.equal(f.accepted.length, 1);
  assert.deepEqual(f.accepted[0].ghosts.map((g) => [g.title, g.slots.length]), [["User research", 4]]);
  assert.ok(f.accepted[0].info.writes <= PILE_WRITE_CAP);
  assert.deepEqual(f.closed, [true]);
  assert.equal(f.world.querySelector(".pxd-piles__layer"), null);
  assert.equal(f.root.querySelector(".pxd-piles__bar"), null);
});

test("W1-C overlay: Cancel, Escape and dispose write nothing", (t) => {
  const f = overlayFixture();
  t.after(f.restore);
  f.root.querySelector(".pxd-piles__cancel").click();
  assert.equal(f.accepted.length, 0);
  assert.deepEqual(f.closed, [false]);
  const g = overlayFixture();
  t.after(g.restore);
  const title = g.world.querySelector(".pxd-piles__title");
  const esc = g.stub.dispatch(title, "keydown", { key: "Escape", target: title });
  assert.equal(esc.propagationStopped, true);
  assert.equal(g.ctl.isOpen(), false);
  assert.equal(g.accepted.length, 0);
  const h = overlayFixture();
  t.after(h.restore);
  h.ctl.dispose();
  assert.equal(h.accepted.length, 0);
  assert.equal(h.stub.listenerCount(), 0, "every listener is gone");
});

test("W1-C overlay: Group leftovers by meaning only on a click, and Stop grouping cancels it", async (t) => {
  let release = null;
  const calls = [];
  const semantic = {
    enabled: () => true,
    search: (text) => {
      calls.push(text);
      if (text.startsWith("Groceries")) return Promise.resolve([{ uid: "f7" }]);
      return new Promise((resolve) => { release = () => resolve([]); });
    },
  };
  const f = overlayFixture({ semantic, keepUngrouped: false });
  t.after(f.restore);
  const button = f.root.querySelector(".pxd-piles__meaning");
  assert.equal(button.style.display, "");
  assert.equal(calls.length, 0, "nothing is asked until the click");
  const run = f.ctl.groupByMeaning();
  assert.equal(f.ctl.isBusy(), true);
  assert.equal(button.textContent, "Stop grouping");
  assert.equal(f.root.querySelector(".pxd-piles__accept").disabled, true);
  await new Promise((r) => setImmediate(r));
  button.click();
  release?.();
  const res = await run;
  assert.equal(res.cancelled, true);
  assert.ok(calls.length < 3);
  assert.equal(f.ctl.isBusy(), false);
  const g = overlayFixture({ semantic: { enabled: () => true, search: async (text) => (text.startsWith("Groceries") ? [{ uid: "f7" }] : []) }, keepUngrouped: false });
  t.after(g.restore);
  const done = await g.ctl.groupByMeaning();
  assert.equal(done.queries, 3);
  assert.deepEqual(g.ctl.piles().map((p) => p.kind), ["links", "meaning"]);
  assert.deepEqual(g.ctl.piles()[1].members, ["f6", "f7"]);
  assert.deepEqual(g.ctl.ungrouped(), ["f2"]);
});

test("W1-C picker: sources with notes; disabled ones do nothing; a pick closes it", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const mount = stub.document.createElement("div");
  stub.document.body.append(mount);
  const picked = [];
  const closed = [];
  const p = openPilesPicker({
    doc: stub.document,
    mount,
    sources: [{ id: "selection", count: 1, disabled: true, note: "Select 2 or more cards" }, { id: "recent" }],
    onPick: (id) => picked.push(id),
    onClose: () => closed.push(1),
  });
  const buttons = mount.querySelectorAll(".pxd-piles__source");
  assert.deepEqual(buttons.map((b) => b.dataset.source), ["selection", "recent"]);
  assert.equal(buttons[0].querySelector(".pxd-piles__source-note").textContent, "Select 2 or more cards");
  buttons[0].click();
  assert.deepEqual(picked, []);
  buttons[1].querySelector(".pxd-piles__source-label").click();
  assert.deepEqual(picked, ["recent"]);
  assert.equal(p.isOpen(), false);
  assert.equal(mount.querySelector(".pxd-piles__picker"), null);
  const q = openPilesPicker({ doc: stub.document, mount, sources: [{ id: "recent" }], onClose: () => closed.push(2) });
  stub.dispatch(mount.querySelector(".pxd-piles__picker"), "keydown", { key: "Escape" });
  assert.equal(q.isOpen(), false);
  assert.deepEqual(closed, [2]);
});
