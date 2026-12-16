// NAV-2: a drawing opened in the main window opens roam-plexus's full-screen editor (whenOpen) when it has one.
import assert from "node:assert/strict";
import test from "node:test";

import { createPlexusLibrary } from "../src/host/roam-plexus.js";

function setup({ whenOpen = undefined, hash = "#/app/g" } = {}) {
  const calls = [];
  const api = {
    apiVersion: 10,
    isAvailable: () => true,
    thumbnail: () => Promise.resolve(null),
    open(uid, opts) { calls.push(["open", uid, opts]); return Promise.resolve(); },
  };
  if (whenOpen) api.whenOpen = (uid, opts) => { calls.push(["whenOpen", uid, opts]); return whenOpen(uid, win); };
  const win = { RoamPlexus: api, location: { hash }, addEventListener() {}, removeEventListener() {} };
  const host = {
    q(query) {
      if (query.includes('"excalidraw"')) {
        return [[{ ":block/uid": "d1", ":block/string": "{{[[excalidraw]]}}", ":edit/time": 9, ":block/page": { ":node/title": "Plan", ":block/uid": "pp" }, ":block/children": [] }]];
      }
      return [];
    },
    pullMany: () => [],
    pageTitleOf: () => "",
  };
  const lib = createPlexusLibrary({ win, host, setting: () => true, now: () => 1000, idle: (fn) => { fn(); return () => {}; } });
  return { lib, calls, win };
}
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

test("a drawing opened in the main window uses whenOpen; no open() after it resolves", async () => {
  const s = setup({ whenOpen: () => Promise.resolve({ scene: true }) });
  await s.lib.drawings();
  assert.equal(s.lib.open("d1", { sidebar: false }), true);
  await settle();
  assert.deepEqual(s.calls, [["whenOpen", "d1", undefined]]);
});

test("without whenOpen (an older roam-plexus) the main open is open(), as before", async () => {
  const s = setup();
  await s.lib.drawings();
  assert.equal(s.lib.open("d1"), true);
  await settle();
  assert.deepEqual(s.calls, [["open", "d1", { sidebar: false }]]);
});

test("Open in sidebar keeps open(uid, { sidebar: true }), even with whenOpen", async () => {
  const s = setup({ whenOpen: () => Promise.resolve({}) });
  await s.lib.drawings();
  s.lib.open("d1", { sidebar: true });
  await settle();
  assert.deepEqual(s.calls, [["open", "d1", { sidebar: true }]]);
});

test("a uid that is not a listed drawing (a region, a shape) keeps open()", async () => {
  const s = setup({ whenOpen: () => Promise.resolve({}) });
  await s.lib.drawings();
  s.lib.open("region1");
  await settle();
  assert.deepEqual(s.calls, [["open", "region1", { sidebar: false }]]);
});

for (const message of ["Another drawing is open", "Busy opening x", "Not a drawing", "Could not open drawing", "Scenes unavailable", "Plexus unloaded", "Timed out"]) {
  test(`whenOpen rejects (${message}) before the main window reached the block: open() takes it there, nothing thrown`, async () => {
    const s = setup({ whenOpen: () => Promise.reject(new Error(message)) });
    await s.lib.drawings();
    assert.equal(s.lib.open("d1"), true);
    await settle();
    assert.deepEqual(s.calls, [["whenOpen", "d1", undefined], ["open", "d1", { sidebar: false }]]);
  });
  test(`whenOpen rejects (${message}) after the main window reached the block: it stays`, async () => {
    const s = setup({ whenOpen: (_uid, win) => { win.location.hash = "#/app/g/page/d1"; return Promise.reject(new Error(message)); } });
    await s.lib.drawings();
    s.lib.open("d1");
    await settle();
    assert.deepEqual(s.calls, [["whenOpen", "d1", undefined]]);
  });
}

test("whenOpen throwing synchronously falls back to open()", async () => {
  const s = setup({ whenOpen: () => { throw new Error("boom"); } });
  await s.lib.drawings();
  assert.equal(s.lib.open("d1"), true);
  await settle();
  assert.deepEqual(s.calls, [["whenOpen", "d1", undefined], ["open", "d1", { sidebar: false }]]);
});

// NAV-2: the map's Open for a drawing that is the route already closes the map (back by depth), so no map entry is left.
async function mapShell(routeUid) {
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const { createAtlasShell } = await import("../src/atlas-shell.js");
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  let open = false;
  let viewOpts = null;
  const moves = [];
  const history = {
    state: null,
    pushState(s) { history.state = s; moves.push(["push", s?.depth ?? null]); },
    replaceState(s) { history.state = s; },
    back() { moves.push(["go", -1]); },
    go(n) { moves.push(["go", n]); },
  };
  const shell = createAtlasShell({
    doc: stub.document,
    win: stub.window,
    host: { openBlock() {}, openPage() {}, openInSidebar() {} },
    history,
    hashUid: () => routeUid,
    storage: stub.window.localStorage,
    graph: () => "G",
    settings: () => ({}),
    flags: () => ({}),
    idle: () => () => {},
    factories: {
      index: () => ({ get: (uid) => ({ uid, kind: "plexus" }), prewarm() {}, dispose() {} }),
      actions: () => ({ canDrop: () => ({ ok: true }), move: async () => ({ ok: true }) }),
      view: (opts) => {
        viewOpts = opts;
        return { show() { open = true; }, hide() { open = false; }, isOpen: () => open, toast: () => ({ update() {}, close() {} }), destroy() {} };
      },
    },
  });
  return { shell, moves, restore, leaveFor: (go, uid) => viewOpts.onLeaveFor(go, uid), isOpen: () => open };
}

test("map Open of a drawing on its own route closes the map by depth; on another route it hides and goes", async () => {
  const own = await mapShell("d1");
  try {
    own.shell.open({});
    assert.deepEqual(own.moves, [["push", 1]]);
    const went = [];
    own.leaveFor(() => went.push("d1"), "d1");
    assert.deepEqual(own.moves.at(-1), ["go", -1], "the map's entry is popped");
    assert.deepEqual(went, ["d1"], "the editor still opens");
  } finally { own.restore(); }
  const other = await mapShell("page-x");
  try {
    other.shell.open({});
    const went = [];
    other.leaveFor(() => went.push("d1"), "d1");
    assert.deepEqual(other.moves, [["push", 1]], "no back: the open navigates");
    assert.equal(other.isOpen(), false, "the map hides");
    assert.deepEqual(went, ["d1"]);
  } finally { other.restore(); }
});
