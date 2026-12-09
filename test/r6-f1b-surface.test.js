import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { createSurfaceRoute, SURFACE_SESSION_KEY, SURFACE_STATE_KEY, surfaceEntryOf, surfaceLocalKey } from "../src/model/surface-route.js";
import { boardLink } from "../src/model/deeplink.js";
import { buildMenu } from "../src/view/menu-model.js";
import { currentPageTitle } from "../src/host/roam-lookup.js";
import { defaultSpeedFlags, parseSpeedFlags } from "../src/settings.js";

// R6 F1b S2/S3: the surface's history rules and its memory across a reload. The feature wiring (mounts, the flip, the
// keep-alive kind, Back and Forward through a live board) is in feature.test.js ("R6 F1b S2: ...").

const HASH = "#/app/G/page/pageHOME1";
const HREF = `https://roam/${HASH}`;

// A browser history whose back/forward/go deliver popstate to `onPop` synchronously.
function fakeHistory({ onPop = () => {}, state = null } = {}) {
  const h = {
    entries: [{ state }],
    index: 0,
    get state() { return h.entries[h.index].state; },
    pushState(next, _title, url) {
      assert.equal(url, HREF, "the URL never changes");
      h.entries.splice(h.index + 1);
      h.entries.push({ state: structuredClone(next) });
      h.index += 1;
    },
    replaceState(next, _title, url) {
      assert.equal(url, HREF);
      h.entries[h.index] = { state: structuredClone(next) };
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
function memStore() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
function fakeTimers() {
  const timers = [];
  return {
    later: (fn) => { const t = { fn, done: false }; timers.push(t); return () => { t.done = true; }; },
    run: () => { for (const t of timers.splice(0)) if (!t.done) { t.done = true; t.fn(); } },
  };
}
function make({ hash = () => HASH, onPop, state } = {}) {
  const pops = [];
  let route = null;
  const h = fakeHistory({ state, onPop: (e) => { pops.push(route.popstate(e)); onPop?.(e); } });
  const session = memStore();
  const local = memStore();
  const timers = fakeTimers();
  route = createSurfaceRoute({ history: h, href: () => HREF, hash, session, local, graph: () => "G", now: () => 1000, later: timers.later });
  return { h, route, pops, session, local, timers };
}

test("S2 surface route: an open is one entry with the same URL; dives add entries; Back and Forward land on them", () => {
  const { h, route, pops } = make();
  assert.equal(route.open(["boardAAA1"]), true);
  assert.equal(h.entries.length, 2);
  assert.deepEqual(surfaceEntryOf(h.state), { uids: ["boardAAA1"], depth: 1, hash: HASH });
  route.push(["boardAAA1", "childBBB1"]);
  assert.deepEqual(surfaceEntryOf(h.state), { uids: ["boardAAA1", "childBBB1"], depth: 2, hash: HASH });
  h.back();
  assert.deepEqual(pops.at(-1), { kind: "surface", uids: ["boardAAA1"] });
  h.back();
  assert.deepEqual(pops.at(-1), { kind: "other" }, "below the surface: the page");
  h.forward();
  assert.deepEqual(pops.at(-1), { kind: "surface", uids: ["boardAAA1"] }, "Forward opens it again");
});

test("S2 surface route: an Atlas entry over the surface is the map's (the surface stays under it)", () => {
  const { h, route, pops } = make();
  route.open(["boardAAA1"]);
  h.pushState({ pxdAtlas: "tok", level: null, depth: 1 }, "", HREF);
  route.push(["boardBBB1"]);
  h.back();
  assert.deepEqual(pops.at(-1), { kind: "atlas" });
  h.back();
  assert.deepEqual(pops.at(-1), { kind: "surface", uids: ["boardAAA1"] }, "the board before the map jump (N4)");
  h.forward();
  h.forward();
  assert.deepEqual(pops.at(-1), { kind: "surface", uids: ["boardBBB1"] });
});

test("S2 surface route: close goes back past every surface entry; its landing is not a reopen", () => {
  const { h, route, pops, session, local } = make();
  route.open(["boardAAA1"]);
  route.push(["boardAAA1", "childBBB1"]);
  assert.ok(session.getItem(SURFACE_SESSION_KEY));
  assert.equal(route.close(), true);
  assert.equal(h.index, 0, "back to the entry beneath the first surface entry");
  assert.deepEqual(pops.at(-1), { kind: "closed" });
  assert.equal(session.getItem(SURFACE_SESSION_KEY), null);
  assert.equal(local.getItem(surfaceLocalKey("G")), null);
});

test("S2 surface route: a close that lands on another surface entry strips it; a close with no popstate is ended by the guard", () => {
  const a = make();
  a.route.open(["boardAAA1"]);
  a.route.push(["boardBBB1"]);
  // The depth drifted: the entry on screen claims depth 1 though two surface entries are stacked.
  a.h.replaceState({ [SURFACE_STATE_KEY]: { uids: ["boardBBB1"], depth: 1, hash: HASH } }, "", HREF);
  a.route.close();
  assert.deepEqual(a.pops.at(-1), { kind: "closed" });
  assert.equal(surfaceEntryOf(a.h.state), null, "it never reopens a ghost");

  // go() past the start: no popstate. The guard takes the surface state off the entry on screen.
  const b = make();
  b.route.open(["boardAAA1"]);
  b.h.go = () => {};
  b.route.close();
  assert.equal(b.route.closing(), true);
  b.timers.run();
  assert.equal(b.route.closing(), false);
  assert.equal(surfaceEntryOf(b.h.state), null);
});

test("S2 surface route: an entry from another hash is not the surface's (a route change below it)", () => {
  let hash = HASH;
  const { h, route, pops } = make({ hash: () => hash });
  route.open(["boardAAA1"]);
  hash = "#/app/G/page/pageOTHER";
  h.back();
  h.forward();
  assert.deepEqual(pops.at(-1), { kind: "other" });
});

test("D2: a reload reopens from sessionStorage; localStorage only when the session has none and the hash matches", () => {
  const rec = (uids, hash) => JSON.stringify({ uid: uids.at(-1), uids, hash, t: 1 });
  const a = make();
  a.session.setItem(SURFACE_SESSION_KEY, rec(["boardAAA1", "childBBB1"], HASH));
  a.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], HASH));
  assert.deepEqual(a.route.restore(), ["boardAAA1", "childBBB1"], "the session record wins");

  const b = make();
  b.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], HASH));
  assert.deepEqual(b.route.restore(), ["boardZZZ1"], "a new window on the same page");

  const c = make();
  c.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], "#/app/G/page/pageOTHER"));
  assert.equal(c.route.restore(), null, "another page: nothing");

  const d = make();
  d.session.setItem(SURFACE_SESSION_KEY, rec(["boardAAA1"], "#/app/G/page/pageOTHER"));
  d.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], HASH));
  assert.equal(d.route.restore(), null, "a session record on another hash is this tab's answer: nothing");

  // A restore whose entry is already on screen (a reload keeps history.state) replaces it instead of stacking another.
  const e = make({ state: { [SURFACE_STATE_KEY]: { uids: ["boardAAA1"], depth: 1, hash: HASH } } });
  e.route.open(["boardAAA1"]);
  assert.equal(e.h.entries.length, 1);
  assert.deepEqual(surfaceEntryOf(e.h.state).uids, ["boardAAA1"]);
});

test("Q1-R 9: a localStorage record older than 24 hours is ignored; the sessionStorage record has no age limit", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const rec = (uids, t) => JSON.stringify({ uid: uids.at(-1), uids, hash: HASH, t });
  const at = (nowMs) => {
    const x = make();
    x.route = createSurfaceRoute({ history: x.h, href: () => HREF, hash: () => HASH, session: x.session, local: x.local, graph: () => "G", now: () => nowMs, later: x.timers.later });
    return x;
  };
  const now = 10 * DAY;
  const fresh = at(now);
  fresh.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], now - DAY + 60000));
  assert.deepEqual(fresh.route.restore(), ["boardZZZ1"], "under a day: a new window reopens it");
  const old = at(now);
  old.local.setItem(surfaceLocalKey("G"), rec(["boardZZZ1"], now - DAY - 60000));
  assert.equal(old.route.restore(), null, "over a day: ignored");
  const noTime = at(now);
  noTime.local.setItem(surfaceLocalKey("G"), JSON.stringify({ uid: "boardZZZ1", uids: ["boardZZZ1"], hash: HASH }));
  assert.equal(noTime.route.restore(), null, "no time: its age is unknown, ignored");
  const sess = at(now);
  sess.session.setItem(SURFACE_SESSION_KEY, rec(["boardAAA1"], 1));
  assert.deepEqual(sess.route.restore(), ["boardAAA1"], "the session record (a reload of this window) never expires");
});

test("D2: every open and push is remembered; a landing on a surface entry is not (Q1-R 8); an ordinary landing forgets", () => {
  const { h, route, pops, session, local } = make();
  route.open(["boardAAA1"]);
  assert.deepEqual(JSON.parse(session.getItem(SURFACE_SESSION_KEY)).uids, ["boardAAA1"]);
  assert.deepEqual(JSON.parse(local.getItem(surfaceLocalKey("G"))).uids, ["boardAAA1"]);
  route.push(["boardBBB1"]);
  h.back();
  assert.deepEqual(pops.at(-1), { kind: "surface", uids: ["boardAAA1"] });
  // The caller remembers only when the surface really opens (a landing in the quiet window, or onto a gone board, is
  // refused and must not re-arm the reload restore).
  assert.deepEqual(JSON.parse(session.getItem(SURFACE_SESSION_KEY)).uids, ["boardBBB1"], "the landing alone writes nothing");
  route.remember(["boardAAA1"]);
  assert.deepEqual(JSON.parse(session.getItem(SURFACE_SESSION_KEY)).uids, ["boardAAA1"]);
  h.back();
  assert.equal(session.getItem(SURFACE_SESSION_KEY), null);
  assert.equal(local.getItem(surfaceLocalKey("G")), null);
});

test("S2: openOnSurface is a speed flag, on by default, and can be turned off", () => {
  assert.equal(defaultSpeedFlags().openOnSurface, true);
  assert.equal(parseSpeedFlags('{"openOnSurface":false}').openOnSurface, false);
});

test("D3: Copy board link is in the board menu and copies the board's own route", () => {
  const ids = buildMenu("board-menu", {}).map((row) => row?.id).filter(Boolean);
  assert.ok(ids.includes("copy-board-link"));
  assert.equal(boardLink({ graph: "G", boardUid: "boardAAA1", origin: `https://roamresearch.com/${HASH}` }), "https://roamresearch.com/#/app/G/page/boardAAA1");
  assert.equal(boardLink({ graph: "G", boardUid: "boardAAA1", origin: "file:///app/index.html" }), "https://roamresearch.com/#/app/G/page/boardAAA1");
  assert.equal(boardLink({ graph: "G", boardUid: "", origin: "https://roamresearch.com/" }), "");
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /case "copy-board-link": \{\n\s*const link = boardLink\(\{ graph, boardUid, origin: win\?\.location\?\.href \|\| "" \}\);/);
});

test("D1.6: the board view keeps full screen through route events while it is on the surface", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /watchRouteExit\(\{ boardUid: routeUid, onExit: \(\) => \{ if \(isFullscreen && holdFullscreen\?\.\(\) !== true\) requestFullscreen\(false\); \}, win \}\)/);
});

test("D1.7: Ask AI's current page asks the surface first", async () => {
  const titles = { boardAAA1: "Host page", pageHOME1: "Home" };
  const w = {
    __plexusDiagram: { surfaceUid: () => "boardAAA1" },
    roamAlphaAPI: {
      ui: { mainWindow: { getOpenPageOrBlockUid: async () => "pageHOME1" } },
      data: {
        q: (query, uid) => {
          if (query.includes(":node/title ?t]]") && query.includes("[?p :block/uid ?u]")) return uid === "pageHOME1" ? [["Home"]] : [];
          return uid === "boardAAA1" ? [[titles.boardAAA1]] : [];
        },
      },
    },
  };
  assert.equal(await currentPageTitle(w), "Host page");
  w.__plexusDiagram.surfaceUid = () => null;
  assert.equal(await currentPageTitle(w), "Home");
});
