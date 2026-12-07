import assert from "node:assert/strict";
import test from "node:test";
import { applyJump, BOARD_GUARD_MS, BOARD_STATE_KEY, createBoardHistory, jumpDest, jumpPlan } from "../src/model/board-history.js";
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
// A clock for the go() guard: run() fires the timers that are due.
function fakeTimers() {
  const timers = [];
  return {
    later: (fn, ms) => { const t = { fn, ms, done: false }; timers.push(t); return () => { t.done = true; }; },
    run: () => { for (const t of timers.splice(0)) if (!t.done) { t.done = true; t.fn(); } },
    armed: () => timers.filter((t) => !t.done).length,
  };
}
const make = (history, extra = {}) => createBoardHistory({ history, href: () => `https://roam/${HASH}`, hash: () => HASH, token: "tok", later: fakeTimers().later, ...extra });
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

const mk = (id, pos, low = pos, hash = HASH) => ({ t: "tok", id, pos, low, hash });
const pos = (h) => h.entries.map((e) => mark(e)?.pos ?? null);

test("N4 a push marks the entry it leaves and pushes one for the new board, on the same URL", () => {
  const h = fakeHistory({ state: { roam: 1 } });
  const bh = make(h);
  assert.equal(bh.pushed("m1", 1), true);
  assert.equal(h.entries.length, 2);
  assert.deepEqual(mark(h.entries[0]), mk("m1", 0));
  assert.equal(h.entries[0].state.roam, 1, "a state already on the entry is kept");
  assert.deepEqual(mark(h.entries[1]), mk("m1", 1, 0), "the new entry knows our run reaches position 0");
  assert.deepEqual(h.calls, [["replace", `https://roam/${HASH}`], ["push", `https://roam/${HASH}`]]);
  // The next push finds its base already marked: one pushState only.
  h.calls.length = 0;
  bh.pushed("m1", 2);
  assert.deepEqual(h.calls.map((c) => c[0]), ["push"]);
  assert.deepEqual(pos(h), [0, 1, 2]);
  assert.deepEqual(mark(h.entries[2]), mk("m1", 2, 0));
});

test("N4 with no URL to give, pushState keeps the page URL (an empty URL would drop Roam's hash)", () => {
  const h = fakeHistory();
  const bh = createBoardHistory({ history: h, href: () => "", hash: () => HASH, token: "tok" });
  bh.pushed("m1", 1);
  assert.deepEqual(h.calls, [["replace", "(no url)"], ["push", "(no url)"]]);
});

test("N4 a missing history and the flag turned off leave history alone", () => {
  assert.equal(make(null).pushed("m1", 1), false);
  assert.equal(make(null).popstate({ state: { [BOARD_STATE_KEY]: mk("m1", 0) } }), null);
  const off = fakeHistory();
  const bh = make(off, { enabled: () => false });
  assert.equal(bh.pushed("m1", 1), false);
  assert.equal(bh.stepped("m1", 0, 1), "none");
  assert.deepEqual(off.calls, []);
  assert.equal(bh.popstate({ state: { [BOARD_STATE_KEY]: mk("m1", 0) } }), null);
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
  assert.deepEqual(mark(h.entries[1]), mk("m1", 1, 0));
});

test("N4 a jump down our own run is one go(), however far (Fix R3 note 4: no entry left behind)", () => {
  const pops = [];
  let bh = null;
  const h = fakeHistory({ onPop: (event) => pops.push(bh.popstate(event)) });
  bh = make(h);
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  bh.pushed("m1", 3);
  // A nested board deleted twice on the back stack: the mount drops from 3 to 1.
  assert.equal(bh.stepped("m1", 3, 1), "back");
  assert.equal(h.index, 1);
  assert.deepEqual(pops, [{ id: "m1", pos: 1, own: true }]);
  assert.deepEqual(pos(h), [0, 1, 2, 3], "nothing re-stamped: the next Back is entry 0");
});

test("N4 a step when the entry on screen is not ours marks it instead of moving the browser", () => {
  const h = fakeHistory();
  const bh = make(h);
  // No entry stamped (a board left in place before the flag was on): Back replaces the entry with the new position.
  assert.equal(bh.stepped("m1", 2, 1), "replace");
  assert.equal(h.index, 0);
  assert.deepEqual(mark(h.entries[0]), mk("m1", 1));
  // Forward from an unmarked entry marks it first, then pushes.
  const g = fakeHistory();
  make(g).stepped("m1", 0, 1);
  assert.deepEqual(pos(g), [0, 1]);
});

test("Fix R3 must-fix 3: never a back() below the first entry this page load wrote", () => {
  // A fresh tab straight onto a board with two boards on its back stack (no entry pushed yet).
  const h = fakeHistory();
  const bh = make(h);
  assert.equal(bh.stepped("m1", 2, 1), "replace");
  assert.equal(bh.stepped("m1", 1, 0), "replace", "entry 0 is the tab's first: relabel it, no back() into nothing");
  assert.equal(h.index, 0);
  assert.deepEqual(bh.pending("m1"), []);
  assert.deepEqual(mark(h.entries[0]), mk("m1", 0));
  // The next push still works: nothing is wedged.
  assert.equal(bh.pushed("m1", 1), true);
  assert.deepEqual(pos(h), [0, 1]);
  // And a relabel in the middle of a run starts a new run: going below it relabels too.
  const g = fakeHistory();
  const bg = make(g);
  bg.pushed("m1", 1);
  bg.pushed("m1", 2);
  bg.resync("m1", 5);
  assert.deepEqual(pos(g), [0, 1, 4, 5], "a jump up relabels the entry on screen and pushes: a new run from 4");
  assert.deepEqual(mark(g.entries[3]), mk("m1", 5, 4));
  assert.equal(bg.stepped("m1", 5, 3), "replace", "position 3 is not under entry 5's run");
});

test("N4 popstate claims only our token, on the hash it was made on", () => {
  const bh = make(fakeHistory());
  const st = (m) => ({ state: { [BOARD_STATE_KEY]: m } });
  assert.deepEqual(bh.popstate(st(mk("m1", 3))), { id: "m1", pos: 3, own: false });
  assert.equal(bh.popstate(st({ ...mk("m1", 3), t: "old" })), null, "an entry from before a reload");
  assert.equal(bh.popstate(st(mk("m1", 3, 3, "#/app/G/page/OTHER"))), null, "another page");
  assert.equal(bh.popstate(st(mk("m1", -1))), null);
  assert.equal(bh.popstate({ state: null }), null);
  assert.equal(bh.popstate({ state: { pxdAtlas: "a" } }), null);
  assert.equal(bh.popstate(null), null);
  assert.equal(bh.current(st(mk("m9", 2))), true, "an entry of this load no mount needs to claim");
  assert.equal(bh.current(st({ ...mk("m9", 2), t: "old" })), false);
});

test("N4 inPlaceHistory is a hidden speed flag, off by default (Fix R4, live L2 F-N4-1)", () => {
  assert.equal(defaultSpeedFlags().inPlaceHistory, false);
  assert.equal(parseSpeedFlags('{"inPlaceHistory":true}').inPlaceHistory, true);
  assert.equal(parseSpeedFlags('{"inPlaceHistory":false}').inPlaceHistory, false);
  // The flag's effect on a mounted board is tested in feature.test.js ("inPlaceHistory off leaves history alone").
});

// A browser whose go() only queues: history.state stays on the entry being left until flush() runs the traversals
// and their popstates, as Chromium does a task later. A go() past either end delivers nothing.
function lazyHistory(onPop, state = null) {
  const h = fakeHistory({ state });
  const queued = [];
  h.go = (n) => queued.push(n);
  h.back = () => h.go(-1);
  h.forward = () => h.go(1);
  h.flush = () => {
    while (queued.length) {
      const n = queued.shift();
      const to = h.index + n;
      if (to < 0 || to >= h.entries.length) continue;
      h.index = to;
      onPop({ state: h.state });
    }
  };
  h.queued = queued;
  return h;
}
const lazySetup = (state) => {
  const pops = [];
  const clock = fakeTimers();
  let bh = null;
  const h = lazyHistory((event) => pops.push(bh.popstate(event)), state);
  bh = make(h, { later: clock.later });
  return { h, bh, pops, clock };
};

test("Fix R3: two toolbar Backs before the first popstate: the second is owed and paid by the first landing", () => {
  const { h, bh, pops } = lazySetup();
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 1), "back");
  assert.equal(h.index, 2, "the browser has not moved yet");
  assert.equal(bh.stepped("m1", 1, 0), "later");
  assert.deepEqual(bh.pending("m1"), [1]);
  h.flush();
  assert.deepEqual(pops, [{ id: "m1", pos: 1, own: true }, { id: "m1", pos: 0, own: true }]);
  assert.equal(h.index, 0);
  assert.deepEqual(pos(h), [0, 1, 2], "no entry re-stamped");
  assert.deepEqual(bh.pending("m1"), []);
});

test("Fix R3: a push while a back is on its way goes on top of the landing", () => {
  const { h, bh, pops } = lazySetup();
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  assert.equal(bh.stepped("m1", 2, 1), "back");
  assert.equal(bh.pushed("m1", 2), true);
  assert.equal(h.entries.length, 3, "nothing written while the back is on its way");
  h.flush();
  assert.deepEqual(pops.map((p) => p.own), [true]);
  assert.equal(h.index, 2, "the owed push went on top of the landing");
  assert.deepEqual(pos(h), [0, 1, 2]);
});

test("Fix R3 must-fix 3: a back() that delivers nothing is ended by the guard, and history works after it", () => {
  const { h, bh, clock } = lazySetup();
  bh.pushed("m1", 1);
  assert.equal(bh.stepped("m1", 1, 0), "back");
  h.queued.length = 0; // the browser dropped it
  assert.equal(clock.armed(), 1);
  assert.equal(BOARD_GUARD_MS, 400);
  // A push meanwhile is owed.
  assert.equal(bh.pushed("m1", 1), true);
  clock.run();
  assert.deepEqual(bh.pending("m1"), [], "the wait is over");
  assert.deepEqual(mark(h.entries[1]), mk("m1", 1), "the entry on screen took the owed position");
  // Not wedged: the next step writes at once.
  assert.equal(bh.pushed("m1", 2), true);
  assert.deepEqual(pos(h), [0, 1, 2]);
  assert.deepEqual(bh.pending("m1"), []);
});

test("Fix R3 must-fix 3: an unexpected landing (the user's Forward raced our Back) drops the wait; the mount follows", () => {
  const { h, bh, pops } = lazySetup();
  bh.pushed("m1", 1);
  bh.pushed("m1", 2);
  bh.pushed("m1", 3);
  bh.stepped("m1", 3, 2);
  h.flush(); // at entry 2, with entry 3 ahead
  pops.length = 0;
  h.forward(); // the user's Forward, in flight
  assert.equal(bh.stepped("m1", 2, 1), "back", "Cmd+[ before that popstate");
  assert.equal(bh.stepped("m1", 1, 0), "later");
  h.flush();
  assert.deepEqual(pops, [{ id: "m1", pos: 3, own: false }, { id: "m1", pos: 2, own: false }],
    "neither landing is the one we asked for: the mount follows the browser to 3, then 2");
  assert.deepEqual(bh.pending("m1"), []);
  assert.equal(bh.owed("m1"), null, "the owed step is dropped: the user's move wins");
  assert.deepEqual(pos(h), [0, 1, 2, 3]);
});

test("Fix R3 must-fix 2: a step while the Atlas entry is on screen is owed, then written once the Atlas closes", () => {
  // A → B in place, then the Atlas opens on top; clicking tile A steps the mount back to A while the Atlas's close
  // (history.go(-1)) is still on its way.
  const { h, bh, pops } = lazySetup();
  bh.pushed("m1", 1);
  h.pushState({ pxdAtlas: "a", level: null, depth: 1 }, "", `https://roam/${HASH}`);
  assert.equal(bh.stepped("m1", 1, 0), "later", "the Atlas entry is never written");
  assert.equal(bh.owed("m1"), 0);
  h.back(); // the Atlas's close
  h.flush();
  assert.deepEqual(pops[0], { id: "m1", pos: 1, own: true }, "the close lands on B's entry: the mount stays on A");
  h.flush(); // the owed back
  assert.deepEqual(pops[1], { id: "m1", pos: 0, own: true });
  assert.equal(h.index, 0);
  assert.deepEqual(pos(h).slice(0, 2), [0, 1], "Forward from A is B again");
  // Three levels: A → B → C, the Atlas, tile A is a push (as a crumb click is): it goes on top of C's entry.
  const s = lazySetup();
  s.bh.pushed("m1", 1);
  s.bh.pushed("m1", 2);
  s.h.pushState({ pxdAtlas: "a", level: null, depth: 1 }, "", `https://roam/${HASH}`);
  assert.equal(s.bh.pushed("m1", 3), true);
  assert.equal(s.h.entries.length, 4);
  s.h.back();
  s.h.flush();
  assert.deepEqual(pos(s.h), [0, 1, 2, 3], "the Atlas entry is replaced by A's");
  assert.equal(s.h.index, 3);
  s.h.back();
  s.h.flush();
  assert.deepEqual(s.pops.at(-1), { id: "m1", pos: 2, own: false }, "Back from A is C, nothing skipped");
});

test("Fix R3: a landing on the Atlas's own entry keeps the step owed", () => {
  const { h, bh } = lazySetup();
  bh.pushed("m1", 1);
  h.pushState({ pxdAtlas: "a", level: null, depth: 1 }, "", `https://roam/${HASH}`);
  h.pushState({ pxdAtlas: "a", level: "P", depth: 2 }, "", `https://roam/${HASH}`);
  bh.stepped("m1", 1, 0);
  h.back(); // a level up in the Atlas
  h.flush();
  assert.equal(bh.owed("m1"), 0, "still the Atlas's entry: nothing written");
  assert.deepEqual(pos(h), [0, 1, null, null]);
  bh.forget("m1");
  assert.equal(bh.owed("m1"), null, "an unmounted board's owed step goes with it");
});

test("Fix BC N4: stale() is an entry from before a reload on the hash on screen; resync() marks the entry on screen", () => {
  const h = fakeHistory();
  const bh = make(h);
  const st = (m) => ({ state: { [BOARD_STATE_KEY]: m } });
  assert.equal(bh.stale(st({ ...mk("m1", 0), t: "old" })), true);
  assert.equal(bh.stale(st(mk("m1", 0))), false, "ours is not stale");
  assert.equal(bh.stale(st({ ...mk("m1", 0, 0, "#/app/G/page/OTHER"), t: "old" })), false, "another page is a navigation");
  assert.equal(bh.stale({ state: null }), false);
  assert.equal(bh.resync("m1", 0), true);
  assert.deepEqual(mark(h.entries[0]), mk("m1", 0));
  assert.equal(h.entries.length, 1, "a resync of the entry on screen pushes nothing");
});
