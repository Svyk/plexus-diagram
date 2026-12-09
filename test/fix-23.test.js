// P11 bug-hunt fixes (PL-5 to PL-19): labels for ref and image cards, views, present, tooltips, menus. DOM stub only.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { buildBoard, worldRects } from "../src/model/board.js";
import { itemLabel } from "../src/model/schema.js";
import { tableRows } from "../src/model/table.js";
import { kanbanRows } from "../src/model/kanban.js";
import { findOnBoard } from "../src/model/find.js";
import { boardPictures } from "../src/model/board-pictures.js";
import { createEncThumbCache } from "../src/host/enc-thumbs.js";
import { cardLabel, galleryItems, timelineAxis } from "../src/model/section6.js";
import { mountLater } from "../src/view/later-views.js";
import { createQuickLook } from "../src/view/quicklook.js";
import { createEdgeLayer } from "../src/view/edges.js";
import { createPresenter } from "../src/view/present.js";
import { createTooltip } from "../src/view/tooltip.js";
import { createPropsPanel } from "../src/view/props-panel.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, props, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/props": props, ":block/children": kids });
const plexus = (o) => ({ plexus: o });
const IMG = "![sunset over the bay](https://firebasestorage.example/a.png)";
const RAW_IMG = "![](https://firebasestorage.example/b.png)";

const board = () => buildBoard(blk("b1", "{{[[diagram]]:B}}", plexus({ v: 2 }), [
  blk("note0001", "A plain note", plexus({ x: 0, y: 0, w: 200, h: 80 })),
  blk("ref00001", "((target001))", plexus({ x: 300, y: 0, w: 200, h: 80 })),
  blk("img00001", IMG, plexus({ x: 600, y: 0, w: 200, h: 80 })),
  blk("img00002", RAW_IMG, plexus({ x: 900, y: 0, w: 200, h: 80 })),
  blk("ec", "Connections", plexus({ type: "edges" }), [
    blk("e12", "", plexus({ type: "edge", from: "note0001", to: "ref00001" })),
  ]),
]));
const resolve = (uid) => (uid === "target001" ? "Resolved first line\nsecond line" : null);

test("BUG-1 / PL-5: itemLabel uses the ref target's first line and the image alt text", () => {
  const b = board();
  assert.equal(itemLabel(b.items.get("note0001"), resolve), "A plain note");
  assert.equal(itemLabel(b.items.get("ref00001"), resolve), "Resolved first line");
  assert.equal(itemLabel(b.items.get("ref00001"), () => null), "Block reference", "never the raw uid");
  assert.equal(itemLabel(b.items.get("img00001"), resolve), "sunset over the bay");
  assert.equal(itemLabel(b.items.get("img00002"), resolve), "Image");
});

test("BUG-1 / PL-5: table and kanban rows carry the resolved title", () => {
  const b = board();
  const rows = tableRows(b, resolve);
  assert.equal(rows.find((r) => r.uid === "ref00001").title, "Resolved first line");
  assert.equal(rows.find((r) => r.uid === "img00001").title, "sunset over the bay");
  const k = kanbanRows(b, resolve);
  assert.equal(k.find((r) => r.uid === "ref00001").title, "Resolved first line");
  assert.ok(k.every((r) => !r.title.startsWith("((")));
});

test("BUG-1 / PL-5: Find matches the text a ref card displays and an image's alt text", () => {
  const b = board();
  assert.deepEqual(findOnBoard(b, "second line", [], resolve).map((h) => h.uid), ["ref00001"]);
  assert.deepEqual(findOnBoard(b, "sunset", [], resolve).map((h) => h.uid), ["img00001"]);
  assert.equal(findOnBoard(b, "second line").length, 0, "without a resolver the ref text is unknown");
});

test("BUG-1 / BUG-5 / PL-5: labels in Graph, Timeline and Gallery are readable", () => {
  const b = board();
  assert.equal(cardLabel(b.items.get("ref00001"), resolve), "Resolved first line");
  assert.equal(cardLabel(b.items.get("img00002"), resolve), "Image");
  const tiles = galleryItems(b, resolve);
  assert.equal(tiles.find((t) => t.uid === "img00001").name, "sunset over the bay");
  assert.equal(tiles.find((t) => t.uid === "img00002").name, "b.png");
  assert.ok(tiles.every((t) => !t.name.includes("![")));
  const axis = timelineAxis([{ uid: "d", title: "", string: "2026-10-03", kind: "block", target: { kind: "block", uid: "target001" } }], { resolve });
  assert.equal(axis[0].title, "Resolved first line");
});

function laterFixture(host) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const b = board();
  const later = mountLater({ doc: stub.document, root, host, getBoard: () => b, onClose: () => later.close() });
  return { stub, restore, root, later, b };
}

test("BUG-2 / PL-6: Graph draws an edge line, spreads the nodes and labels ref cards", (t) => {
  const f = laterFixture({ blockString: resolve });
  t.after(f.restore);
  f.later.open("graph");
  const body = f.root.querySelector(".pxd-later__body");
  assert.equal(body.querySelectorAll(".pxd-later__link").length, 1, "one line for the one edge");
  const nodes = body.querySelectorAll(".pxd-later__node");
  assert.equal(nodes.length, 4);
  const texts = nodes.map((n) => n.textContent);
  assert.ok(texts.includes("Resolved first line"));
  assert.ok(texts.every((x) => !x.startsWith("((") && !x.startsWith("![")), texts.join("|"));
  const xs = nodes.map((n) => parseInt(n.style.left, 10));
  assert.ok(Math.max(...xs) - Math.min(...xs) > 150, "nodes are spread out, not stacked");
  for (const n of nodes) assert.ok(parseInt(n.style.left, 10) >= 0 && parseInt(n.style.top, 10) >= 0, "no node starts off the box");
});

test("PL-6: a measured overlay keeps every Graph node inside it", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const cards = Array.from({ length: 14 }, (_, i) => blk(`n${String(i).padStart(7, "0")}`, `Card ${i}`, plexus({ x: i * 40, y: 0, w: 100, h: 60 })));
  const big = buildBoard(blk("b9", "{{[[diagram]]:Big}}", plexus({ v: 2 }), cards));
  const later = mountLater({ doc: stub.document, root, host: { blockString: resolve }, getBoard: () => big, onClose: () => later.close() });
  const box = root.querySelector(".pxd-later");
  Object.defineProperty(box, "clientWidth", { value: 900, configurable: true });
  Object.defineProperty(box, "clientHeight", { value: 520, configurable: true });
  later.open("graph");
  const nodes = root.querySelectorAll(".pxd-later__node");
  assert.equal(nodes.length, 14);
  for (const n of nodes) {
    const x = parseInt(n.style.left, 10);
    const y = parseInt(n.style.top, 10);
    assert.ok(x >= 90 && x <= 900 - 24 - 90, `x ${x}`);
    assert.ok(y >= 30 && y <= 520 - 24 - 30, `y ${y}`);
  }
});

test("BUG-5 / PL-9: Gallery tiles have no captions, use name as title/alt, and lazy-load images", (t) => {
  const f = laterFixture({ blockString: resolve });
  t.after(f.restore);
  f.later.open("gallery");
  assert.equal(f.root.querySelectorAll(".pxd-later__tile figcaption").length, 0);
  const tiles = f.root.querySelectorAll(".pxd-later__tile");
  assert.equal(tiles.length, 2);
  assert.equal(tiles[0].title, "sunset over the bay");
  assert.equal(tiles[1].title, "b.png");
  for (const tile of tiles) {
    const img = tile.querySelector("img");
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("decoding"), "async");
    assert.equal(img.alt, tile.title);
  }
});

test("UX-2 / PL-17: the Timeline empty state says what counts as dated", (t) => {
  const f = laterFixture({ blockString: resolve });
  t.after(f.restore);
  f.later.open("timeline");
  assert.match(f.root.querySelector(".pxd-later__body").textContent, /date/i);
  assert.match(f.root.querySelector(".pxd-later__body").textContent, /daily page/i);
});

const css = ["src/css/overlays.css", "src/css/block-arrows.css", "src/extension.css"].map((p) => readFileSync(p, "utf8")).join("\n");

test("BUG-9 / BUG-10 / BUG-11 / PL-13 PL-14 PL-15: overlays and the board bar are opaque, titles may overflow in overview", () => {
  assert.match(css, /\.pxd-root \.pxd-later \{[^}]*background: var\(--pxd-surface\)/);
  assert.match(css, /\.pxd-root\.pxd-root--docked \.pxd-toolbar \{\s*background: var\(--pxd-surface\)/);
  assert.match(css, /\[data-pxd-lod="overview"\] \.pxd-section__title,\s*\.pxd-root:is\(\[data-pxd-lod="map"\],\[data-pxd-lod="overview"\]\) \.pxd-section__title \{\s*max-width: max\(/);
  assert.match(css, /\.pxd-props\.pxd-props--collapsed \{\s*width: auto/);
});

test("BUG-7 / PL-11: present mode puts a root class on and hides the editing chrome", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const b = board();
    const presenter = createPresenter({ doc: stub.document, root, on: {} });
    assert.ok(presenter.start(b, worldRects(b)));
    assert.ok(root.classList.contains("pxd-root--presenting"));
    presenter.stop();
    assert.ok(!root.classList.contains("pxd-root--presenting"), "restored on exit");
  } finally { restore(); }
  for (const part of [".pxd-toolbar", ".pxd-dock", ".pxd-props", ".pxd-rail", ".pxd-minimap"]) {
    assert.ok(css.includes(`.pxd-root.pxd-root--presenting ${part}`), part);
  }
});

test("BUG-3 / PL-7: a short labelled edge's label steps aside while the edge is selected", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    doc.body.append(root);
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    const over = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    const labels = doc.createElement("div");
    root.append(svg, over, labels);
    const b = buildBoard(blk("b1", "{{[[diagram]]:B}}", plexus({ v: 2 }), [
      blk("c1", "a", plexus({ x: 0, y: 0, w: 100, h: 60 })),
      blk("c2", "b", plexus({ x: 140, y: 0, w: 100, h: 60 })),
      blk("c3", "c", plexus({ x: 900, y: 0, w: 100, h: 60 })),
      blk("ec", "Connections", plexus({ type: "edges" }), [
        blk("short", "((c1)) → causes → ((c2))", plexus({ type: "edge", from: "c1", to: "c2", label: "causes" })),
        blk("long", "((c1)) → far → ((c3))", plexus({ type: "edge", from: "c1", to: "c3", label: "far" })),
      ]),
    ]));
    const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: over });
    layer.render({ board: b, rects: worldRects(b) });
    layer.setSelection({ edge: "short" });
    assert.ok(layer._els.get("short").label.classList.contains("pxd-label--clear"), "short edge: label clears the handles");
    layer.setSelection({ edge: "long" });
    assert.ok(!layer._els.get("long").label.classList.contains("pxd-label--clear"), "long edge keeps its label");
    layer.setSelection({ edge: null });
    assert.ok(!layer._els.get("short").label.classList.contains("pxd-label--clear"));
  } finally { restore(); }
  assert.match(css, /\.pxd-label\.pxd-label--clear \{\s*pointer-events: none/);
});

test("BUG-4 / PL-8: no renderString call ever gets a diagram macro or a non-string", async () => {
  // The page-card board row path is covered in polish-23; this pins the guard in renderRoot itself.
  const src = readFileSync("src/view/cards.js", "utf8");
  assert.match(src, /if \(!string\) return node;/);
});

test("UX-2 / UX-3 / PL-17 / PL-18: Views submenu in the canvas menu and More, template entry renamed", () => {
  for (const kind of ["canvas", "board-menu"]) {
    const items = flattenMenu(buildMenu(kind, {}));
    const views = items.find((i) => i.id === "views");
    assert.ok(views, `${kind} has Views`);
    assert.deepEqual(views.children.map((c) => c.id), ["gallery", "timeline", "graph"]);
  }
  const labels = flattenMenu(buildMenu("canvas", {})).map((i) => i.label);
  assert.equal(labels.filter((l) => l === "Timeline").length, 1, "Timeline appears once");
  assert.ok(labels.includes("Timeline template"));
});

test("T-1 / PL-19: a tooltip whose target is removed while shown hides", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    const btn = doc.createElement("button");
    btn.setAttribute("data-tip", "toolbar.add");
    root.append(btn);
    const tip = createTooltip({ doc, root, timers: { later: () => () => {} }, setting: () => undefined });
    tip.show(btn);
    assert.equal(tip.isVisible(), true);
    btn.remove();
    tip.check();
    assert.equal(tip.isVisible(), false, "check hides it once the control is gone");
    tip.show(btn);
    assert.equal(tip.isVisible(), false, "a detached target never shows");
    tip.dispose();
  } finally { restore(); }
});

test("T-2 / PL-20: Properties steppers, color chips and choice buttons use tips, not native titles", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const noop = () => {};
    const panel = createPropsPanel({ doc: stub.document, root, storage: stub.localStorage, on: new Proxy({}, { get: () => noop }) });
    panel.refresh({ items: [{ uid: "a", type: "card" }], board: { plexus: {}, defaults: { section: {} } } });
    for (const sel of [".pxd-props__dec", ".pxd-props__inc", ".pxd-props__chip", ".pxd-seg__btn", ".pxd-props__num"]) {
      const nodes = root.querySelectorAll(sel);
      assert.ok(nodes.length, sel);
      for (const n of nodes) {
        assert.ok(!n.title, `${sel} has no native title`);
        assert.ok(tipEntry(n.getAttribute("data-tip")), `${sel} -> ${n.getAttribute("data-tip")}`);
      }
    }
    panel.refresh({ edge: { dir: "one", dash: "solid", route: "curve", weight: 1 }, items: [], board: { plexus: {} } });
    for (const n of root.querySelectorAll(".pxd-seg__btn")) assert.ok(tipEntry(n.getAttribute("data-tip")), n.getAttribute("data-tip"));
    root.querySelector(".pxd-props__chip").click();
    const swatches = root.querySelectorAll(".pxd-picker__swatch");
    assert.ok(swatches.length > 5, "picker opened");
    for (const n of swatches) {
      assert.ok(!n.title, "no native title on a swatch");
      assert.ok(tipEntry(n.getAttribute("data-tip")));
    }
  } finally { restore(); }
});

// ------------------------------------------------------------------ WO-3a Board Gallery

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

function makeGalleryRig(boardArg, opts = {}) {
  const stub = createDomStub({ width: opts.width ?? 720, height: opts.height ?? 600 });
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;
  stub.window.URL = {
    createObjectURL: (blob) => {
      const u = `blob:gal-${++urlSeq}`;
      createdUrls.push({ url: u, blob });
      return u;
    },
    revokeObjectURL: (u) => { revokedUrls.push(u); },
  };
  let curBoard = boardArg;
  const later = mountLater({
    doc: stub.document,
    win: stub.window,
    root,
    host: opts.host || {},
    getBoard: () => curBoard,
    rectOf: opts.rectOf || ((uid) => worldRects(curBoard).get(uid)),
    sizeOf: opts.sizeOf,
    onClose: opts.onClose || (() => later.close()),
    onOpenCard: opts.onOpenCard,
    onGoToCard: opts.onGoToCard,
    isQuickLookOpen: opts.isQuickLookOpen,
    IntersectionObserver: opts.IntersectionObserver,
    ResizeObserver: opts.ResizeObserver,
    encThumbs: opts.encThumbs,
    clickDelayMs: opts.clickDelayMs,
  });
  return {
    stub,
    restore,
    root,
    later,
    createdUrls,
    revokedUrls,
    setBoard(next) { curBoard = next; },
  };
}

test("WO-3a Gallery: lists block cards pointing at pictures in boardPictures order, batches re-layouts per frame, re-lays out on width change", (t) => {
  const blocks = new Map([
    ["refPic", "![From block](https://example.test/from-block.png)"],
    ["refText", "Just a text block"],
  ]);
  const b = buildBoard(blk("bg1", "{{[[diagram]]:G}}", plexus({ v: 2 }), [
    blk("pRight", "![Right](https://example.test/right.png)", plexus({ x: 320, y: 10, w: 200, h: 200 })),
    blk("pLeft", "((refPic))", plexus({ x: 10, y: 20, w: 200, h: 200 })),
    blk("pBelow", "![Below](https://example.test/below.png)", plexus({ x: 10, y: 300, w: 200, h: 200 })),
    blk("notPic", "((refText))", plexus({ x: 0, y: 0, w: 200, h: 80 })),
  ]));
  const rig = makeGalleryRig(b, { host: { blockString: (uid) => blocks.get(uid) ?? null } });
  t.after(() => { rig.later.dispose(); rig.restore(); });

  const body = rig.root.querySelector(".pxd-later__body");
  Object.defineProperty(body, "clientWidth", { value: 452, configurable: true });
  rig.later.open("gallery");

  const expected = boardPictures(b, (uid) => blocks.get(uid) ?? null, worldRects(b)).map((p) => p.uid);
  const tiles = rig.root.querySelectorAll(".pxd-later__tile");
  assert.deepEqual(tiles.map((el) => el.dataset.uid), expected);
  assert.deepEqual(tiles.map((el) => el.dataset.uid), ["pLeft", "pRight", "pBelow"]);

  // Initially 2 columns at width 452 -> each tile is 220x220.
  assert.equal(tiles[0].style.width, "220px");
  assert.equal(tiles[0].style.height, "220px");

  // <= 2% aspect difference does not queue a re-layout frame.
  const img0 = tiles[0].querySelector("img");
  img0.naturalWidth = 101;
  img0.naturalHeight = 100;
  rig.stub.dispatch(img0, "load");
  assert.equal(rig.stub.frames.length, 0, "within 2% tolerance: no re-layout scheduled");

  // Multiple loads with > 2% aspect difference coalesce into ONE animation frame.
  const stage = rig.root.querySelector(".pxd-later__gallery");
  let heightWrites = 0;
  let storedHeight = stage.style.height;
  Object.defineProperty(stage.style, "height", {
    get() { return storedHeight; },
    set(v) { heightWrites += 1; storedHeight = v; },
    configurable: true,
  });

  img0.naturalWidth = 400;
  img0.naturalHeight = 200; // aspect 2 -> h = 110
  rig.stub.dispatch(img0, "load");

  const img1 = tiles[1].querySelector("img");
  img1.naturalWidth = 200;
  img1.naturalHeight = 400; // aspect 0.5 -> h = 440
  rig.stub.dispatch(img1, "load");

  const img2 = tiles[2].querySelector("img");
  img2.naturalWidth = 400;
  img2.naturalHeight = 200; // aspect 2 -> h = 110
  rig.stub.dispatch(img2, "load");

  assert.equal(rig.stub.frames.length, 1, "all three loads share a single rAF");
  assert.equal(heightWrites, 0, "re-layout waits for the animation frame");
  rig.stub.flushFrames();
  assert.equal(heightWrites, 1, "exactly one re-layout ran for all three loads");
  assert.equal(tiles[0].style.height, "110px");
  assert.equal(tiles[1].style.height, "440px");
  // Tile 2 should now be placed in col 0 (shortest: 110 + 12 = 122 < 440 + 12).
  assert.equal(tiles[2].style.left, "0px");
  assert.equal(tiles[2].style.top, "122px");

  // Width change triggers ResizeObserver re-layout to 3 columns.
  Object.defineProperty(body, "clientWidth", { value: 684, configurable: true });
  for (const obs of rig.stub.observers) obs.cb([]);
  assert.equal(tiles[2].style.left, "464px", "3rd tile moves into 3rd column at width 684");
  assert.equal(tiles[2].style.top, "0px");
});

test("WO-3a Gallery: .enc tiles load via host.getFile only near viewport, max 3 in flight, use encThumbs, and revoke object URLs on close/repaint", async (t) => {
  const b = buildBoard(blk("bg2", "{{[[diagram]]:Enc}}", plexus({ v: 2 }), [
    blk("e1", "![One](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F1.png.enc?alt=media)", plexus({ x: 0, y: 0, w: 200, h: 200 })),
    blk("e2", "![Two](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F2.png.enc?alt=media)", plexus({ x: 250, y: 0, w: 200, h: 200 })),
    blk("e3", "![Three](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F3.png.enc?alt=media)", plexus({ x: 500, y: 0, w: 200, h: 200 })),
    blk("e4", "![Four](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F4.png.enc?alt=media)", plexus({ x: 0, y: 300, w: 200, h: 200 })),
    blk("e5", "![Five](https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F5.png.enc?alt=media)", plexus({ x: 250, y: 300, w: 200, h: 200 })),
  ]));

  const ioInstances = [];
  class FakeIO {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.observed = new Set();
      this.disconnected = false;
      ioInstances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
    trigger(els) {
      this.cb(els.map((target) => ({ target, isIntersecting: true })), this);
    }
  }

  let inFlight = 0;
  let maxInFlight = 0;
  const startedUrls = [];
  const pending = new Map();
  const host = {
    getFile(url) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      startedUrls.push(url);
      return new Promise((resolveFile) => {
        pending.set(url, (blob) => {
          inFlight -= 1;
          resolveFile(blob);
        });
      });
    },
  };

  const thumbUrl1 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2F1.png.enc?alt=media";
  const putCalls = [];
  const encThumbs = createEncThumbCache({
    createBitmap: async () => ({ width: 200, height: 100, close() {} }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      convertToBlob: async () => ({ size: 120, type: "image/webp" }),
    }),
  });
  const origPut = encThumbs.putFromSource;
  encThumbs.putFromSource = (k, src) => { putCalls.push(k); return origPut(k, src); };
  encThumbs.set(thumbUrl1, { size: 64, type: "image/webp", tag: "cached-thumb-1" });

  const rig = makeGalleryRig(b, { host, IntersectionObserver: FakeIO, encThumbs });
  t.after(() => { rig.later.dispose(); rig.restore(); });

  rig.later.open("gallery");
  const tiles = rig.root.querySelectorAll(".pxd-later__tile");
  assert.equal(tiles.length, 5);
  assert.equal(ioInstances.length, 1);
  assert.equal(ioInstances[0].observed.size, 5);
  assert.equal(startedUrls.length, 0, "no host.getFile call before tile nears viewport");

  // Cached thumbnail for tile 0 is shown immediately.
  const img0 = tiles[0].querySelector("img");
  assert.ok(img0.src.startsWith("blob:gal-"), "cached enc thumb shown immediately");
  const initialThumbUrl = img0.src;

  // Bring first 4 tiles into the 1-screen margin -> at most 3 in flight; tile 4 (5th) stays untouched.
  ioInstances[0].trigger([tiles[0], tiles[1], tiles[2], tiles[3]]);
  assert.equal(inFlight, 3, "capped at 3 concurrent host.getFile reads");
  assert.equal(maxInFlight, 3);
  assert.equal(startedUrls.length, 3);

  // Resolve tile 0 -> full image swaps in, 4th queued tile starts, putFromSource called.
  const u1 = startedUrls[0];
  pending.get(u1)({ size: 500, type: "image/png", tag: "full-1" });
  await flushMicrotasks();
  assert.equal(startedUrls.length, 4, "4th queued tile starts once one slot frees");
  assert.equal(maxInFlight, 3, "never exceeded 3 concurrent reads");
  assert.notEqual(img0.src, initialThumbUrl, "full decrypted image swapped in");
  assert.ok(putCalls.includes(u1), "putFromSource caches thumbnail after decryption");

  // Load event on swapped full image revokes the superseded thumbnail URL.
  img0.naturalWidth = 200;
  img0.naturalHeight = 200;
  rig.stub.dispatch(img0, "load");
  assert.ok(rig.revokedUrls.includes(initialThumbUrl), "replaced thumbnail URL revoked");

  // Refresh with an unchanged picture list keeps active object URLs and observer intact.
  const fullUrl1 = img0.src;
  const startedBeforeRefresh = startedUrls.length;
  rig.later.refresh();
  assert.ok(!rig.revokedUrls.includes(fullUrl1), "active object URL survives unchanged refresh");
  assert.equal(ioInstances[0].disconnected, false, "observer stays connected on unchanged refresh");
  assert.equal(startedUrls.length, startedBeforeRefresh, "no re-decryption on unchanged refresh");

  // Close revokes every active object URL, disconnects the observer, and ignores stale in-flight reads.
  const allCreatedBeforeClose = rig.createdUrls.map((c) => c.url);
  rig.later.close();
  assert.equal(ioInstances[0].disconnected, true, "observer disconnected on close");
  for (const u of allCreatedBeforeClose) {
    assert.ok(rig.revokedUrls.includes(u), `object URL ${u} revoked on close`);
  }
  const countAfterClose = rig.createdUrls.length;
  for (const [k, res] of pending) {
    if (k !== u1) res({ size: 400, type: "image/png" });
  }
  await flushMicrotasks();
  assert.equal(rig.createdUrls.length, countAfterClose, "stale reads after close create no object URLs");
});

test("WO-3a Gallery: click opens Quick Look (preserves scroll on close), Enter opens Quick Look, dblclick closes and goes to card, Escape respects Quick Look, failed tile removed", (t) => {
  const b = buildBoard(blk("bg3", "{{[[diagram]]:Open}}", plexus({ v: 2 }), [
    blk("pic1", "![First](https://example.test/1.png)", plexus({ x: 0, y: 0, w: 200, h: 200 })),
    blk("pic2", "![Second](https://example.test/2.png)", plexus({ x: 250, y: 0, w: 200, h: 200 })),
  ]));
  const goneTo = [];
  let rootClicks = 0;
  let rootDblClicks = 0;
  let ql = null;

  const rig = makeGalleryRig(b, {
    onOpenCard: (uid) => {
      const item = b.items.get(uid);
      if (item) ql.open(item);
    },
    onGoToCard: (uid) => goneTo.push(uid),
    isQuickLookOpen: () => ql.isOpen(),
  });
  ql = createQuickLook({
    doc: rig.stub.document,
    win: rig.stub.window,
    root: rig.root,
    host: {},
    on: {
      pictures: () => boardPictures(b, null, worldRects(b)),
      itemOf: (uid) => b.items.get(uid) || null,
    },
  });
  t.after(() => { ql.dispose(); rig.later.dispose(); rig.restore(); });

  rig.root.addEventListener("click", () => { rootClicks += 1; });
  rig.root.addEventListener("dblclick", () => { rootDblClicks += 1; });

  const body = rig.root.querySelector(".pxd-later__body");
  rig.later.open("gallery");
  body.scrollTop = 180;

  // Click tile 0 (real detail: 1 click through 200 ms timer) -> Quick Look opens on that card; board underneath never receives the click.
  const tiles = rig.root.querySelectorAll(".pxd-later__tile");
  rig.stub.dispatch(tiles[0], "click", { detail: 1 });
  assert.equal(ql.isOpen(), false, "single click waits for 200 ms double-click window");
  rig.stub.flushTimers();
  assert.equal(ql.isOpen(), true, "click opens Quick Look after timer");
  assert.equal(rig.root.querySelector(".pxd-ql__title").textContent, "First");
  assert.equal(rootClicks, 0, "board underneath did not see click");

  // Escape while Quick Look is open closes Quick Look and keeps Gallery open at same scrollTop.
  rig.stub.dispatch(rig.stub.document, "keydown", { key: "Escape" });
  assert.equal(ql.isOpen(), false, "Escape closes Quick Look first");
  assert.equal(rig.later.isOpen(), true, "Gallery stays open after Quick Look closes");
  assert.equal(body.scrollTop, 180, "Gallery scroll position preserved");

  // Enter on focused tile opens Quick Look.
  rig.stub.dispatch(tiles[1], "keydown", { key: "Enter" });
  assert.equal(ql.isOpen(), true, "Enter opens Quick Look");
  assert.equal(rig.root.querySelector(".pxd-ql__title").textContent, "Second");
  ql.close();

  // Refresh with unchanged picture list preserves scroll position.
  rig.later.refresh();
  assert.equal(body.scrollTop, 180, "refresh with unchanged pictures keeps scrollTop");

  // Failed picture's tile is removed and grid re-lays out.
  const refreshedTiles = rig.root.querySelectorAll(".pxd-later__tile");
  assert.equal(refreshedTiles.length, 2);
  rig.stub.dispatch(refreshedTiles[0].querySelector("img"), "error");
  const remaining = rig.root.querySelectorAll(".pxd-later__tile");
  assert.equal(remaining.length, 1, "failed tile removed");
  assert.equal(remaining[0].dataset.uid, "pic2");
  assert.equal(remaining[0].style.left, "0px", "remaining tile re-laid out to column 0");

  // Real browser double-click sequence (detail 1, detail 2, dblclick) cancels pending single-click, closes Gallery, goes to card.
  rig.stub.dispatch(remaining[0], "click", { detail: 1 });
  rig.stub.dispatch(remaining[0], "click", { detail: 2 });
  rig.stub.dispatch(remaining[0], "dblclick");
  rig.stub.flushTimers();
  assert.equal(ql.isOpen(), false, "double-click did not open Quick Look");
  assert.equal(rig.later.isOpen(), false, "double-click closed Gallery");
  assert.deepEqual(goneTo, ["pic2"], "double-click selected and went to card");
  assert.equal(rootDblClicks, 0, "board underneath did not see dblclick");

  // Reopen Gallery and press Escape with Quick Look closed -> closes Gallery.
  rig.later.open("gallery");
  assert.equal(rig.later.isOpen(), true);
  rig.stub.dispatch(rig.stub.document, "keydown", { key: "Escape" });
  assert.equal(rig.later.isOpen(), false, "Escape closes Gallery when Quick Look is not open");
});

test("WO-3a Gallery: empty state, removing last failed tile shows empty state, dispose leaks no listeners, CSS z-index and focus ring", (t) => {
  const empty = buildBoard(blk("bg4", "{{[[diagram]]:Empty}}", plexus({ v: 2 }), [
    blk("n1", "Just text", plexus({ x: 0, y: 0, w: 200, h: 80 })),
  ]));
  const rig = makeGalleryRig(empty);
  t.after(() => { rig.later.dispose(); rig.restore(); });

  rig.later.open("gallery");
  assert.equal(rig.root.querySelector(".pxd-later__body").textContent, "No images on this board");

  const one = buildBoard(blk("bg5", "{{[[diagram]]:One}}", plexus({ v: 2 }), [
    blk("bad", "![Broken](https://example.test/broken.png)", plexus({ x: 0, y: 0, w: 200, h: 200 })),
  ]));
  rig.setBoard(one);
  rig.later.refresh();
  const img = rig.root.querySelector(".pxd-later__tile img");
  assert.ok(img);
  rig.stub.dispatch(img, "error");
  assert.equal(rig.root.querySelectorAll(".pxd-later__tile").length, 0);
  assert.equal(rig.root.querySelector(".pxd-later__body").textContent, "No images on this board");

  rig.later.dispose();
  assert.equal(rig.stub.listenerCount(), 0, "dispose leaves zero leaked listeners");

  const overlaysCss = readFileSync("src/css/overlays.css", "utf8");
  const focusCss = readFileSync("src/css/focus.css", "utf8");
  const qlMatch = /\.pxd-root \.pxd-quicklook \{[^}]*z-index:\s*(\d+)/.exec(overlaysCss);
  const laterMatch = /\.pxd-root \.pxd-later,[^}]*z-index:\s*(\d+)/.exec(overlaysCss);
  assert.ok(qlMatch, "Quick Look z-index rule must exist");
  assert.ok(laterMatch, "Gallery z-index rule must exist");
  const qlZ = Number(qlMatch[1]);
  const laterZ = Number(laterMatch[1]);
  assert.ok(qlZ > 0 && laterZ > 0, `z-indexes must be positive (${qlZ}, ${laterZ})`);
  assert.ok(qlZ > laterZ, `Quick Look z-index (${qlZ}) must sit above Gallery (${laterZ})`);
  assert.match(focusCss, /\.pxd-root \.pxd-later__tile:focus-visible/);
});

test("WO-16a #7: Gallery refresh with unchanged list keeps DOM, focus, pending click and .enc blob URLs; list diff keeps surviving tiles", async (t) => {
  const encUrl1 = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fkeep1.enc?alt=media";
  const encUrl2 = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fdrop2.enc?alt=media";
  const encUrl3 = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fg%2Fadd3.enc?alt=media";
  const makeBoard = (children) => buildBoard(blk("bg7", "{{[[diagram]]:Enc}}", plexus({ v: 2 }), children));

  const b1 = makeBoard([
    blk("e1", `![Keep one](${encUrl1})`, plexus({ x: 0, y: 0, w: 200, h: 200 })),
    blk("e2", `![Drop two](${encUrl2})`, plexus({ x: 240, y: 0, w: 200, h: 200 })),
    blk("txt1", "Unrelated note", plexus({ x: 500, y: 0, w: 200, h: 100 })),
  ]);

  const getFileCalls = [];
  const opened = [];
  const host = {
    getFile: async (url) => {
      getFileCalls.push(url);
      return { size: 300, type: "image/png", url };
    },
  };

  const rig = makeGalleryRig(b1, {
    host,
    IntersectionObserver: null,
    onOpenCard: (uid) => opened.push(uid),
    clickDelayMs: 200,
  });
  t.after(() => { rig.later.dispose(); rig.restore(); });

  rig.later.open("gallery");
  await flushMicrotasks();
  assert.deepEqual(getFileCalls, [encUrl1, encUrl2], "initial open decrypts both .enc tiles once");

  const tile0Before = rig.root.querySelector('[data-uid="e1"]');
  const tile1Before = rig.root.querySelector('[data-uid="e2"]');
  assert.ok(tile0Before && tile1Before);
  const url0Before = tile0Before.querySelector("img").src;
  const url1Before = tile1Before.querySelector("img").src;
  assert.ok(url0Before.startsWith("blob:gal-"));
  assert.ok(url1Before.startsWith("blob:gal-"));

  // Focus tile 0, start a real single-click (200 ms timer), then fire an unrelated board change (and alt rename).
  tile0Before.focus();
  rig.stub.dispatch(tile0Before, "click", { detail: 1 });
  const b1Renamed = makeBoard([
    blk("e1", `![Keep one renamed](${encUrl1})`, plexus({ x: 0, y: 0, w: 200, h: 200 })),
    blk("e2", `![Drop two](${encUrl2})`, plexus({ x: 240, y: 0, w: 200, h: 200 })),
    blk("txt1", "Unrelated note edited", plexus({ x: 500, y: 40, w: 200, h: 100 })),
  ]);
  rig.setBoard(b1Renamed);
  rig.later.refresh();
  await flushMicrotasks();

  assert.ok(rig.root.querySelector('[data-uid="e1"]') === tile0Before, "tile DOM node survives unchanged refresh");
  assert.ok(rig.stub.document.activeElement === tile0Before, "focus survives unchanged refresh");
  assert.equal(rig.revokedUrls.length, 0, "no blob URL revoked on unchanged refresh");
  assert.deepEqual(getFileCalls, [encUrl1, encUrl2], "no tile re-decrypted on unchanged refresh");
  assert.equal(tile0Before.getAttribute("title"), "Keep one renamed", "title updates in place");
  assert.equal(tile0Before.querySelector("img").getAttribute("alt"), "Keep one renamed", "alt updates in place");

  // Pending 200 ms click survived the refresh and fires now.
  rig.stub.flushTimers();
  assert.deepEqual(opened, ["e1"], "pending single click survives unchanged refresh");

  // Now change the picture list: remove e2, keep e1, add e3.
  const b2 = makeBoard([
    blk("e1", `![Keep one renamed](${encUrl1})`, plexus({ x: 0, y: 0, w: 200, h: 200 })),
    blk("e3", `![Added three](${encUrl3})`, plexus({ x: 240, y: 0, w: 200, h: 200 })),
  ]);
  rig.setBoard(b2);
  rig.later.refresh();
  await flushMicrotasks();

  assert.ok(rig.root.querySelector('[data-uid="e1"]') === tile0Before, "surviving tile DOM node kept on list diff");
  assert.ok(rig.stub.document.activeElement === tile0Before, "focus on surviving tile kept on list diff");
  assert.equal(rig.root.querySelector('[data-uid="e2"]'), null, "removed tile is gone");
  assert.ok(rig.root.querySelector('[data-uid="e3"]'), "added tile is mounted");
  assert.ok(!rig.revokedUrls.includes(url0Before), "surviving tile blob URL not revoked");
  assert.ok(rig.revokedUrls.includes(url1Before), "removed tile blob URL is revoked");
  assert.deepEqual(getFileCalls, [encUrl1, encUrl2, encUrl3], "only the newly added tile is decrypted");

  rig.later.close();
  assert.ok(rig.revokedUrls.includes(url0Before), "close revokes surviving tile blob URL");
  assert.equal(rig.stub.listenerCount() > 0, true);
  rig.later.dispose();
  assert.equal(rig.stub.listenerCount(), 0, "dispose leaves zero leaked listeners");
});
