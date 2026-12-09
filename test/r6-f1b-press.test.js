// R6 F1b S1: same-frame press feedback for an open that starts in Plexus.
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { BARE_SCALE, createPressGrow, GROW_MS, growFrames, HOLD_MAX_MS, mapTransform, PRESS_GROW_CLASS, SETTLE_MS, shrinkFrames } from "../src/view/press-grow.js";

// A clock the test owns: later() queues, run(ms) fires what is due.
function clock() {
  let t = 0;
  const q = [];
  return {
    later(fn, ms) { const e = { at: t + ms, fn, live: true }; q.push(e); return () => { e.live = false; }; },
    run(ms) { t += ms; for (const e of q.filter((x) => x.live && x.at <= t).sort((a, b) => a.at - b.at)) { e.live = false; e.fn(); } },
  };
}

// Elements with a recording element.animate; each animation finishes when the test says so.
function animDoc(stub) {
  const anims = [];
  const doc = stub.document;
  const make = doc.createElement.bind(doc);
  const wrapped = Object.create(doc);
  wrapped.createElement = (tag) => {
    const node = make(tag);
    node.animate = (frames, opts) => {
      let resolve;
      const a = {
        frames, opts, node, playState: "running", onfinish: null, oncancel: null,
        finished: new Promise((r) => { resolve = r; }),
        finish() { a.playState = "finished"; resolve(a); a.onfinish?.(); },
        cancel() { a.playState = "idle"; a.oncancel?.(); },
      };
      anims.push(a);
      return a;
    };
    node.getAnimations = () => anims.filter((a) => a.node === node && a.playState === "running");
    return node;
  };
  Object.defineProperty(wrapped, "body", { get: () => doc.body });
  return { doc: wrapped, anims };
}

const keysOf = (frames) => [...new Set(frames.flatMap((f) => Object.keys(f)))].sort();

test("S1 keyframes animate transform and opacity only; the grow maps the board rectangle onto the tile", () => {
  const from = { x: 100, y: 200, w: 80, h: 60 };
  const to = { x: 0, y: 50, w: 800, h: 600 };
  for (const frames of [growFrames({ from, to }), growFrames({ to }), growFrames({ from, to, reduced: true }), shrinkFrames({ from: to, to: from }), shrinkFrames({ from: to, to: null })]) {
    for (const k of keysOf(frames)) assert.ok(k === "transform" || k === "opacity", `only compositor properties: ${k}`);
  }
  assert.equal(mapTransform(from, to), "translate(100px, 150px) scale(0.1, 0.1)");
  assert.equal(growFrames({ from, to })[0].transform, "translate(100px, 150px) scale(0.1, 0.1)");
  assert.equal(growFrames({ from, to }).at(-1).transform, "none");
  assert.equal(growFrames({ to })[0].transform, `scale(${BARE_SCALE})`, "no source: a small scale-up");
  assert.deepEqual(keysOf(growFrames({ from, to, reduced: true })), ["opacity"], "reduced motion: fade only");
  assert.equal(shrinkFrames({ from: to, to: from }).at(-1).transform, "translate(100px, 150px) scale(0.1, 0.1)");
});

test("S1 grow: one fixed element at the board's rectangle, settles after the grow, fades and leaves nothing", async () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const c = clock();
    const { doc, anims } = animDoc(stub);
    const done = [];
    const g = createPressGrow({ doc, win: stub.window, later: c.later, reduced: () => false, onDone: (k, r) => done.push([k, r]) });
    const pic = stub.document.createElement("canvas");
    const h = g.grow({ from: { x: 10, y: 10, w: 50, h: 40 }, to: { x: 0, y: 40, w: 800, h: 560 }, picture: pic, uid: "b1" });
    assert.ok(h, "a grow started");
    assert.equal(stub.document.querySelectorAll(`.${PRESS_GROW_CLASS}`).length, 1);
    assert.equal(h.node.style.left, "0px");
    assert.equal(h.node.style.height, "560px");
    // R6 L1: the panel's grow, plus the picture's own fade in a layer.
    assert.equal(anims.length, 2);
    assert.equal(anims[0].opts.duration, GROW_MS);
    assert.ok(h.node.contains(pic), "the tile's picture rides inside");
    g.settle("other");
    assert.equal(anims.length, 2, "a paint of another board does not settle it");
    g.settle("b1");
    assert.equal(anims.length, 2, "the fade waits for the grow to finish");
    anims[0].finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(anims.length, 3);
    assert.deepEqual(anims[2].frames, [{ opacity: 1 }, { opacity: 0 }]);
    assert.equal(anims[2].opts.duration, SETTLE_MS);
    anims[2].finish();
    assert.equal(stub.document.querySelectorAll(`.${PRESS_GROW_CLASS}`).length, 0, "nothing left behind");
    assert.deepEqual(done, [["grow", "settled"]]);
    assert.equal(g.current(), null);
  } finally { restore(); }
});

test("S1 grow: cancel and the hold timeout both remove the element; a new grow replaces the old", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const c = clock();
    const { doc } = animDoc(stub);
    const done = [];
    const g = createPressGrow({ doc, win: stub.window, later: c.later, reduced: () => false, onDone: (k, r) => done.push(r) });
    const to = { x: 0, y: 40, w: 800, h: 560 };
    const a = g.grow({ to, uid: "a" });
    const b = g.grow({ to, uid: "b" });
    assert.equal(a.ended(), true, "the second open replaced the first");
    assert.equal(stub.document.querySelectorAll(`.${PRESS_GROW_CLASS}`).length, 1);
    c.run(HOLD_MAX_MS - 1);
    assert.equal(b.ended(), false);
    c.run(2);
    assert.equal(b.ended(), true, "a board that never paints does not leave the panel up");
    const d = g.grow({ to, uid: "d" });
    d.cancel();
    assert.equal(stub.document.querySelectorAll(`.${PRESS_GROW_CLASS}`).length, 0);
    assert.deepEqual(done, ["cancelled", "timeout", "cancelled"]);
    assert.equal(g.grow({ to: null }), null, "no target rectangle: no grow");
  } finally { restore(); }
});

test("S1 grow: without Web Animations nothing is added", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const g = createPressGrow({ doc: stub.document, win: stub.window, later: clock().later });
    assert.equal(g.grow({ to: { x: 0, y: 0, w: 100, h: 100 } }), null);
    assert.equal(stub.document.querySelectorAll(`.${PRESS_GROW_CLASS}`).length, 0);
  } finally { restore(); }
});

function shellWith({ pressPicture = () => ({ rect: { x: 300, y: 200, w: 120, h: 90 }, picture: null }) } = {}) {
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  const c = clock();
  const { doc, anims } = animDoc(stub);
  const bar = stub.document.createElement("div");
  bar.className = "rm-topbar";
  stub.document.body.append(bar);
  let open = false;
  const log = [];
  const frames = [];
  const win = Object.create(stub.window);
  win.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  win.innerWidth = 1000;
  win.innerHeight = 700;
  const handles = new Map();
  let hid = 0;
  win.setTimeout = (fn, ms) => { hid += 1; handles.set(hid, c.later(fn, ms)); return hid; };
  win.clearTimeout = (id) => { handles.get(id)?.(); };
  const history = { state: null, pushState(s) { history.state = s; }, replaceState(s) { history.state = s; }, back() {}, go() {} };
  const shell = createAtlasShell({
    doc,
    win,
    host: { openBlock: (uid) => { log.push(["openBlock", uid]); }, openPage: () => {}, openInSidebar: () => {} },
    history,
    storage: stub.window.localStorage,
    graph: () => "G",
    settings: () => ({}),
    flags: () => ({}),
    idle: () => () => {},
    factories: {
      index: () => ({ get: (uid) => ({ uid, kind: "plexus" }), prewarm() {}, dispose() {} }),
      actions: () => ({ canDrop: () => ({ ok: true }), move: async () => ({ ok: true }) }),
      view: () => ({
        show() { open = true; },
        hide() { open = false; },
        isOpen: () => open,
        zoomIntoTile: async (uid) => { log.push(["zoom", uid]); },
        pressPicture: (uid) => pressPicture(uid),
        toast: () => ({ update() {}, close() {} }),
        destroy() {},
      }),
      press: (opts) => createPressGrow(opts),
    },
  });
  return { stub, restore, shell, log, frames, anims, c, runFrames: () => { const f = frames.splice(0); for (const fn of f) fn(0); } };
}

test("S1 shell: a tile press starts the grow in the same call; Roam is asked to route only after a painted frame", () => {
  const t = shellWith();
  try {
    t.shell.open({});
    t.shell.openTile("b1");
    const node = t.stub.document.querySelector(`.${PRESS_GROW_CLASS}`);
    assert.ok(node, "the grow element is in the document before the open returns");
    assert.equal(t.anims.length, 1);
    assert.ok(String(t.anims[0].frames[0].transform).startsWith("translate(300px"), "it starts on the pressed tile");
    assert.equal(node.style.top, "0px", "it ends at the board's rectangle");
    assert.equal(node.style.width, "1000px");
    assert.deepEqual(t.log.filter((x) => x[0] === "openBlock"), [], "Roam is not routed in the press's own task");
    assert.deepEqual(t.log.filter((x) => x[0] === "zoom"), [], "the canvas zoom under the grow is skipped");
    t.runFrames();
    t.c.run(0);
    assert.deepEqual(t.log.filter((x) => x[0] === "openBlock"), [["openBlock", "b1"]], "one frame later the route goes");
    t.shell.boardPainted("b1");
    t.anims[0].finish();
  } finally { t.restore(); }
});

test("S1 shell: an open from a finder row (no tile on screen) plays the bare fade; the paint settles it", async () => {
  const t = shellWith({ pressPicture: () => null });
  try {
    t.shell.openTile("b2");
    assert.equal(t.anims.length, 1);
    assert.equal(t.anims[0].frames[0].transform, `scale(${BARE_SCALE})`);
    t.shell.boardPainted("b2");
    t.anims[0].finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(t.anims.length, 2, "the cross-fade out");
    t.anims[1].finish();
    assert.equal(t.stub.document.querySelector(`.${PRESS_GROW_CLASS}`), null);
  } finally { t.restore(); }
});

test("Q1-R 5: the press panel takes the Plexus tokens and the host's tone, not class markers of its own", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/press-grow.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // R6 L1: Paper and Flat grey carry background.css's and looks.css's literal values, each with a dark value.
  const tokensOnly = css.replace(/[^{}]*--(paper|flat)[^{}]*\{[^}]*\}/g, "");
  assert.doesNotMatch(tokensOnly, /#[0-9a-f]{3,8}\b|rgba?\(/i, "no colour literals: the surface, border and shadow tokens");
  for (const tok of ["--pxd-surface", "--pxd-border", "--pxd-shadow"]) assert.match(css, new RegExp(`var\\(${tok}\\)`), tok);
  assert.doesNotMatch(css, /bp3-dark|bt-theme-dark|rm-dark-theme|roam-body/, "the tone comes from hostTone, not the stylesheet");

  for (const [bg, dark] of [["rgb(32, 33, 36)", true], ["rgb(255, 255, 255)", false]]) {
    const stub = createDomStub({});
    const restore = stub.install();
    try {
      const { doc } = animDoc(stub);
      const win = Object.create(stub.window);
      win.getComputedStyle = () => ({ backgroundColor: bg });
      const g = createPressGrow({ doc, win, later: clock().later, reduced: () => false });
      const h = g.grow({ to: { x: 0, y: 40, w: 800, h: 560 }, uid: "b1" });
      assert.ok(h.node.classList.contains("pxd-tokens"), "a token scope");
      assert.equal(h.node.classList.contains("pxd-tokens--dark"), dark, `a dark host (no class marker) gives the dark tokens: ${bg}`);
      g.cancel?.();
    } finally { restore(); }
  }
});

test("Q1-R 5b: on a light host the press panel opts out of the OS dark-mode token fallback", async () => {
  // extension.css paints `.pxd-tokens:not(.pxd-tokens--light)` dark under prefers-color-scheme: dark, so a light Roam on
  // a dark Mac needs the light marker, as the map and the finder set it.
  for (const [bg, light] of [["rgb(255, 255, 255)", true], ["rgb(32, 33, 36)", false], ["rgb(128, 128, 128)", false]]) {
    const stub = createDomStub({});
    const restore = stub.install();
    try {
      const { doc } = animDoc(stub);
      const win = Object.create(stub.window);
      win.getComputedStyle = () => ({ backgroundColor: bg });
      const g = createPressGrow({ doc, win, later: clock().later, reduced: () => false });
      const h = g.grow({ to: { x: 0, y: 40, w: 800, h: 560 }, uid: "b1" });
      assert.equal(h.node.classList.contains("pxd-tokens--light"), light, `light marker for ${bg}`);
      g.cancel?.();
      const s = g.shrink({ from: { x: 0, y: 40, w: 800, h: 560 }, to: { x: 10, y: 10, w: 100, h: 80 } });
      assert.equal(s.node.classList.contains("pxd-tokens--light"), light, `shrink: light marker for ${bg}`);
    } finally { restore(); }
  }
});
