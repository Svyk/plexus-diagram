import test from "node:test";
import assert from "node:assert/strict";
import { ATLAS_STATE_KEY, createAtlasRoute } from "../src/model/atlas-route.js";

// A browser history with Roam's measured event orders (spec section 5): openBlock pushes a new hash and fires
// popstate(null) then hashchange; Back fires popstate(state) and, when the hash changed, hashchange.
function makeWorld({ startHash = "#/app/g/page/PAGE1", startState = null } = {}) {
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
    back() { world.go(-1); },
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
  assert.deepEqual(w.entries()[1], { hash: "#/app/g/page/PAGE1", state: { [ATLAS_STATE_KEY]: "TOKEN-A" } });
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
  assert.deepEqual(w.shown.at(-1), { back: true, tileUid: "BOARD1" });
  assert.deepEqual(w.log, [["popstate", { action: "show", skipNavigate: false }], ["hashchange", "keep"]], "the hash changed: onNavigate runs");
  w.log.length = 0;
  w.history.back();
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.log, [["popstate", { action: "hide", skipNavigate: false }]]);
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
