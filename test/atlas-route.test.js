import test from "node:test";
import assert from "node:assert/strict";
import { ATLAS_MAX_DEPTH, ATLAS_STATE_KEY, BACK_GUARD_MS, createAtlasRoute } from "../src/model/atlas-route.js";

// A browser history with Roam's measured event orders (spec section 5): openBlock pushes a new hash and fires
// popstate(null) then hashchange; Back fires popstate(state) and, when the hash changed, hashchange.
function makeWorld({ startHash = "#/app/g/page/PAGE1", startState = null, lateBack = false } = {}) {
  const entries = [{ hash: startHash, state: startState }];
  let at = 0;
  const events = [];
  let route = null;
  const timers = new Map();
  let seq = 0;
  let clock = 1000;
  const shown = [];
  const hidden = [];
  const navigated = [];
  const log = [];
  let open = false;
  let zoomResolve = null;
  // The browser dispatches history events later: one raised inside a handler runs after that handler returns.
  let busy = false;
  const queue = [];
  const lateBacks = []; // with lateBack, history.back() lands only on world.landBack()
  const deliver = (ev) => {
    queue.push(ev);
    if (busy) return;
    busy = true;
    while (queue.length) {
      const next = queue.shift();
      events.push(next);
      if (next.type === "popstate") log.push(["popstate", route.popstate({ state: next.state })]);
      else log.push(["hashchange", route.hashchange()]);
    }
    busy = false;
  };
  const history = {
    get state() { return entries[at].state; },
    get length() { return entries.length; },
    pushState(state, _t, _url) { entries.splice(at + 1); entries.push({ hash: entries[at].hash, state }); at += 1; },
    replaceState(state) { entries[at] = { ...entries[at], state }; },
    back() { if (lateBack) lateBacks.push(-1); else world.go(-1); },
    go(delta) { if (lateBack) lateBacks.push(delta); else world.go(delta); },
    forward() { world.go(1); },
  };
  const world = {
    history,
    entries: () => entries.map((e) => ({ ...e })),
    at: () => at,
    events,
    log,
    shown,
    hidden,
    navigated,
    isOpen: () => open,
    clock: (ms) => { clock += ms; for (const [id, t] of [...timers]) if (t.at <= clock) { timers.delete(id); t.fn(); } },
    // Roam navigation (openBlock, a sidebar link): a new entry, popstate(null), hashchange.
    roamNavigate(hash) {
      const prev = entries[at].hash;
      entries.splice(at + 1);
      entries.push({ hash, state: { roam: hash } });
      at += 1;
      deliver({ type: "popstate", state: null });
      if (hash !== prev) deliver({ type: "hashchange" });
    },
    go(delta) {
      const next = at + delta;
      if (next < 0 || next >= entries.length) return;
      const prev = entries[at].hash;
      at = next;
      deliver({ type: "popstate", state: entries[at].state });
      if (entries[at].hash !== prev) deliver({ type: "hashchange" });
    },
    // Roam's sidebar: clicking the page already open fires popstate(null) and leaves history.state.
    clickOpenPage() { deliver({ type: "popstate", state: null }); },
    finishZoom() { zoomResolve?.(); zoomResolve = null; },
    landBack() { const d = lateBacks.shift(); if (d) world.go(d); },
    backsInFlight: () => lateBacks.length,
    // The user's Back button (always delivered at once).
    userBack() { world.go(-1); },
  };
  route = createAtlasRoute({
    history,
    href: () => `https://roamresearch.com/${entries[at].hash}`,
    hash: () => entries[at].hash,
    now: () => clock,
    token: "TOKEN-A",
    later: (fn, ms) => { const id = ++seq; timers.set(id, { at: clock + ms, fn }); return () => timers.delete(id); },
    show: (opts) => { open = true; shown.push(opts); },
    hide: (opts) => { if (open) hidden.push(opts); open = false; },
    zoom: () => new Promise((resolve) => { zoomResolve = resolve; }),
    navigate: (uid) => { navigated.push(uid); world.roamNavigate(`#/app/g/page/${uid}`); },
  });
  world.route = route;
  return world;
}

const flush = () => new Promise((r) => setImmediate(r));

test("open pushes the Atlas state with the unchanged URL; close goes back and skips onNavigate on the same hash", () => {
  const w = makeWorld();
  w.route.open({ focusUid: null });
  assert.equal(w.isOpen(), true);
  assert.equal(w.entries().length, 2);
  assert.deepEqual(w.entries()[1], { hash: "#/app/g/page/PAGE1", state: { [ATLAS_STATE_KEY]: "TOKEN-A", level: null, depth: 1 } });
  assert.equal(w.route.mine(), true);
  w.route.close();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]], "the close's own popstate skips onNavigate");
});

test("a second open while the Atlas state is current pushes nothing", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.open({});
  assert.equal(w.entries().length, 2);
});

test("tile click: cover, openBlock's popstate(null) and hashchange keep the Atlas; first paint fades it out", async () => {
  const w = makeWorld();
  w.route.open({});
  assert.equal(w.route.openTile("BOARD1", { onScreen: null, willPaint: true }), "cover");
  assert.deepEqual(w.navigated, ["BOARD1"]);
  assert.deepEqual(w.log, [["popstate", { action: "cover", skipNavigate: false }], ["hashchange", "keep"]]);
  assert.equal(w.isOpen(), true, "stays on top while the board opens");
  assert.equal(w.route.covering(), "BOARD1");
  w.route.painted("OTHER");
  assert.equal(w.isOpen(), true, "another board's paint does not end the cover");
  w.route.painted("BOARD1");
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.hidden.at(-1), { fade: true });
  assert.equal(w.route.covering(), null);
});

test("the cover hides at 1,500 ms when the board never paints", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.clock(1499);
  assert.equal(w.isOpen(), true);
  w.clock(1);
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.hidden.at(-1), { fade: false });
});

test("a tile with no Plexus first paint hides when the zoom ends", async () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("NATIVE1", { willPaint: false });
  await flush();
  assert.equal(w.isOpen(), true);
  w.finishZoom();
  await flush();
  assert.equal(w.isOpen(), false);
});

test("Back from the board shows the Atlas again on that tile; Back again hides; Forward shows; Forward again hides", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.route.painted("BOARD1");
  w.log.length = 0;
  w.history.back();
  assert.equal(w.isOpen(), true);
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: "BOARD1", level: null });
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: false }], ["hashchange", "keep"]], "the hash changed: onNavigate runs");
  w.log.length = 0;
  w.history.back();
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]], "same hash, it only closed the Atlas");
  w.log.length = 0;
  w.history.forward();
  assert.equal(w.isOpen(), true);
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: true }]], "same hash, Atlas open: onNavigate skipped");
  w.history.forward();
  assert.equal(w.isOpen(), false);
});

test("Back during a cover shows the Atlas and cancels the cover", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.history.back();
  assert.equal(w.isOpen(), true);
  assert.equal(w.route.covering(), null);
  w.route.painted("BOARD1");
  w.clock(2000);
  assert.equal(w.isOpen(), true, "neither the late paint nor the timer hides it");
});

test("the clicked tile is the board already on screen: no navigation, close", () => {
  const w = makeWorld();
  w.route.open({ focusUid: "BOARD1" });
  assert.equal(w.route.openTile("BOARD1", { onScreen: "BOARD1" }), "close");
  assert.deepEqual(w.navigated, []);
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0, "went back off the Atlas entry");
});

test("a second open over a board pushes a new Atlas entry above the board's", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.route.painted("BOARD1");
  w.route.open({ focusUid: "BOARD1" });
  assert.equal(w.entries().length, 4);
  assert.equal(w.route.mine(), true);
  w.route.close();
  assert.equal(w.isOpen(), false);
  assert.equal(w.entries()[w.at()].hash, "#/app/g/page/BOARD1", "closing lands on the board");
});

test("navigation while open (sidebar link) hides the Atlas", () => {
  const w = makeWorld();
  w.route.open({});
  w.roamNavigate("#/app/g/page/ELSEWHERE");
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: false }], ["hashchange", "hide"]]);
});

test("a hashchange alone while the Atlas state is not current hides it", () => {
  const w = makeWorld();
  w.route.open({});
  w.history.replaceState({ roam: 1 });
  assert.equal(w.route.hashchange(), "hide");
  assert.equal(w.isOpen(), false);
});

test("popstate with a null event state while the Atlas state is current closes it (the open page clicked in Roam's sidebar)", () => {
  const w = makeWorld();
  w.route.open({});
  w.clickOpenPage();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0, "history.back() took the Atlas entry off");
  assert.deepEqual(w.log[0], ["popstate", { action: "close", skipNavigate: true }]);
});

test("leaving for the page underneath closes (back) and then reveals; another page hides and navigates", () => {
  const w = makeWorld();
  const went = [];
  w.route.open({});
  w.route.leave({ samePage: true, go: () => went.push(["reveal", w.at()]) });
  assert.equal(w.isOpen(), false);
  assert.deepEqual(went, [["reveal", 0]]);
  w.route.open({});
  w.route.leave({ samePage: false, go: () => { went.push(["nav"]); w.roamNavigate("#/app/g/page/OTHER"); } });
  assert.equal(w.isOpen(), false);
  assert.equal(w.entries().length, 3, "the Atlas entry stays under the new page; Back would show it again");
});

test("reload with a stale Atlas state clears it and does not open", () => {
  const w = makeWorld({ startState: { [ATLAS_STATE_KEY]: "OLD" } });
  w.route.load();
  assert.equal(w.history.state, null);
  assert.equal(w.isOpen(), false);
  assert.equal(w.shown.length, 0);
});

test("a popstate carrying another load's token is cleared and hides", () => {
  const w = makeWorld();
  w.history.pushState({ [ATLAS_STATE_KEY]: "OLD" });
  w.history.pushState({ roam: 1 });
  w.route.open({});
  w.history.back();
  w.history.back();
  assert.equal(w.isOpen(), false);
  assert.equal(w.history.state, null, "the stale token is replaced");
});

test("dispose cancels a cover", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.route.dispose();
  w.clock(5000);
  assert.equal(w.isOpen(), true, "no timer fired after dispose");
});

test("D1: the user's Back off the Atlas on the same hash closes it and skips onNavigate", () => {
  const w = makeWorld();
  w.route.open({});
  w.userBack();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]]);
});

test("D1: leaving the Atlas for an entry with a different hash still navigates", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.route.painted("BOARD1");
  w.history.back(); // the Atlas again, over PAGE1
  assert.equal(w.isOpen(), true);
  w.log.length = 0;
  w.history.forward(); // lands on BOARD1: another hash
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.log[0], ["popstate", { action: "hide", skipNavigate: false }]);
});

test("D1: Atlas not showing and not ours: popstate(null) on the same hash is a navigation", () => {
  const w = makeWorld();
  w.clickOpenPage();
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: false }]]);
});

test("D1: isShowing, when given, decides whether the Atlas was on screen", () => {
  const history = { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() { this.state = null; } };
  let onScreen = false;
  const route = createAtlasRoute({ history, hash: () => "#/h", href: () => "u", token: "T", isShowing: () => onScreen });
  route.open({});
  history.state = null; // the user's Back landed
  assert.equal(route.popstate({ state: null }).skipNavigate, false, "the view never came up: a navigation");
  route.open({});
  onScreen = true;
  history.state = null;
  assert.equal(route.popstate({ state: null }).skipNavigate, true);
});

test("D2: open, close, open, then the late popstate(null): the Atlas stays on an entry that carries our state", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.close();
  assert.equal(w.backsInFlight(), 1);
  w.route.open({});
  assert.equal(w.isOpen(), true);
  w.landBack();
  assert.equal(w.isOpen(), true, "the late back does not hide the Atlas just opened");
  assert.equal(w.route.mine(), true, "the entry carries our state again");
  assert.equal(w.history.state[ATLAS_STATE_KEY], "TOKEN-A");
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: true }]]);
  w.log.length = 0;
  w.userBack();
  assert.equal(w.isOpen(), false, "one Back closes it");
  assert.equal(w.at(), 0);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]]);
});

test("D2: open, close, open, close with the back still in flight: one back, closed at the end", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.close();
  w.route.open({});
  w.route.close();
  assert.equal(w.backsInFlight(), 1, "no second history.back()");
  w.landBack();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0);
  assert.equal(w.history.state, null);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]]);
});

// ---- Atlas levels (docs/spec-plexus-levels.md section 6) ----

const at = (level, depth) => ({ [ATLAS_STATE_KEY]: "TOKEN-A", level, depth });

test("levels: enter two levels, then close leaves in one step with one go(-3)", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("Projects", { fromId: "stack:Projects" });
  w.route.setLevel("Projects/Alpha");
  assert.deepEqual(w.entries().map((e) => e.state), [null, at(null, 1), at("Projects", 2), at("Projects/Alpha", 3)]);
  assert.equal(w.route.level(), "Projects/Alpha");
  assert.equal(w.route.depth(), 3);
  assert.deepEqual(w.shown.slice(-2), [{ fromId: "stack:Projects", level: "Projects" }, { level: "Projects/Alpha" }]);
  assert.equal(w.events.length, 0, "entering a level fires nothing");
  w.route.setLevel("Projects/Alpha");
  assert.equal(w.entries().length, 4, "the level shown: no-op");
  w.route.close();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }]]);
  assert.equal(w.route.depth(), 0);
  assert.equal(w.route.level(), null);
});

test("levels: enter, open a tile, Back three times: the tile is focused once", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("Projects");
  w.route.openTile("BOARD1");
  w.route.painted("BOARD1");
  w.history.back();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: "BOARD1", level: "Projects" });
  assert.equal(w.route.lastTile(), null, "used once");
  w.history.back();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: null }, "the root, no tile");
  assert.equal(w.isOpen(), true);
  w.history.back();
  assert.equal(w.isOpen(), false);
  assert.equal(w.at(), 0);
});

test("levels: Esc up at depth 3 pushes a new visit; Forward then does nothing; Back walks the visits", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("A");
  w.route.setLevel("A/B");
  w.route.setLevel("A");
  assert.deepEqual(w.entries().map((e) => e.state), [null, at(null, 1), at("A", 2), at("A/B", 3), at("A", 4)]);
  w.history.forward();
  assert.equal(w.events.length, 0, "no entry ahead: nothing fires");
  assert.equal(w.route.depth(), 4);
  w.history.back();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: "A/B" });
  assert.equal(w.route.depth(), 3);
  w.history.forward();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: "A" });
  w.route.close();
  assert.equal(w.at(), 0, "close from depth 4 goes back 4");
});

test("levels: a Roam navigation at depth 2 hides the Atlas; Back shows that level again", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("Projects");
  w.roamNavigate("#/app/g/page/OTHER");
  assert.equal(w.isOpen(), false);
  w.log.length = 0;
  w.history.back();
  assert.equal(w.isOpen(), true);
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: "Projects" });
  assert.equal(w.route.depth(), 2);
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: false }], ["hashchange", "keep"]]);
  w.route.close();
  assert.equal(w.at(), 0);
});

test("levels: open({ level }) and setLevel while a close is in flight touch no history; the landing pushes that level", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.setLevel("A");
  w.route.setLevel("A/B");
  w.route.close();
  assert.equal(w.backsInFlight(), 1);
  w.route.open({ level: "X" });
  w.route.setLevel("Y");
  assert.equal(w.entries().length, 4, "no history while the back is in flight");
  assert.equal(w.at(), 3);
  assert.deepEqual(w.shown.slice(-2), [{ level: "X" }, { level: "Y" }]);
  w.landBack();
  assert.equal(w.at(), 1);
  assert.deepEqual(w.entries().map((e) => e.state), [null, at("Y", 1)]);
  assert.equal(w.isOpen(), true);
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: true }]]);
  w.userBack();
  assert.equal(w.isOpen(), false, "one Back closes it");
});

test("levels: a setLevel while a close is in flight with no open after it shows nothing", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.setLevel("A");
  w.route.close();
  const shown = w.shown.length;
  w.route.setLevel("B");
  assert.equal(w.shown.length, shown);
  w.landBack();
  assert.equal(w.isOpen(), false);
  assert.equal(w.history.state, null);
});

test("levels: the landing entry is ours while an open waits: it is replaced with that level and its own depth", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.setLevel("A");
  w.history.replaceState(at("A", 1)); // the depth had drifted: go(-1) lands on the root entry
  w.route.close();
  w.route.open({ level: "X" });
  w.landBack();
  assert.equal(w.at(), 1);
  assert.deepEqual(w.history.state, at("X", 1));
  assert.equal(w.entries().length, 3, "nothing pushed");
  assert.equal(w.isOpen(), true);
});

test("levels: past depth 32 setLevel replaces the top entry; close still leaves in one step", () => {
  const w = makeWorld();
  w.route.open({});
  for (let i = 1; i <= 40; i += 1) w.route.setLevel(`L${i}`);
  assert.equal(ATLAS_MAX_DEPTH, 32);
  assert.equal(w.route.depth(), 32);
  assert.equal(w.entries().length, 33);
  assert.equal(w.route.level(), "L40");
  w.route.close();
  assert.equal(w.at(), 0);
  assert.equal(w.isOpen(), false);
});

test("levels: a go past the start fires nothing; after 400 ms the entry stops being ours and open works", () => {
  const w = makeWorld();
  w.route.open({});
  w.history.replaceState(at(null, 5)); // a depth the history cannot go back by
  w.route.close();
  assert.equal(w.events.length, 0);
  w.route.open({ level: "X" });
  assert.equal(w.isOpen(), true, "the open waits for the back");
  w.route.close();
  w.clock(BACK_GUARD_MS - 1);
  assert.equal(w.history.state[ATLAS_STATE_KEY], "TOKEN-A");
  w.clock(1);
  assert.equal(w.history.state, null, "the guard cleared the entry");
  w.route.open({ level: "Y" });
  assert.equal(w.route.mine(), true);
  assert.deepEqual(w.history.state, at("Y", 1));
  w.route.close();
  assert.equal(w.isOpen(), false);
  assert.equal(w.history.state, null);
});

test("levels: the guard keeps an open that came meanwhile on its entry", () => {
  const w = makeWorld();
  w.route.open({});
  w.history.replaceState(at(null, 5));
  w.route.close();
  w.route.open({ level: "X" });
  w.clock(BACK_GUARD_MS);
  assert.deepEqual(w.history.state, at("X", 5));
  assert.equal(w.isOpen(), true);
});

test("levels: a close that lands on another Atlas entry (drifted depth) goes back again without showing", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("A");
  w.route.setLevel("B");
  w.history.replaceState(at("B", 1));
  const shown = w.shown.length;
  w.route.close();
  assert.equal(w.at(), 0);
  assert.equal(w.isOpen(), false);
  assert.equal(w.shown.length, shown, "never flashed open");
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: true }], ["popstate", { action: "hide", skipNavigate: true }]]);
});

test("levels: after four drift retries the entry stops being ours", () => {
  const w = makeWorld();
  w.route.open({});
  w.history.replaceState(at(null, 1));
  for (let i = 1; i <= 5; i += 1) {
    w.route.setLevel(`L${i}`);
    w.history.replaceState(at(`L${i}`, 1));
  }
  const shown = w.shown.length;
  w.route.close();
  assert.equal(w.at(), 1, "1 + 4 retries from index 6");
  assert.equal(w.history.state, null);
  assert.equal(w.isOpen(), false);
  assert.equal(w.shown.length, shown);
});

test("levels: open on our own entry (after a leave that did not navigate) keeps the depth", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.setLevel("A");
  w.route.leave({ samePage: false, go: () => {} });
  assert.equal(w.isOpen(), false);
  assert.equal(w.route.mine(), true);
  w.route.open({ level: "B", focusUid: "x" });
  assert.deepEqual(w.shown.at(-1), { level: "B", focusUid: "x" });
  assert.equal(w.entries().length, 3, "nothing pushed");
  assert.deepEqual(w.history.state, at("B", 2));
  w.route.open({ level: "B" });
  assert.deepEqual(w.history.state, at("B", 2));
  w.route.close();
  assert.equal(w.at(), 0);
});

test("levels: setLevel and open clear the tile from the last board; dispose cancels the back guard", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  w.route.painted("BOARD1");
  w.history.back();
  w.history.forward();
  assert.equal(w.route.lastTile(), null, "the first return used it");
  w.route.openTile("BOARD2");
  w.route.setLevel("A");
  assert.equal(w.route.lastTile(), null);
  w.route.openTile("BOARD3");
  w.route.open({});
  assert.equal(w.route.lastTile(), null);
  const v = makeWorld();
  v.route.open({});
  v.history.replaceState(at(null, 9));
  v.route.close();
  v.route.dispose();
  v.clock(5000);
  assert.equal(v.history.state[ATLAS_STATE_KEY], "TOKEN-A", "no guard ran after dispose");
});

test("levels (host finding 1): a Back that lands on an Atlas entry while the Atlas shows clears the tile from the last board", () => {
  const w = makeWorld();
  w.route.open({});
  w.route.openTile("BOARD1");
  assert.equal(w.route.lastTile(), "BOARD1");
  w.userBack();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: null }, "the cover was still up: no tile to focus");
  assert.equal(w.route.lastTile(), null, "every landing on our entry clears it");
  w.roamNavigate("#/app/g/page/OTHER");
  assert.equal(w.isOpen(), false);
  w.userBack();
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: null, level: null }, "a later return focuses no stale tile");
});

test("R3-C6: open, close, open, then leave for another page before the back lands: the Atlas stays closed there", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.close();
  w.route.open({});
  w.route.leave({ samePage: false, go: () => w.roamNavigate("#/app/g/page/B") });
  assert.equal(w.isOpen(), false, "the landing popstate does not show the Atlas over page B");
  assert.notEqual(w.history.state?.[ATLAS_STATE_KEY], "TOKEN-A", "page B's entry carries no Atlas state");
  assert.equal(w.entries().filter((e) => e.state?.[ATLAS_STATE_KEY]).length <= 1, true, "no Atlas entry was pushed onto page B");
  w.clock(BACK_GUARD_MS + 1);
  assert.equal(w.isOpen(), false);
  assert.notEqual(w.history.state?.[ATLAS_STATE_KEY], "TOKEN-A");
});

test("R3-C6: open, close, open, then a tile before the back lands: the board opens with no Atlas entry on it", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.close();
  w.route.open({});
  w.route.openTile("TILE1", { onScreen: null, willPaint: true });
  w.route.painted("TILE1");
  assert.equal(w.isOpen(), false, "the board's first paint ends the cover and the Atlas is gone");
  assert.equal(w.entries().at(-1).hash, "#/app/g/page/TILE1");
  assert.notEqual(w.history.state?.[ATLAS_STATE_KEY], "TOKEN-A", "the board's entry carries no Atlas state");
});

test("R3-C6: an open with a focusUid while a close is in flight keeps that focus when the back lands", () => {
  const w = makeWorld({ lateBack: true });
  w.route.open({});
  w.route.close();
  w.route.open({ focusUid: "BRD1", level: "Projects" });
  w.shown.length = 0;
  w.landBack();
  assert.equal(w.isOpen(), true);
  assert.equal(w.shown.at(-1).focusUid, "BRD1");
  assert.equal(w.shown.at(-1).level, "Projects");
});
