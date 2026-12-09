// R6 L1: look fixes on the map's open and close animation and its marks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { createPressGrow, growFrames, PICTURE_FADE_AT, pictureFrames, PRESS_GROW_CLASS, pressSurface } from "../src/view/press-grow.js";

function clock() {
  let t = 0;
  const q = [];
  return {
    later(fn, ms) { const e = { at: t + ms, fn, live: true }; q.push(e); return () => { e.live = false; }; },
    run(ms) { t += ms; for (const e of q.filter((x) => x.live && x.at <= t).sort((a, b) => a.at - b.at)) { e.live = false; e.fn(); } },
  };
}

// Elements made through `doc` record element.animate.
function animDoc(stub) {
  const anims = [];
  const doc = stub.document;
  const make = doc.createElement.bind(doc);
  const wrapped = Object.create(doc);
  wrapped.createElement = (tag) => {
    const node = make(tag);
    node.animate = (frames, opts) => {
      const a = { frames, opts, node, playState: "running", onfinish: null, oncancel: null, finished: new Promise(() => {}), cancel() { a.playState = "idle"; } };
      anims.push(a);
      return a;
    };
    node.getAnimations = () => anims.filter((a) => a.node === node && a.playState === "running");
    return node;
  };
  Object.defineProperty(wrapped, "body", { get: () => doc.body });
  return { doc: wrapped, anims };
}

const TILE = { x: 300, y: 200, w: 120, h: 90 };
const BOARD = { x: 0, y: 40, w: 1000, h: 660 };

test("L1-1 the grow starts as the tile exactly as drawn, and the tile's picture is gone by 40 % of the growth", () => {
  assert.equal(growFrames({ from: TILE, to: BOARD })[0].opacity, 1, "frame 0 is not faded: nothing pops");
  const frames = pictureFrames();
  assert.equal(frames[0].opacity, 1);
  const gone = frames.find((f) => f.opacity === 0);
  assert.ok(gone && gone.offset <= 0.4, "transparent by 40 %");
  assert.equal(PICTURE_FADE_AT, gone.offset);
  assert.equal(frames.at(-1).opacity, 0, "and stays gone");
  for (const f of frames) assert.deepEqual(Object.keys(f).filter((k) => k !== "offset"), ["opacity"], "opacity only");
});

test("L1-1 the panel: the tile's picture in its own fading layer, over a plain surface with no accent", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const { doc, anims } = animDoc(stub);
    const g = createPressGrow({ doc, win: stub.window, later: clock().later, reduced: () => false });
    const pic = stub.document.createElement("canvas");
    const h = g.grow({ from: TILE, to: BOARD, picture: pic, uid: "b1" });
    const layer = h.node.querySelector(`.${PRESS_GROW_CLASS}__layer`);
    assert.ok(layer && layer.contains(pic), "the picture rides in a layer");
    const layerAnim = anims.find((a) => a.node === layer);
    assert.ok(layerAnim, "the layer has its own animation");
    assert.deepEqual(layerAnim.frames, pictureFrames());
    assert.equal(layerAnim.opts.duration, anims.find((a) => a.node === h.node).opts.duration, "on the grow's clock");
    assert.equal(layerAnim.opts.easing, anims.find((a) => a.node === h.node).opts.easing, "and its ease: offsets are growth");
    assert.equal(layerAnim.frames.at(-1).opacity, 0, "at the end the selection fill and ring of the copy are invisible");
    for (const c of String(h.node.className).split(/\s+/)) assert.doesNotMatch(c, /accent|select|ring|pressed/i, `no accent class: ${c}`);
    g.cancel();
  } finally { restore(); }
});

test("L1-1 reduced motion and a bare open show the plain surface, never the tile's picture stretched to the board", () => {
  for (const [reduced, from] of [[true, TILE], [false, null]]) {
    const stub = createDomStub({});
    const restore = stub.install();
    try {
      const { doc } = animDoc(stub);
      const g = createPressGrow({ doc, win: stub.window, later: clock().later, reduced: () => reduced });
      const pic = stub.document.createElement("canvas");
      const h = g.grow({ from, to: BOARD, picture: pic, uid: "b1" });
      assert.equal(h.node.contains(pic), false, `no picture (reduced ${reduced}, from ${Boolean(from)})`);
      assert.ok(h.node.classList.contains(`${PRESS_GROW_CLASS}--plain`));
      g.cancel();
    } finally { restore(); }
  }
});

test("L1-1 the surface follows the board's colour, else the canvas look, else the default tone, else the canvas token", () => {
  assert.deepEqual(pressSurface({ bg: "#1a2b3c" }), { hex: "#1a2b3c" });
  assert.deepEqual(pressSurface({ bg: "teal", defTone: "red", flat: true }), { tone: "teal" }, "the board's own tone wins");
  assert.deepEqual(pressSurface({ bg: "paper" }), { tone: "paper" });
  assert.deepEqual(pressSurface({ bg: null, defTone: "red", flat: true }), { flat: true }, "Flat grey stands in for the default tone");
  assert.deepEqual(pressSurface({ bg: null, defTone: "blue" }), { tone: "blue" });
  assert.deepEqual(pressSurface({ bg: "nonsense", defTone: "none" }), {}, "the canvas token");

  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const { doc } = animDoc(stub);
    const g = createPressGrow({ doc, win: stub.window, later: clock().later, reduced: () => false });
    const teal = g.grow({ to: BOARD, uid: "a", surface: { tone: "teal" } });
    assert.ok(teal.node.classList.contains(`${PRESS_GROW_CLASS}--tone`));
    assert.equal(teal.node.style["--pxd-press-line"], "var(--pxd-teal-line)");
    const paper = g.grow({ to: BOARD, uid: "b", surface: { tone: "paper" } });
    assert.ok(paper.node.classList.contains(`${PRESS_GROW_CLASS}--paper`));
    const hex = g.grow({ to: BOARD, uid: "c", surface: { hex: "#1a2b3c" } });
    assert.equal(hex.node.style.backgroundColor, "#1a2b3c");
    const flat = g.shrink({ from: BOARD, to: TILE, surface: { flat: true } });
    assert.ok(flat.node.classList.contains(`${PRESS_GROW_CLASS}--flat`), "the close's panel too");
    const plain = g.grow({ to: BOARD, uid: "d", surface: {} });
    for (const c of ["--tone", "--paper", "--flat"]) assert.equal(plain.node.classList.contains(`${PRESS_GROW_CLASS}${c}`), false);
    g.cancel();
  } finally { restore(); }

  const css = readFileSync(new URL("../src/css/press-grow.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.pxd-press-grow\.pxd-press-grow \{[^}]*background: var\(--pxd-surface\)/, "the canvas token, not the card colour");
  assert.match(css, /--tone \{[^}]*color-mix\(in srgb, var\(--pxd-press-line\) 9%, var\(--pxd-surface\)\)/);
  assert.match(css, /--tone\.pxd-tokens--dark \{[^}]*7%/);
  for (const v of ["--paper", "--flat"]) assert.match(css, new RegExp(`${v}\\.pxd-tokens--dark \\{`), `${v} has a dark value`);
});

test("L1-2 the close moves from its first frame, in the board's colour", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const { doc, anims } = animDoc(stub);
    const g = createPressGrow({ doc, win: stub.window, later: clock().later, reduced: () => false });
    const s = g.shrink({ from: BOARD, to: TILE, surface: { tone: "blue" } });
    const a = anims.find((x) => x.node === s.node);
    const m = /^cubic-bezier\(([\d.]+), ([\d.]+),/.exec(a.opts.easing);
    assert.ok(m, a.opts.easing);
    // The first control point on the time axis at 0: the curve leaves at full speed (the open's ease starts at rest).
    assert.equal(Number(m[1]), 0);
    assert.ok(s.node.classList.contains(`${PRESS_GROW_CLASS}--tone`));
    assert.equal(s.node.querySelector(`.${PRESS_GROW_CLASS}__layer`), null, "nothing of the live board is copied");
  } finally { restore(); }
});

test("L1-1/2 the shell gives the panel the board's colour from its index entry and the look settings", () => {
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  try {
    const c = clock();
    const { doc, anims } = animDoc(stub);
    const bar = stub.document.createElement("div");
    bar.className = "rm-topbar";
    stub.document.body.append(bar);
    let open = false;
    const win = Object.create(stub.window);
    win.requestAnimationFrame = () => 1;
    win.innerWidth = 1000;
    win.innerHeight = 700;
    win.setTimeout = (fn, ms) => { c.later(fn, ms); return 1; };
    win.clearTimeout = () => {};
    const entries = { t: { uid: "t", kind: "plexus", bg: "teal" }, p: { uid: "p", kind: "plexus", bg: null } };
    let settings = {};
    const history = { state: null, pushState(s) { history.state = s; }, replaceState(s) { history.state = s; }, back() {}, go() {} };
    const shell = createAtlasShell({
      doc,
      win,
      host: { openBlock: () => {}, openPage: () => {}, openInSidebar: () => {} },
      history,
      storage: stub.window.localStorage,
      graph: () => "G",
      settings: () => settings,
      flags: () => ({}),
      idle: () => () => {},
      factories: {
        index: () => ({ get: (uid) => entries[uid] || null, prewarm() {}, dispose() {} }),
        actions: () => ({ canDrop: () => ({ ok: true }), move: async () => ({ ok: true }) }),
        view: () => ({
          show() { open = true; },
          hide() { open = false; },
          isOpen: () => open,
          zoomIntoTile: async () => {},
          pressPicture: () => ({ rect: TILE, picture: null }),
          toast: () => ({ update() {}, close() {} }),
          destroy() {},
        }),
        press: (opts) => createPressGrow(opts),
      },
    });
    shell.open({});
    shell.openTile("t");
    let node = anims.at(-1).node;
    assert.ok(node.classList.contains(`${PRESS_GROW_CLASS}--tone`));
    assert.equal(node.style["--pxd-press-line"], "var(--pxd-teal-line)");
    settings = { "look-canvas": "flat-grey" };
    shell.openTile("p");
    node = anims.at(-1).node;
    assert.ok(node.classList.contains(`${PRESS_GROW_CLASS}--flat`), "a board with no colour of its own on the Flat grey canvas");
  } finally { restore(); }
});
