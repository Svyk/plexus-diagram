// R9 B1: the roam-plexus adapter. Read-only; unavailable means zero host calls and nothing thrown.
import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import { createPlexusLibrary } from "../src/host/roam-plexus.js";

const payloadOf = (elements) => `plexus-shape/1 ${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, elements }))).toString("base64")}`;
const liveFence = (payload) => `\`\`\`plain text\n${payload}\n\`\`\``;
const P1 = payloadOf([{ type: "rectangle", x: 0, y: 0, width: 20, height: 10 }]);

function fakeWin(api) {
  const listeners = new Map();
  const win = {
    RoamPlexus: api,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    fire(type) { for (const fn of [...(listeners.get(type) || [])]) fn({ type }); },
    listeners,
  };
  return win;
}

function fakeApi() {
  const calls = { thumbnail: [], open: [], execute: 0, create: 0, drawingsOn: 0, readDrawing: 0 };
  return {
    calls,
    apiVersion: 10,
    isAvailable: () => true,
    thumbnail(uid, opts) {
      calls.thumbnail.push({ uid, opts });
      if (opts?.render) return Promise.resolve(new Blob([Uint8Array.from([1, 2, 3])], { type: "image/png" }));
      return Promise.resolve(uid === "d1" ? new Blob([Uint8Array.from([9])], { type: "image/png" }) : null);
    },
    open(uid, opts) { calls.open.push({ uid, opts }); },
    execute() { calls.execute += 1; },
    create() { calls.create += 1; },
    drawingsOn() { calls.drawingsOn += 1; },
    readDrawing() { calls.readDrawing += 1; },
  };
}

function fakeHost() {
  const calls = { q: [], pullMany: [], pageTitleOf: 0 };
  return {
    calls,
    q(query) {
      calls.q.push(query);
      if (query.includes('"excalidraw"')) {
        return [[{ ":block/uid": "d1", ":block/string": "{{[[excalidraw]]}}", ":edit/time": 9, ":block/page": { ":node/title": "Plan", ":block/uid": "pp" }, ":block/children": [] }]];
      }
      if (query.includes("Plexus/Libraries/")) return [["Plexus/Libraries/Visual notes", "lib1"]];
      return [];
    },
    pullMany(pattern, uids) {
      calls.pullMany.push({ pattern, uids });
      if (uids[0] !== "lib1") return [];
      if (!pattern.includes(":block/string")) return [{ ":block/children": [{ ":block/uid": "s1" }] }];
      return [{ ":block/children": [{ ":block/uid": "s1", ":block/string": "Arrow box", ":block/order": 0, ":edit/time": 3, ":block/children": [
        { ":block/uid": "s1d", ":block/string": liveFence(P1) },
      ] }] }];
    },
    pageTitleOf() { calls.pageTitleOf += 1; return ""; },
  };
}

const idle = (fn) => { fn(); return () => {}; };
const make = (win, host, extra = {}) => createPlexusLibrary({ win, host, setting: () => true, now: () => 1000, inflate: inflateRawSync, idle, ...extra });

test("B1 adapter unavailable: zero host calls and nothing thrown", async () => {
  const thrower = { addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(thrower, "RoamPlexus", { get() { throw new Error("boom"); } });
  const old = fakeApi(); old.apiVersion = 5;
  const noThumb = fakeApi(); delete noThumb.thumbnail;
  const notReady = fakeApi(); notReady.isAvailable = () => false;
  const cases = [
    { win: fakeWin(undefined) },
    { win: thrower },
    { win: fakeWin(old) },
    { win: fakeWin(noThumb) },
    { win: fakeWin(notReady) },
    { win: fakeWin(fakeApi()), setting: () => false },
  ];
  for (const c of cases) {
    const host = fakeHost();
    const px = make(c.win, host, c.setting ? { setting: c.setting } : {});
    assert.equal(px.available(), false);
    assert.deepEqual(await px.find({ text: "", kinds: ["drawing", "shape"] }), []);
    await px.warm();
    assert.equal(px.owns("d1"), false);
    assert.equal(await px.cover.peek("rp:d:d1@9"), null);
    assert.equal(await px.picture({ kind: "drawing", uid: "d1" }), null);
    assert.equal(px.open("d1", { sidebar: true }), false);
    assert.equal(host.calls.q.length, 0);
    assert.equal(host.calls.pullMany.length, 0);
    px.dispose();
  }
});

test("B1 adapter available: one host.q per list, none on a second find, no forbidden calls", async () => {
  const api = fakeApi();
  const host = fakeHost();
  const px = make(fakeWin(api), host);
  assert.equal(px.available(), true);
  const first = await px.find({ text: "", kinds: ["drawing", "shape"] });
  assert.deepEqual(first.map((c) => [c.kind, c.string]), [["drawing", "((d1))"], ["shape", "((s1))"]]);
  assert.equal(host.calls.q.filter((q) => q.includes('"excalidraw"')).length, 1);
  assert.equal(host.calls.q.filter((q) => q.includes("Plexus/Libraries/")).length, 1);
  const pulls = host.calls.pullMany.length;
  const again = await px.find({ text: "arrow", kinds: ["shape"] });
  assert.deepEqual(again.map((c) => c.string), ["((s1))"]);
  assert.equal(host.calls.q.length, 2);
  assert.equal(host.calls.pullMany.length, pulls);
  assert.equal(px.owns("d1"), true);
  assert.equal(px.owns("s1"), true);
  assert.equal(px.owns("s1d"), true);
  assert.equal(px.owns("zz"), false);
  assert.equal(px.open("d1", { sidebar: true }), true);
  assert.deepEqual(api.calls.open, [{ uid: "d1", opts: { sidebar: true } }]);
  assert.equal(api.calls.execute + api.calls.create + api.calls.drawingsOn + api.calls.readDrawing, 0);
  assert.equal(px.stats().queries, 2);
  px.dispose();
});

test("B1 covers: peek without render, make with render, shapes from the payload", async () => {
  const api = fakeApi();
  const host = fakeHost();
  const px = make(fakeWin(api), host);
  const cards = await px.find({ text: "", kinds: ["drawing", "shape"] });
  const d = cards.find((c) => c.kind === "drawing");
  const s = cards.find((c) => c.kind === "shape");
  assert.equal(px.cover.allow(d.coverKey), true);
  assert.equal(px.cover.allow(s.coverKey), false);
  const peeked = await px.cover.peek(d.coverKey);
  assert.match(peeked, /^data:image\/png;base64,/);
  assert.deepEqual(api.calls.thumbnail, [{ uid: "d1", opts: { maxWidth: 160 } }]);
  assert.equal(await px.cover.peek(d.coverKey), peeked, "second peek from the cache");
  assert.equal(api.calls.thumbnail.length, 1);
  const made = await px.cover.make("rp:d:d9@1");
  assert.match(made.src, /^data:image\/png;base64,/);
  assert.deepEqual(api.calls.thumbnail[1], { uid: "d9", opts: { maxWidth: 160, render: true } });
  const shape = await px.cover.peek(s.coverKey);
  assert.match(shape, /^data:image\/svg\+xml/);
  assert.match(decodeURIComponent(shape), /<rect /);
  const pic = await px.picture({ kind: "shape", uid: "s1" });
  assert.match(pic, /^data:image\/svg\+xml/);
  const big = await px.picture({ kind: "drawing", uid: "d5" });
  assert.match(big, /^data:image\/png/);
  assert.deepEqual(api.calls.thumbnail.slice(-2).map((c) => c.opts), [{ maxWidth: 960 }, { maxWidth: 960, render: true }]);
  px.cover.cancel();
  px.dispose();
});

test("B1 events: unload and ready flip available() and fire onChange", async () => {
  const api = fakeApi();
  const win = fakeWin(api);
  const host = fakeHost();
  const px = make(win, host);
  let changes = 0;
  const off = px.onChange(() => { changes += 1; });
  await px.find({ text: "", kinds: ["drawing"] });
  assert.equal(px.owns("d1"), true);
  delete win.RoamPlexus;
  win.fire("roam-plexus:unload");
  assert.equal(px.available(), false);
  assert.equal(changes, 1);
  assert.equal(px.owns("d1"), false, "lists dropped on unload");
  win.RoamPlexus = api;
  win.fire("roam-plexus:ready");
  assert.equal(px.available(), true);
  assert.equal(changes, 2);
  off();
  win.fire("roam-plexus:unload");
  assert.equal(changes, 2);
  px.dispose();
  assert.equal(win.listeners.get("roam-plexus:ready").size, 0);
  assert.equal(win.listeners.get("roam-plexus:unload").size, 0);
});

test("B1 big library: names first, children in chunks of 300", async () => {
  const api = fakeApi();
  const n = 650;
  const kids = Array.from({ length: n }, (_, i) => `s${i}`);
  const pulls = [];
  const host = {
    q(query) {
      if (query.includes("Plexus/Libraries/")) return [["Plexus/Libraries/Big", "big"]];
      return [];
    },
    pullMany(pattern, uids) {
      pulls.push({ pattern, n: uids.length });
      if (uids[0] === "big") return [{ ":block/children": kids.map((uid) => ({ ":block/uid": uid })) }];
      if (!pattern.includes(":block/children")) return uids.map((uid, i) => ({ ":block/uid": uid, ":block/string": `Shape ${uid}`, ":block/order": Number(uid.slice(1)), ":edit/time": i }));
      return uids.map((uid) => ({ ":block/uid": uid, ":block/children": [{ ":block/uid": `${uid}d`, ":block/string": liveFence(P1) }] }));
    },
  };
  const slices = [];
  const px = createPlexusLibrary({ win: fakeWin(api), host, setting: () => true, now: () => 1, inflate: inflateRawSync, idle: (fn) => { slices.push(fn); return () => {}; } });
  const pending = px.find({ text: "s649", kinds: ["shape"] });
  for (let i = 0; i < 10 && !slices.length; i += 1) await Promise.resolve();
  slices.shift()();
  const named = await pending;
  assert.equal(px.owns("s0d"), false, "children not read yet");
  assert.deepEqual(named.map((c) => c.string), ["((s649))"], "name search works before children land");
  while (slices.length) slices.shift()();
  const chunkSizes = pulls.filter((p) => p.pattern.includes(":block/children") && p.pattern.startsWith("[:block/uid")).map((p) => p.n);
  assert.deepEqual(chunkSizes, [300, 300, 50]);
  assert.equal(px.owns("s0d"), true);
  const cards = await px.find({ text: "", kinds: ["shape"], limit: 1000 });
  assert.equal(cards.length, n);
  px.dispose();
});
