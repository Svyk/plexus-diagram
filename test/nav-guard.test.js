// NAV-1: a request for the route the main window is already on, while a Plexus view covers it, leaves those views.
import assert from "node:assert/strict";
import test from "node:test";

import {
  NAV_FNS,
  NAV_GUARD_KEY,
  NAV_LINK_SELECTOR,
  createNavGuard,
  linkTarget,
  requestTarget,
  routeOfHash,
  sameRoute,
} from "../src/model/nav-guard.js";

const DN = "#/app/g";
const PAGE = "#/app/g/page/PAGE1";

function world({ hash = DN, covering = true, navigates = false } = {}) {
  const calls = [];
  const state = { hash, covering, leaves: [], timers: [] };
  const mw = {};
  // The originals: a request for another route moves the hash (navigates: true), one for the route on screen does not.
  mw.openDailyNotes = function () { calls.push(["openDailyNotes", this === mw]); if (navigates) state.hash = DN; return Promise.resolve("dn"); };
  mw.openPage = function (arg) {
    calls.push(["openPage", arg]);
    if (arg?.page?.uid === "MISSING") return Promise.reject(new Error("no such page"));
    if (navigates) state.hash = `#/app/g/page/${arg?.page?.uid}`;
    return Promise.resolve("page");
  };
  mw.openBlock = function (arg) { calls.push(["openBlock", arg]); if (navigates) state.hash = `#/app/g/page/${arg?.block?.uid}`; return "block"; };
  const originals = { ...mw };
  const listeners = new Map();
  const doc = {
    addEventListener(type, fn, capture) { listeners.set(`${type}:${capture}`, fn); },
    removeEventListener(type, fn, capture) { if (listeners.get(`${type}:${capture}`) === fn) listeners.delete(`${type}:${capture}`); },
  };
  const win = { document: doc };
  const make = () => createNavGuard({
    win,
    doc,
    mainWindow: () => mw,
    hash: () => state.hash,
    covering: () => state.covering,
    leave: (why) => state.leaves.push(why),
    titleUid: (title) => (title === "Page one" ? "PAGE1" : null),
    later: (fn) => { state.timers.push(fn); return () => { state.timers = state.timers.filter((t) => t !== fn); }; },
  });
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    const run = state.timers.splice(0);
    for (const fn of run) fn();
  };
  const click = (el, mods = {}) => listeners.get("click:true")?.({ button: 0, ...mods, target: { closest: (sel) => (sel === NAV_LINK_SELECTOR ? el : null) } });
  return { mw, originals, calls, state, win, doc, listeners, make, flush, click };
}

const fakeLink = ({ daily = false, href = null } = {}) => ({
  matches: (sel) => daily && sel === ".rm-left-sidebar__daily-notes",
  getAttribute: (name) => (name === "href" ? href : null),
});

test("routeOfHash reads Daily Notes, a page or block uid, and nothing else", () => {
  assert.deepEqual(routeOfHash("#/app/g"), { log: true });
  assert.deepEqual(routeOfHash("#/app/g/"), { log: true });
  assert.deepEqual(routeOfHash("#/app/g/page/AbC-12_x"), { uid: "AbC-12_x" });
  assert.deepEqual(routeOfHash("#/offline/g/page/u1"), { uid: "u1" });
  assert.equal(routeOfHash("#/app/g/graph"), null);
  assert.equal(routeOfHash("#/app/g/search"), null);
  assert.equal(routeOfHash(""), null);
  assert.equal(routeOfHash(null), null);
});

test("requestTarget and sameRoute: exact targets only", () => {
  assert.deepEqual(requestTarget("openDailyNotes", undefined), { log: true });
  assert.deepEqual(requestTarget("openPage", { page: { uid: "P" } }), { uid: "P" });
  assert.deepEqual(requestTarget("openPage", { page: { title: "Page one" } }, () => "PAGE1"), { uid: "PAGE1" });
  assert.equal(requestTarget("openPage", { page: { title: "Nowhere" } }, () => null), null);
  assert.deepEqual(requestTarget("openBlock", { block: { uid: "B" } }), { uid: "B" });
  assert.equal(requestTarget("openBlock", {}), null);
  assert.equal(requestTarget("addWindow", { window: { "block-uid": "B" } }), null);
  assert.equal(sameRoute({ log: true }, { log: true }), true);
  assert.equal(sameRoute({ log: true }, { uid: "P" }), false);
  assert.equal(sameRoute({ uid: "P" }, { uid: "P" }), true);
  assert.equal(sameRoute({ uid: "P" }, { uid: "Q" }), false);
  assert.equal(sameRoute({ uid: "P" }, { log: true }), false);
  assert.equal(sameRoute(null, { log: true }), false);
  assert.equal(sameRoute({ uid: "P" }, null), false);
  assert.deepEqual(linkTarget(fakeLink({ daily: true })), { log: true });
  assert.deepEqual(linkTarget(fakeLink({ href: "/#/app/g/page/PAGE1" })), { uid: "PAGE1" });
  assert.equal(linkTarget(fakeLink({ href: "http://example.com" })), null);
});

test("openDailyNotes on Daily Notes with a view up: the original runs first, unchanged, then the views leave", async () => {
  const w = world({ hash: DN });
  const g = w.make();
  g.install();
  const ret = w.mw.openDailyNotes();
  assert.deepEqual(w.calls, [["openDailyNotes", true]], "original called once, with the same this");
  assert.equal(await ret, "dn", "its result is returned unchanged");
  await w.flush();
  assert.deepEqual(w.state.leaves, ["openDailyNotes"]);
  g.dispose();
});

test("openPage by uid or title and openBlock on the page on screen leave; another route does not", async () => {
  const w = world({ hash: PAGE });
  const g = w.make();
  g.install();
  w.mw.openPage({ page: { uid: "PAGE1" } });
  await w.flush();
  w.mw.openPage({ page: { title: "Page one" } });
  await w.flush();
  assert.equal(w.mw.openBlock({ block: { uid: "PAGE1" } }), "block");
  await w.flush();
  assert.deepEqual(w.state.leaves, ["openPage", "openPage", "openBlock"]);
  w.mw.openPage({ page: { uid: "OTHER" } });
  w.mw.openDailyNotes();
  w.mw.openBlock({ block: { uid: "CHILD" } });
  await w.flush();
  assert.equal(w.state.leaves.length, 3, "requests for another route never leave");
  g.dispose();
});

test("a failed request, a hash that moved, and no view up: nothing leaves", async () => {
  const w = world({ hash: PAGE });
  const g = w.make();
  g.install();
  await assert.rejects(w.mw.openPage({ page: { uid: "MISSING" } }));
  w.state.hash = PAGE;
  const p = w.mw.openPage({ page: { uid: "PAGE1" } });
  w.state.hash = "#/app/g/page/ELSEWHERE";
  await p;
  await w.flush();
  w.state.hash = PAGE;
  w.state.covering = false;
  w.mw.openPage({ page: { uid: "PAGE1" } });
  await w.flush();
  assert.deepEqual(w.state.leaves, []);
  g.dispose();
});

test("the views closing before the check: nothing leaves", async () => {
  const w = world({ hash: DN });
  const g = w.make();
  g.install();
  w.mw.openDailyNotes();
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  w.state.covering = false;
  await w.flush();
  assert.deepEqual(w.state.leaves, []);
  g.dispose();
});

test("left sidebar: Daily Notes or a shortcut to the route on screen leaves; modifiers, other routes and other clicks do not", async () => {
  const w = world({ hash: DN });
  const g = w.make();
  g.install();
  w.click(fakeLink({ daily: true }), { shiftKey: true });
  w.click(fakeLink({ daily: true }), { button: 1 });
  w.click(fakeLink({ href: "/#/app/g/page/OTHER" }));
  w.click(null);
  await w.flush();
  assert.deepEqual(w.state.leaves, []);
  w.click(fakeLink({ daily: true }));
  await w.flush();
  assert.deepEqual(w.state.leaves, ["link"]);
  w.state.hash = PAGE;
  w.click(fakeLink({ href: "/#/app/g/page/PAGE1" }));
  await w.flush();
  assert.deepEqual(w.state.leaves, ["link", "link"]);
  g.remove();
  assert.equal(w.listeners.size, 0, "the click listener goes with remove");
  g.dispose();
});

test("install wraps the three functions once; remove restores the originals by identity", () => {
  const w = world();
  const g = w.make();
  g.install();
  for (const name of NAV_FNS) assert.notEqual(w.mw[name], w.originals[name], `${name} wrapped`);
  const first = { ...w.mw };
  g.install();
  for (const name of NAV_FNS) assert.equal(w.mw[name], first[name], `${name} not wrapped twice`);
  g.remove();
  for (const name of NAV_FNS) assert.equal(w.mw[name], w.originals[name], `${name} restored`);
  assert.deepEqual(w.win[NAV_GUARD_KEY].fns, {});
  assert.equal(w.win[NAV_GUARD_KEY].handler, null);
  g.dispose();
});

test("a foreign wrap over ours: remove leaves ours as a pure pass-through, the next install takes it up again", async () => {
  const w = world({ hash: DN });
  const g = w.make();
  g.install();
  const ours = w.mw.openDailyNotes;
  const foreignCalls = [];
  const foreign = function (...a) { foreignCalls.push(1); return ours.apply(this, a); };
  w.mw.openDailyNotes = foreign;
  g.remove();
  assert.equal(w.mw.openDailyNotes, foreign, "the foreign wrap stays on top");
  assert.equal(w.mw.openPage, w.originals.openPage, "unwrapped functions are restored");
  assert.equal(await w.mw.openDailyNotes(), "dn", "pass-through still calls the original");
  await w.flush();
  assert.deepEqual(w.state.leaves, [], "a pass-through never leaves");
  g.install();
  assert.equal(w.mw.openDailyNotes, foreign, "no second wrapper on top of the foreign one");
  w.mw.openDailyNotes();
  await w.flush();
  assert.deepEqual(w.state.leaves, ["openDailyNotes"], "ours, under the foreign wrap, works again");
  assert.equal(w.calls.filter((c) => c[0] === "openDailyNotes").length, 2);
  g.dispose();
});

test("a second load in the same document does not stack wrappers", async () => {
  const w = world({ hash: DN });
  const a = w.make();
  const b = w.make();
  a.install();
  const wrapped = w.mw.openDailyNotes;
  b.install();
  assert.equal(w.mw.openDailyNotes, wrapped, "the second load reuses the wrapper");
  w.mw.openDailyNotes();
  await w.flush();
  assert.equal(w.state.leaves.length, 1, "one leave per request");
  a.remove();
  assert.equal(w.mw.openDailyNotes, wrapped, "the first load leaves what the second one uses");
  b.remove();
  for (const name of NAV_FNS) assert.equal(w.mw[name], w.originals[name]);
  a.dispose();
  b.dispose();
});

test("sync installs while covering and removes when not; dispose cancels a pending check", async () => {
  const w = world({ hash: DN });
  const g = w.make();
  assert.equal(g.sync(false), false);
  assert.equal(w.mw.openDailyNotes, w.originals.openDailyNotes);
  g.sync(true);
  assert.equal(g.installed(), true);
  w.mw.openDailyNotes();
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  g.dispose();
  for (const fn of w.state.timers.splice(0)) fn();
  assert.deepEqual(w.state.leaves, []);
  for (const name of NAV_FNS) assert.equal(w.mw[name], w.originals[name]);
  g.install();
  assert.equal(g.installed(), false, "a disposed guard never installs again");
});
