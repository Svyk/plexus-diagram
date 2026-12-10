// R6 L1: look fixes on the map's open and close animation and its marks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { displayName, layoutAtlas } from "../src/model/atlas-layout.js";
import { CAME_FROM, COLOR_FALLBACK, drawAtlas } from "../src/view/atlas-draw.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createPressGrow, growFrames, PICTURE_FADE_AT, pictureFadeAt, pictureFrames, PRESS_GROW_CLASS, pressSurface } from "../src/view/press-grow.js";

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

test("L1-1 a nested row chip's picture (far from the board's shape) leaves sooner than a tile's", () => {
  const CHIP = { x: 627, y: 195, w: 184, h: 22 };
  const WINDOW = { x: 0, y: 45, w: 1752, h: 836 };
  assert.equal(pictureFadeAt({ x: 0, y: 0, w: 240, h: 150 }, WINDOW), PICTURE_FADE_AT, "a tile keeps 40 %");
  const at = pictureFadeAt(CHIP, WINDOW);
  assert.ok(at >= 0.12 && at <= 0.2, `the chip's picture is gone by ${at} of the growth`);
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const { doc, anims } = animDoc(stub);
    const g = createPressGrow({ doc, win: stub.window, later: clock().later, reduced: () => false });
    const h = g.grow({ from: CHIP, to: WINDOW, picture: stub.document.createElement("canvas"), uid: "b1" });
    const layer = h.node.querySelector(`.${PRESS_GROW_CLASS}__layer`);
    assert.deepEqual(anims.find((a) => a.node === layer).frames, pictureFrames(at));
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

// ---- item 3: the came-from mark ------------------------------------------------------------------------------------

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const THEME = { font: "sans-serif", text: "#111111", muted: "#666666", card: "#ffffff", border: "#cccccc", surface: "#ffffff", colors: {} };
const board = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pgG", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null, root: null, ancestors: [], ...extra });

// Records each fill and stroke with its style, line width and the last path's box.
function shapeRecorder() {
  const shapes = [];
  let path = null;
  const ctx = {
    font: "10px sans-serif", fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, textBaseline: "alphabetic",
    save() {}, restore() {}, setTransform() {}, clearRect() {}, clip() {}, setLineDash() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, fillText() {},
    beginPath() { path = null; },
    rect(x, y, w, h) { path = { x, y, w, h }; },
    roundRect(x, y, w, h) { path = { x, y, w, h }; },
    fill() { if (path) shapes.push({ op: "fill", style: ctx.fillStyle, ...path }); },
    stroke() { if (path) shapes.push({ op: "stroke", style: ctx.strokeStyle, width: ctx.lineWidth, ...path }); },
    measureText(text) { return { width: String(text).length * 6 }; },
  };
  return { ctx, shapes };
}

test("L1-3 the board you came from is marked, but not with the selection ring", () => {
  const list = [board("a", { orderPath: [0] }), board("b", { orderPath: [1] }), board("c", { orderPath: [2] })];
  const layout = layoutAtlas(list, { level: "Garden" });
  const byUid = new Map(list.map((e) => [e.uid, e]));
  const tileA = layout.nodes.find((n) => n.uid === "a" && n.type === "tile");
  const tileB = layout.nodes.find((n) => n.uid === "b" && n.type === "tile");
  for (const zoom of [0.3, 0.6, 1]) {
    const cam = { tx: 20, ty: 20, zoom };
    const { ctx, shapes } = shapeRecorder();
    drawAtlas(ctx, {
      size: { w: 2000, h: 1400 }, dpr: 1, cam, layout, entryOf: (uid) => byUid.get(uid) || null, nameOf: (uid) => displayName(byUid.get(uid) || {}),
      theme: THEME, colors: COLOR_FALLBACK, focusId: tileA.id, markId: tileB.id, hoverId: null, hoverPart: null, matches: null, now: () => 0,
    });
    const sr = (n) => ({ x: n.rect.x * zoom + 20, y: n.rect.y * zoom + 20, w: n.rect.w * zoom, h: n.rect.h * zoom });
    const ringAround = (r) => shapes.find((s) => s.op === "stroke" && s.style === COLOR_FALLBACK.accent && s.width >= 2 && Math.abs(s.x - (r.x - 3)) < 0.01 && Math.abs(s.w - (r.w + 6)) < 0.01);
    const a = sr(tileA);
    const b = sr(tileB);
    assert.ok(ringAround(a), `zoom ${zoom}: the selection keeps its ring`);
    assert.equal(ringAround(b), undefined, `zoom ${zoom}: the came-from tile has no ring`);
    const mark = shapes.find((s) => s.op === "fill" && s.style === COLOR_FALLBACK.accent && s.x >= b.x && s.x + s.w <= b.x + b.w && s.y >= b.y && s.y + s.h <= b.y + 8);
    assert.ok(mark, `zoom ${zoom}: a short accent bar inside the came-from tile's top edge`);
    assert.ok(mark.w <= CAME_FROM.maxW && mark.w < b.w / 2 && mark.h <= CAME_FROM.h, "short and thin, unlike a ring");
  }
  // The same tile selected and came-from: one ring, no extra mark.
  const { ctx, shapes } = shapeRecorder();
  drawAtlas(ctx, {
    size: { w: 2000, h: 1400 }, dpr: 1, cam: { tx: 20, ty: 20, zoom: 1 }, layout, entryOf: (uid) => byUid.get(uid) || null, nameOf: (uid) => displayName(byUid.get(uid) || {}),
    theme: THEME, colors: COLOR_FALLBACK, focusId: tileA.id, markId: tileA.id, hoverId: null, hoverPart: null, matches: null, now: () => 0,
  });
  assert.equal(shapes.filter((s) => s.op === "fill" && s.style === COLOR_FALLBACK.accent).length, 0);
});

// ---- item 4: far out at the top level -------------------------------------------------------------------------------
function mapView(list, recent = []) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {}, refresh: () => Promise.resolve(), ensureMinis() {} };
  const noop = () => {};
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    index,
    getRecent: () => recent,
    flags: { atlasMotion: false },
    onOpen: noop, onOpenSidebar: noop, onGoTo: noop, onOpenPage: noop, onNew: noop, onConvert: noop, onCopyRef: noop, onClose: noop,
  });
  const canvas = mount.querySelector(".pxd-atlas__canvas");
  const texts = () => canvas.__ctx.ops.filter((o) => o[0] === "fillText").map((o) => o[2]);
  const zoomTo = (z) => {
    const cur = view.stats().camera.zoom;
    stub.dispatch(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(z / cur), clientX: 700, clientY: 450 });
    stub.flushFrames();
  };
  return { stub, restore, view, texts, zoomTo };
}

test("L1-4 far out at the top level the Recent heading stays and the tiles keep their names", () => {
  const list = [];
  for (let p = 0; p < 12; p += 1) for (let k = 0; k < 3; k += 1) list.push(board(`p${p}b${k}`, { pageUid: `pg${p}`, pageTitle: `Topic ${p}`, orderPath: [k] }));
  const t = mapView(list, list.slice(0, 6).map((e) => e.uid));
  try {
    t.view.show({});
    t.zoomTo(0.31);
    const z = t.view.stats().camera.zoom;
    assert.ok(Math.abs(z - 0.31) < 0.02, `at about 31 % (${z.toFixed(3)})`);
    const all = t.texts();
    assert.ok(all.includes("Recent"), "the Recent heading is drawn");
    const names = all.filter((x) => /^Board p\d+b\d$/.test(x));
    assert.ok(names.length >= 10, `tiles are named far out (${names.length})`);
  } finally { t.restore(); }
});

test("L1-4 far out in a level a sub-page's stack is named like a tile", () => {
  const list = [];
  for (let i = 0; i < 30; i += 1) list.push(board(`g${i}`, { orderPath: [i] }));
  for (let i = 0; i < 6; i += 1) list.push(board(`s${i}`, { pageUid: `pgS${i}`, pageTitle: `Garden/Bed ${i}`, orderPath: [0] }));
  const t = mapView(list);
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(0.25);
    const stacks = t.texts().filter((x) => /^Bed \d$/.test(x));
    assert.ok(stacks.length >= 3, `stacks named far out (${stacks.length})`);
  } finally { t.restore(); }
});

// Item 6, R7 A1-b: `+ N more` unfolds the tile. The filter field uses the other small Plexus fields' padding, and the
// header's text starts where the chips' content starts (body inset plus chip padding, past the tile's rail).
test("L1-6 the unfolded tile's header lines up with its chips, and the filter's padding matches the other Plexus fields", () => {
  const tiles = readFileSync(new URL("../src/css/r7-tiles.css", import.meta.url), "utf8");
  const atlas = readFileSync(new URL("../src/css/atlas.css", import.meta.url), "utf8");
  const rule = (css, sel) => {
    const at = css.indexOf(`${sel} {`);
    assert.ok(at >= 0, `rule ${sel}`);
    return css.slice(at, css.indexOf("}", at));
  };
  const padText = (body) => body.match(/\n\s*padding:\s*([^;]+);/)[1].trim();
  const pad = (body) => padText(body).split(/\s+/);
  const left = (p) => parseFloat(p.length === 4 ? p[3] : p.length >= 2 ? p[1] : p[0]);
  const head = left(pad(rule(tiles, ".pxd-atlas.pxd-tokens .pxd-atlas__unfold-head")));
  const body = left(pad(rule(tiles, ".pxd-atlas.pxd-tokens .pxd-atlas__unfold-body")));
  const chip = left(pad(rule(tiles, ".pxd-atlas.pxd-tokens button.pxd-atlas__unfold-chip")));
  assert.ok(Math.abs(head - (body + chip + 1)) <= 1, `header text ${head}px, chip text ${body + chip + 1}px`);
  const filter = pad(rule(tiles, ".pxd-atlas.pxd-tokens input.pxd-atlas__unfold-filter"));
  const popInput = pad(rule(atlas, ".pxd-atlas.pxd-tokens input.pxd-atlas__pop-input"));
  assert.deepEqual(filter, popInput, "the filter pads like the map's other small fields");
  const nav = readFileSync(new URL("../src/css/r6-nav.css", import.meta.url), "utf8");
  assert.equal(nav.includes("pxd-atlas__nest"), false, "the old list's rules are gone");
});
