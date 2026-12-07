import assert from "node:assert/strict";
import test from "node:test";
import { applyJump, BOARD_STATE_KEY, createBoardHistory, jumpDest, jumpPlan } from "../src/model/board-history.js";
import { defaultSpeedFlags, parseSpeedFlags } from "../src/settings.js";

// N4: the mouse and browser Back and Forward buttons through boards opened in place. The feature wiring is tested in
// feature.test.js ("N4: ..."); this file holds the pure history rules.

// A browser history: entries, an index, pushState truncating the forward entries, and back/forward/go delivering
// popstate to `onPop` (synchronously here; the feature tests deliver it a task later, as the browser does).
function fakeHistory({ onPop = () => {}, state = null } = {}) {
  const h = {
    entries: [{ state, url: "https://roam/#/app/G/page/AAA" }],
    index: 0,
    calls: [],
    get state() { return h.entries[h.index].state; },
    pushState(next, _title, url) {
      h.calls.push(["push", arguments.length >= 3 ? url : "(no url)"]);
      h.entries.splice(h.index + 1);
      h.entries.push({ state: structuredClone(next), url });
      h.index += 1;
    },
    replaceState(next, _title, url) {
      h.calls.push(["replace", arguments.length >= 3 ? url : "(no url)"]);
      h.entries[h.index] = { state: structuredClone(next), url };
    },
    go(n) {
      const to = h.index + n;
      if (to < 0 || to >= h.entries.length) return;
      h.index = to;
      onPop({ state: h.state });
    },
    back() { h.go(-1); },
    forward() { h.go(1); },
  };
  return h;
}

const HASH = "#/app/G/page/AAA";
const make = (history, extra = {}) => createBoardHistory({ history, href: () => `https://roam/${HASH}`, hash: () => HASH, token: "tok", ...extra });
const mark = (entry) => entry.state?.[BOARD_STATE_KEY] ?? null;

test("N4 jumpPlan clamps to the stacks and stays put on the current position", () => {
  assert.equal(jumpPlan(2, 1, 2), null);
  assert.deepEqual(jumpPlan(2, 1, 0), { dir: "back", k: 2 });
  assert.deepEqual(jumpPlan(2, 1, -5), { dir: "back", k: 2 });
  assert.deepEqual(jumpPlan(2, 1, 3), { dir: "forward", k: 1 });
  assert.deepEqual(jumpPlan(2, 1, 9), { dir: "forward", k: 1 });
  assert.equal(jumpPlan(0, 0, 4), null);
  assert.equal(jumpPlan(1, 0, "1"), null);
});

test("N4 applyJump of k entries leaves the stacks as k single steps would, both ways", () => {
  const A = { crumbs: ["A"] }; const B = { crumbs: ["A", "B"] }; const C = { crumbs: ["A", "B", "C"] };
  const D = { crumbs: ["A", "B", "C", "D"] };
  // At D (position 3) after A → B → C → D.
  const stacks = { back: [A, B, C], forward: [] };
  const back2 = jumpPlan(3, 0, 1);
  assert.equal(jumpDest(stacks, back2), B);
  assert.equal(applyJump(stacks, back2, D), B);
  assert.deepEqual(stacks, { back: [A], forward: [D, C] }, "the next Forward is C, then D");
  // One step forward is the old historyMove.
  const fwd1 = jumpPlan(1, 2, 2);
  assert.equal(jumpDest(stacks, fwd1), C);
  assert.equal(applyJump(stacks, fwd1, B), C);
  assert.deepEqual(stacks, { back: [A, B], forward: [D] });
  // Two back, then two forward, restores the stacks.
  const before = { back: [...stacks.back], forward: [...stacks.forward] };
  const leftC = applyJump(stacks, { dir: "back", k: 2 }, C);
  assert.equal(leftC, A);
  assert.deepEqual(stacks, { back: [], forward: [D, C, B] });
  assert.equal(applyJump(stacks, { dir: "forward", k: 2 }, A), C);
  assert.deepEqual(stacks, before);
});

test("N4 a push marks the entry it leaves and pushes one for the new board, on the same URL", () => {
  const h = fakeHistory({ state: { roam: 1 } });
  const bh = make(h);
  assert.equal(bh.pushed("m1", 1), true);
  assert.equal(h.entries.length, 2);
  assert.deepEqual(mark(h.entries[0]), { t: "tok", id: "m1", pos: 0, hash: HASH });
  assert.equal(h.entries[0].state.roam, 1, "a state already on the entry is kept");
  assert.deepEqual(mark(h.entries[1]), { t: "tok", id: "m1", pos: 1, hash: HASH });
  assert.deepEqual(h.calls, [["replace", `https://roam/${HASH}`], ["push", `https://roam/${HASH}`]]);
  // The next push finds its base already marked: one pushState only.
  h.calls.length = 0;
  bh.pushed("m1", 2);
  assert.deepEqual(h.calls.map((c) => c[0]), ["push"]);
  assert.deepEqual(h.entries.map((e) => mark(e).pos), [0, 1, 2]);
});

test("N4 with no URL to give, pushState keeps the page URL (an empty URL would drop Roam's hash)", () => {
  const h = fakeHistory();
  const bh = createBoardHistory({ history: h, href: () => "", hash: () => HASH, token: "tok" });
  bh.pushed("m1", 1);
  assert.deepEqual(h.calls, [["replace", "(no url)"], ["push", "(no url)"]]);
});

test("N4 the Atlas's entries, a missing history and the flag turned off leave history alone", () => {
  const atlas = fakeHistory({ state: { pxdAtlas: "a", level: null, depth: 1 } });
  assert.equal(make(atlas).pushed("m1", 1), false);
  assert.equal(make(atlas).stepped("m1", 1, 0), "none");
  assert.deepEqual(atlas.calls, []);
  assert.equal(make(null).pushed("m1", 1), false);
  assert.equal(make(null).popstate({ state: { [BOARD_STATE_KEY]: { t: "tok", id: "m1", pos: 0, hash: HASH } } }), null);
  const off = fakeHistory();
  const bh = make(off, { enabled: () => false });
  assert.equal(bh.pushed("m1", 1), false);
  assert.equal(bh.stepped("m1", 0, 1), "none");
  assert.deepEqual(off.calls, []);
  assert.equal(bh.popstate({ state: { [BOARD_STATE_KEY]: { t: "tok", id: "m1", pos: 0, hash: HASH } } }), null);
});

test("N4 a toolbar Back on our entry moves the browser back, and that landing is ours", () => {
  const pops = [];
  let bh = null;
  const h = fakeHistory({ onPop: (event) => pops.push(bh.popstate(event)) });
  bh = make(h);
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 1), "back");
  assert.equal(h.index, 1);
  assert.deepEqual(pops, [{ id: "m1", pos: 1, own: true }]);
  // The user's own Back next is not ours: the mount steps.
  h.back();
  assert.deepEqual(pops[1], { id: "m1", pos: 0, own: false });
  // A toolbar Forward pushes: the browser's forward entries may be the Atlas's by now.
  assert.equal(bh.stepped("m1", 0, 1), "push");
  assert.equal(h.index, 1);
  assert.equal(h.entries.length, 2, "the old forward entries are replaced");
  assert.deepEqual(mark(h.entries[1]), { t: "tok", id: "m1", pos: 1, hash: HASH });
});

test("N4 a step when the entry on screen is not ours at that position marks it instead of moving the browser", () => {
  const h = fakeHistory();
  const bh = make(h);
  // No entry stamped (a board left in place before the flag was on): Back replaces the entry with the new position.
  assert.equal(bh.stepped("m1", 2, 1), "replace");
  assert.equal(h.index, 0);
  assert.deepEqual(mark(h.entries[0]), { t: "tok", id: "m1", pos: 1, hash: HASH });
  // A jump of two (crumb to an older board in the stack) is not a single back() either.
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 0), "replace");
  // Forward from an unmarked entry marks it first, then pushes.
  const g = fakeHistory();
  make(g).stepped("m1", 0, 1);
  assert.deepEqual(g.entries.map((e) => mark(e)?.pos), [0, 1]);
});

test("N4 popstate claims only our token, on the hash it was made on", () => {
  const bh = make(fakeHistory());
  const st = (m) => ({ state: { [BOARD_STATE_KEY]: m } });
  assert.deepEqual(bh.popstate(st({ t: "tok", id: "m1", pos: 3, hash: HASH })), { id: "m1", pos: 3, own: false });
  assert.equal(bh.popstate(st({ t: "old", id: "m1", pos: 3, hash: HASH })), null, "an entry from before a reload");
  assert.equal(bh.popstate(st({ t: "tok", id: "m1", pos: 3, hash: "#/app/G/page/OTHER" })), null, "another page");
  assert.equal(bh.popstate(st({ t: "tok", id: "m1", pos: -1, hash: HASH })), null);
  assert.equal(bh.popstate({ state: null }), null);
  assert.equal(bh.popstate({ state: { pxdAtlas: "a" } }), null);
  assert.equal(bh.popstate(null), null);
});

test("N4 inPlaceHistory is a hidden speed flag, on by default", () => {
  assert.equal(defaultSpeedFlags().inPlaceHistory, true);
  assert.equal(parseSpeedFlags('{"inPlaceHistory":false}').inPlaceHistory, false);
  // The flag's effect on a mounted board is tested in feature.test.js ("inPlaceHistory off leaves history alone").
});

// A browser whose back() only queues: history.state stays on the entry being left until flush() runs the traversals
// and their popstates, as Chromium does a task later.
function lazyHistory(onPop) {
  const h = fakeHistory();
  const queued = [];
  h.go = (n) => queued.push(n);
  h.back = () => h.go(-1);
  h.forward = () => h.go(1);
  h.flush = () => {
    for (const n of queued.splice(0)) {
      const to = h.index + n;
      if (to < 0 || to >= h.entries.length) continue;
      h.index = to;
      onPop({ state: h.state });
    }
  };
  return h;
}

test("Fix BC N4: two toolbar Backs before the first popstate queue two backs, and both landings are ours", () => {
  const pops = [];
  let bh = null;
  const h = lazyHistory((event) => pops.push(bh.popstate(event)));
  bh = make(h);
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 1), "back");
  assert.equal(h.index, 2, "the browser has not moved yet");
  assert.equal(bh.stepped("m1", 1, 0), "back", "the second Back starts from the first one's landing, not from history.state");
  assert.deepEqual(bh.pending("m1"), [1, 0]);
  assert.deepEqual(h.entries.map((e) => mark(e).pos), [0, 1, 2], "no entry re-stamped");
  h.flush();
  assert.deepEqual(pops, [{ id: "m1", pos: 1, own: true }, { id: "m1", pos: 0, own: true }]);
  assert.deepEqual(bh.pending("m1"), []);
});

test("Fix BC N4: a step that is not a Back while backs are on their way is synced once they land", () => {
  const pops = [];
  let bh = null;
  const h = lazyHistory((event) => pops.push(bh.popstate(event)));
  bh = make(h);
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 1), "back");
  // A crumb click straight to the root and a push to a new board, both before the landing.
  assert.equal(bh.stepped("m1", 1, 0), "back");
  assert.equal(bh.pushed("m1", 1), true);
  assert.equal(h.entries.length, 3, "nothing written while the backs are on their way");
  h.flush();
  assert.deepEqual(pops.map((p) => p.own), [true, true]);
  assert.equal(h.index, 1, "the owed push went on top of the landing");
  assert.deepEqual(h.entries.map((e) => mark(e).pos), [0, 1]);
});

test("Fix BC N4: a landing that is not the queued one is not ours, and the queue waits for its own", () => {
  const pops = [];
  let bh = null;
  const h = lazyHistory((event) => pops.push(bh.popstate(event)));
  bh = make(h);
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  bh.stepped("m1", 2, 1);
  assert.deepEqual(bh.popstate({ state: { [BOARD_STATE_KEY]: { t: "tok", id: "m1", pos: 2, hash: HASH } } }), { id: "m1", pos: 2, own: false });
  assert.deepEqual(bh.pending("m1"), [1]);
  bh.forget("m1");
  assert.deepEqual(bh.pending("m1"), [], "an unmounted board's queue goes with it");
});

test("Fix BC N4: stale() is an entry from before a reload on the hash on screen; resync() marks the entry on screen", () => {
  const h = fakeHistory();
  const bh = make(h);
  const st = (m) => ({ state: { [BOARD_STATE_KEY]: m } });
  assert.equal(bh.stale(st({ t: "old", id: "m1", pos: 0, hash: HASH })), true);
  assert.equal(bh.stale(st({ t: "tok", id: "m1", pos: 0, hash: HASH })), false, "ours is not stale");
  assert.equal(bh.stale(st({ t: "old", id: "m1", pos: 0, hash: "#/app/G/page/OTHER" })), false, "another page is a navigation");
  assert.equal(bh.stale({ state: null }), false);
  assert.equal(bh.resync("m1", 3), true);
  assert.deepEqual(mark(h.entries[0]), { t: "tok", id: "m1", pos: 3, hash: HASH });
  assert.equal(h.entries.length, 1, "a resync pushes nothing");
});
