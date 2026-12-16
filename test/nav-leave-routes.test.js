// NAV-1: leaving every view for the route on screen goes back through the route models' own close (Back's path):
// the Atlas's dismiss goes back past each Atlas entry it lands on, so one Back afterwards leaves the page.
import assert from "node:assert/strict";
import test from "node:test";

import { createAtlasRoute, DISMISS_MS } from "../src/model/atlas-route.js";
import { createSurfaceRoute, surfaceEntryOf } from "../src/model/surface-route.js";

// One browser history for both routes. go() lands later (as a browser does) and fires popstate with the landed state;
// the feature's order is surface first, then the Atlas.
function world() {
  const entries = [{ hash: "#/app/g/page/BEFORE", state: null }, { hash: "#/app/g", state: null }];
  let at = 1;
  let clock = 1000;
  const timers = [];
  const shown = [];
  const hidden = [];
  let leaving = false;
  const history = {
    get state() { return entries[at].state; },
    pushState(state) { entries.splice(at + 1); entries.push({ hash: entries[at].hash, state }); at += 1; },
    replaceState(state) { entries[at] = { ...entries[at], state }; },
    go(n) { queueMicrotask(() => land(n)); },
    back() { queueMicrotask(() => land(-1)); },
  };
  const hash = () => entries[at].hash;
  const later = (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); return () => { t.fn = null; }; };
  const atlas = createAtlasRoute({
    history,
    href: () => "u",
    hash,
    now: () => clock,
    later,
    show: (o) => shown.push(o),
    hide: () => hidden.push(1),
  });
  const surface = createSurfaceRoute({ history, href: () => "u", hash, later });
  const log = [];
  function land(n) {
    const to = Math.max(0, Math.min(entries.length - 1, at + n));
    if (to === at) return;
    at = to;
    const event = { state: entries[at].state };
    const hit = surface.popstate(event);
    // The feature's surfacePopstate during a leave: a landing on a surface entry goes back past it.
    if (leaving && hit.kind === "surface") surface.close();
    const a = atlas.popstate(event);
    log.push([at, hit.kind, a.action]);
    if (leaving && !surfaceEntryOf(event.state) && event.state?.pxdAtlas == null) { leaving = false; atlas.dismiss(false); }
  }
  const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  return {
    history,
    atlas,
    surface,
    shown,
    hidden,
    log,
    at: () => at,
    entries,
    settle,
    tick(ms) { clock += ms; for (const t of timers.splice(0)) if (t.fn && t.at <= clock) t.fn(); else timers.push(t); },
    leave() {
      leaving = true;
      atlas.dismiss(true);
      if (surface.here()) surface.close();
    },
  };
}

test("map, then a board on the surface over Daily Notes: a leave lands on Daily Notes in one go and the map never shows", async () => {
  const w = world();
  w.atlas.open({ level: null });
  w.surface.open(["B1"]);
  assert.equal(w.at(), 3);
  const shownBefore = w.shown.length;
  w.leave();
  await w.settle();
  assert.equal(w.at(), 1, "back on Daily Notes' own entry");
  assert.equal(w.shown.length, shownBefore, "the map did not show on the way");
  assert.equal(w.history.state, null);
  // One Back from here leaves for the route before Daily Notes, not one of our entries.
  w.history.back();
  await w.settle();
  assert.equal(w.entries[w.at()].hash, "#/app/g/page/BEFORE");
});

test("map over a board over the map (map, board, map): the leave goes back past all three", async () => {
  const w = world();
  w.atlas.open({ level: null });
  w.surface.open(["B1"]);
  w.atlas.open({ level: "Topic" });
  assert.equal(w.at(), 4);
  w.leave();
  await w.settle();
  assert.equal(w.at(), 1);
  assert.equal(w.history.state, null);
});

test("only the map: dismiss is close() (back by its depth), on a deeper level too", async () => {
  const w = world();
  w.atlas.open({ level: null });
  w.atlas.setLevel("Topic");
  w.atlas.setLevel("Topic/Sub");
  assert.equal(w.at(), 4);
  w.leave();
  await w.settle();
  assert.equal(w.at(), 1);
  assert.ok(w.hidden.length >= 1, "the map hid at once");
});

test("after dismiss(false), or once it lapses, a landing on an Atlas entry shows the map as before", async () => {
  const w = world();
  w.atlas.open({ level: null });
  w.surface.open(["B1"]);
  w.atlas.dismiss(true);
  w.atlas.dismiss(false);
  w.history.back();
  await w.settle();
  assert.equal(w.log.at(-1)[2], "show", "Back from the board shows the map again");
  w.surface.open(["B1"]);
  w.atlas.dismiss(true);
  w.tick(DISMISS_MS + 1);
  w.history.back();
  await w.settle();
  assert.equal(w.log.at(-1)[2], "show");
});
