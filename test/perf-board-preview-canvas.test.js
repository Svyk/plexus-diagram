// WS1: nested board thumbnails draw on one <canvas>; the .pxd-mini DOM builder stays the fallback. Board cards and
// far sections leave the DOM on a big board at detail zoom.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, boardPreview, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { clearPreviewThemeCache, renderBoardPreviewCanvas } from "../src/view/board-preview-canvas.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});
const fillers = (n, start = 10) => Array.from({ length: n }, (_, i) => blk(`fill${String(i).padStart(5, "0")}`, `Filler ${i}`, { ":x": 50000 + (i % 30) * 300, ":y": 50000 + Math.floor(i / 30) * 200, ":w": 200, ":h": 100 }, start + i));

const NESTED = blk("nbCard001", "{{[[diagram]]:Roadmap}}", { ":x": 0, ":y": 0, ":w": 320, ":h": 220, ":v": 2 }, 0, [
  blk("kidSec001", "Phase one", { ":type": "section", ":x": 0, ":y": 0, ":w": 400, ":h": 300, ":color": "blue" }, 0, [
    blk("kidNB0001", "one", { ":x": 20, ":y": 60, ":w": 100, ":h": 50, ":color": "teal" }, 0),
  ]),
  blk("kidNB0002", "two", { ":x": 500, ":y": 100, ":w": 100, ":h": 50 }, 1),
  blk("kidEDGES1", "Connections", { ":type": "edges" }, 2, [
    blk("kidEdge01", "((kidNB0001)) → ((kidNB0002))", { ":type": "edge", ":from": "kidNB0001", ":to": "kidNB0002" }, 0),
  ]),
]);

// The shared DOM stub hands every element a recording context with no `canvas` back-reference. A real 2D context
// points back at its canvas; this makes the stub's canvases real.
const realCanvases = (doc) => {
  const make = doc.createElement.bind(doc);
  doc.createElement = (tag, ...rest) => {
    const el = make(tag, ...rest);
    if (String(tag).toLowerCase() === "canvas") {
      const base = el.getContext.bind(el);
      el.getContext = (kind) => {
        const ctx = base(kind);
        ctx.canvas = el;
        ctx.calls = ctx.calls || { moveTo: 0, lineTo: 0, fillText: [] };
        const { moveTo, lineTo, fillText } = ctx;
        ctx.moveTo = (...a) => { ctx.calls.moveTo += 1; return moveTo.apply(ctx, a); };
        ctx.lineTo = (...a) => { ctx.calls.lineTo += 1; return lineTo.apply(ctx, a); };
        ctx.fillText = (text, ...a) => { ctx.calls.fillText.push(String(text)); return fillText.call(ctx, text, ...a); };
        return ctx;
      };
    }
    return el;
  };
};

function harness({ children, canvas = true, settings = undefined, hostOverrides = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  if (canvas) realCanvases(doc);
  const host = {
    stats: {},
    renderString(node, string) { node.textContent = string; },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
    ...hostOverrides,
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer);
  doc.body.append(itemsLayer);
  const idleQueue = [];
  const laterQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); }; },
    later(fn) { laterQueue.push(fn); return () => { const i = laterQueue.indexOf(fn); if (i >= 0) laterQueue.splice(i, 1); }; },
  };
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer, timers,
    ...(settings !== undefined ? { settings } : {}),
  });
  const board = buildBoard(rawBoard(children));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => { let guard = 0; while (idleQueue.length && guard++ < 500) idleQueue.shift()({ timeRemaining: () => 10, didTimeout: false }); };
  const show = (visibleRect, tier = "detail", zoom = tier === "detail" ? 1 : 0.3) => {
    r.setLod(tier, zoom);
    r.scheduleContent({ visibleRect, zoom, tier });
    flush();
  };
  const flushLater = () => { let guard = 0; while (laterQueue.length && guard++ < 50) laterQueue.shift()(); };
  return { stub, doc, r, host, board, show, flush, flushLater, shell: (uid) => r.shellOf(uid), done() { r.dispose(); restore(); } };
}

const VIEW = { x: -100, y: -100, w: 1200, h: 900 };

test("a board card draws its thumbnail on one canvas: no .pxd-mini, no SVG, sections, hairlines, cards and titles drawn", () => {
  const h = harness({ children: [NESTED] });
  try {
    h.show(VIEW);
    const card = h.shell("nbCard001");
    const canvases = card.querySelectorAll("canvas.pxd-board-preview__canvas-el");
    assert.equal(canvases.length, 1, "one canvas");
    assert.equal(card.querySelectorAll(".pxd-mini").length, 0, "no mini divs");
    assert.equal(Boolean(card.querySelector(".pxd-board-preview__edges")), false, "no SVG of lines");
    const canvas = canvases[0];
    assert.equal(canvas.parentElement.classList.contains("pxd-board-preview"), true, "inside the preview holder");
    assert.equal(canvas.style.width, "100%");
    assert.equal(canvas.style.height, "100%");
    assert.equal(canvas.style.display, "block");
    assert.ok(canvas.width >= 296 && canvas.height >= 40, `backing store ${canvas.width}x${canvas.height}`);
    const ctx = canvas.__ctx;
    assert.ok(ctx.calls.fillText.includes("one") && ctx.calls.fillText.includes("two"), `card titles: ${ctx.calls.fillText}`);
    assert.ok(ctx.calls.fillText.includes("Phase one"), "the section title");
    assert.ok(ctx.calls.moveTo >= 1 && ctx.calls.lineTo >= 1, "the connection hairline");
    const fills = ctx.ops.filter(([op]) => op === "fill").length;
    assert.ok(fills >= 3, `a fill per section and card (${fills})`);
    const meta = card.querySelector(".pxd-item__board-meta");
    assert.equal(meta.querySelector(".pxd-item__board-count").textContent, "3 items");
    assert.equal(meta.querySelector(".pxd-item__open").getAttribute("data-open-board"), "nbCard001");
  } finally {
    h.done();
  }
});

test("a theme switch redraws a mounted canvas thumbnail on the next content pass, and only then", () => {
  const h = harness({ children: [NESTED] });
  try {
    h.show(VIEW);
    const first = h.shell("nbCard001").querySelector("canvas.pxd-board-preview__canvas-el");
    assert.ok(first);
    assert.match(first.__pxdThemeKey, /^l\|/, "drawn for the light theme");
    h.show(VIEW);
    assert.equal(h.shell("nbCard001").querySelector("canvas.pxd-board-preview__canvas-el") === first, true, "same theme: no redraw");
    h.doc.body.classList.add("bp3-dark");
    h.show(VIEW);
    const second = h.shell("nbCard001").querySelector("canvas.pxd-board-preview__canvas-el");
    assert.equal(second === first, false, "a new canvas after the switch");
    assert.match(second.__pxdThemeKey, /^d\|/, "drawn for the dark theme");
    assert.equal(h.shell("nbCard001").querySelectorAll("canvas").length, 1, "the old canvas is gone");
  } finally {
    h.done();
  }
});

test("the DOM thumbnail stays when boardPreviewCanvas is off or the canvas has no real 2D context", () => {
  for (const opts of [{ settings: { boardPreviewCanvas: false } }, { canvas: false }]) {
    const h = harness({ children: [NESTED], ...opts });
    try {
      h.show(VIEW);
      const card = h.shell("nbCard001");
      assert.equal(Boolean(card.querySelector("canvas")), false, JSON.stringify(opts));
      assert.ok(card.querySelectorAll(".pxd-mini").length >= 3, "mini divs");
      assert.ok(card.querySelector(".pxd-board-preview__edges"), "the SVG of hairlines");
    } finally {
      h.done();
    }
  }
});

test("an empty nested board keeps the Empty board label and draws no canvas; untitled boards keep their name field", () => {
  const h = harness({ children: [blk("nbEmpty01", "{{[[diagram]]}}", { ":x": 0, ":y": 0, ":w": 320, ":h": 220, ":v": 2 }, 0)] });
  try {
    h.show(VIEW);
    const card = h.shell("nbEmpty01");
    assert.equal(card.querySelector(".pxd-board-preview__empty")?.textContent, "Empty board");
    assert.equal(Boolean(card.querySelector("canvas")), false);
    assert.ok(card.querySelector(".pxd-item__board-name"), "the untitled name field");
  } finally {
    h.done();
  }
});

test("renderBoardPreviewCanvas: HiDPI capped at 2, one stroke for every hairline, tiny cards untitled, theme read once", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    realCanvases(doc);
    clearPreviewThemeCache();
    let reads = 0;
    const view = doc.defaultView || globalThis;
    const prev = view.getComputedStyle;
    view.getComputedStyle = () => { reads += 1; return { getPropertyValue: (name) => (name === "--pxd-card" ? "#fafafa" : name === "--pxd-teal-fill" ? "rgba(0,128,128,0.2)" : "") }; };
    try {
      const item = { uid: "nb", string: "{{[[diagram]]}}", content: NESTED[":block/children"], w: 320, h: 220 };
      const preview = boardPreview(item, { aspect: 296 / 160 });
      preview.rects.push({ x: 0.9, y: 0.9, w: 0.01, h: 0.01, type: "card", title: "tiny title" });
      const root = doc.createElement("div");
      const holderA = doc.createElement("div");
      const a = renderBoardPreviewCanvas({ doc, holder: holderA, preview, item, root, dpr: 3, size: { w: 296, h: 160 } });
      assert.ok(a, "a canvas");
      assert.equal(a.width, 592, "dpr 3 is capped at 2");
      assert.equal(a.height, 320);
      assert.equal(holderA.children.length, 1);
      assert.equal(a.__ctx.calls.fillText.includes("tiny title"), false, "a tiny card draws no title");
      const strokes = a.__ctx.ops.filter(([op]) => op === "stroke");
      assert.ok(strokes.length < preview.rects.length + 3, "hairlines share one stroke");
      assert.ok(a.__ctx.ops.some(([op, style]) => op === "fill" && style === "#fafafa"), "card fill from the theme");
      assert.ok(a.__ctx.ops.some(([op, style]) => op === "fill" && style === "rgba(0,128,128,0.2)"), "palette tint from the theme");
      renderBoardPreviewCanvas({ doc, holder: doc.createElement("div"), preview, item, root, dpr: 1, size: { w: 296, h: 160 } });
      assert.equal(reads, 1, "theme colours are read once, not per card");
      root.classList.add("pxd-theme-night");
      renderBoardPreviewCanvas({ doc, holder: doc.createElement("div"), preview, item, root, dpr: 1, size: { w: 296, h: 160 } });
      assert.equal(reads, 2, "a theme class change reads again");
      const plain = createDomStub().document;
      assert.equal(renderBoardPreviewCanvas({ doc: plain, holder: plain.createElement("div"), preview, item, root }), null, "no real context: null");
      assert.equal(renderBoardPreviewCanvas({ doc, holder: doc.createElement("div"), preview: { empty: true, rects: [], edges: [] }, item, root }), null, "empty: null");
    } finally {
      view.getComputedStyle = prev;
      clearPreviewThemeCache();
    }
  } finally {
    restore();
  }
});

// A failed assert.equal on a stub node inspects the whole tree; compare booleans.
const attached = (node) => Boolean(node?.parentElement);

test("big board at detail: a mounted board card out of the attach rect leaves the DOM; far sections detach too", () => {
  const SECTION = blk("secFar001", "Far section", { ":type": "section", ":x": 30000, ":y": 30000, ":w": 400, ":h": 300 }, 1);
  const realNow = performance.now;
  let clock = 1000;
  performance.now = () => clock;
  const h = harness({ children: [NESTED, SECTION, ...fillers(410)] });
  try {
    assert.equal(h.r.isVirtual(), true);
    h.show(VIEW);
    assert.ok(h.r.mountedUids().includes("nbCard001"), "the board card body is mounted in view");
    assert.equal(attached(h.shell("nbCard001")), true, "attached in view");
    assert.equal(attached(h.shell("secFar001")), false, "a far section is not in the DOM at detail");
    h.show({ x: 20000, y: 20000, w: 1200, h: 900 });
    assert.ok(h.r.mountedUids().includes("nbCard001"), "the body is still in its unmount grace");
    assert.equal(attached(h.shell("nbCard001")), false, "the board card left the DOM though its body is still mounted");
    h.show({ x: 29900, y: 29900, w: 1200, h: 900 });
    assert.equal(attached(h.shell("secFar001")), true, "the section attaches when it comes into view");
    h.show({ x: 20000, y: 20000, w: 1200, h: 900 });
    clock += 20000;
    h.flushLater();
    assert.equal(h.r.mountedUids().includes("secFar001"), false, "its title unmounts after the grace");
    assert.equal(attached(h.shell("secFar001")), false, "and the far section leaves the DOM like a card");
  } finally {
    performance.now = realNow;
    h.done();
  }
});

test("big board at map zoom keeps sections attached; small boards keep sections attached at detail", () => {
  const SECTION = blk("secFar001", "Far section", { ":type": "section", ":x": 30000, ":y": 30000, ":w": 400, ":h": 300 }, 1);
  const big = harness({ children: [NESTED, SECTION, ...fillers(410)] });
  try {
    big.show(VIEW, "map", 0.3);
    big.r.ensureShell?.("secFar001");
    big.show(VIEW, "map", 0.3);
    assert.equal(attached(big.shell("secFar001")), true, "map tier: sections stay in the DOM");
  } finally {
    big.done();
  }
  const small = harness({ children: [NESTED, SECTION] });
  try {
    small.show(VIEW);
    assert.equal(small.r.isVirtual(), false);
    assert.equal(attached(small.shell("secFar001")), true, "small board: every shell stays");
  } finally {
    small.done();
  }
});
