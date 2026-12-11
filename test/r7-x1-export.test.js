// R7 X1: picture exports carry the board's tone and grid (X1-a), draw arrows under cards and show a mind node's block
// ref text (X1-b). Boards are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { dotGrid, gridBackground } from "../src/model/geometry.js";
import { CROSS_MARK, backdropSvg, boardToSvg, parseCssColor, resolveBlockRefs, sliceBoard } from "../src/model/export.js";
import { mountBoardView } from "../src/view/board-view.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, order, string, plexus, extra = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ...(plexus ? { ":block/props": { ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } } : {}),
  ...extra,
});

// A card at (24, 48), a section with a card inside, an arrow from the outside card into the section with a label.
function board() {
  return buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("cardA", 0, "Outside card", { x: 24, y: 48, w: 200, h: 100 }),
      blk("sect1", 1, "Shelf", { type: "section", x: 400, y: 0, w: 400, h: 300, color: "green" }, {
        ":block/children": [blk("cardB", 0, "Inside card", { x: 40, y: 80, w: 200, h: 100 })],
      }),
      blk("cont", 2, "Connections", { type: "edges" }, {
        ":block/children": [blk("e1", 0, "((cardA)) → why → ((cardB))", { type: "edge", from: "cardA", to: "cardB", label: "why" })],
      }),
    ],
  });
}

const LIGHT = { surface: "rgb(255, 255, 255)", dot: "rgba(95, 107, 124, 0.28)", major: "rgb(139, 152, 165)" };
const DARK = { surface: "rgb(30, 42, 53)", dot: "rgba(167, 182, 194, 0.22)", major: "rgb(92, 112, 128)" };
const viewBoxOf = (svg) => /viewBox="([^"]+)"/.exec(svg)[1].split(" ").map(Number);
const count = (s, re) => (s.match(re) || []).length;

test("parseCssColor reads what browsers compute: hex, rgb(), rgba(), the space syntax, color(srgb), transparent", () => {
  assert.deepEqual(parseCssColor("#fff"), { hex: "#ffffff", a: 1 });
  assert.deepEqual(parseCssColor("#1E2A35"), { hex: "#1e2a35", a: 1 });
  assert.deepEqual(parseCssColor("rgba(95, 107, 124, 0.28)"), { hex: "#5f6b7c", a: 0.28 });
  assert.deepEqual(parseCssColor("rgb(95 107 124 / 28%)"), { hex: "#5f6b7c", a: 0.28 });
  assert.deepEqual(parseCssColor("color(srgb 1 0.5 0)"), { hex: "#ff8000", a: 1 });
  assert.deepEqual(parseCssColor("color(srgb 0.2 0.4 0.6 / 0.5)"), { hex: "#336699", a: 0.5 });
  assert.equal(parseCssColor("transparent").a, 0);
  assert.equal(parseCssColor("rgba(0, 0, 0, 0)").a, 0);
  assert.equal(parseCssColor("var(--pxd-grid-dot)"), null);
  assert.equal(parseCssColor("color-mix(in srgb, red 9%, white)"), null);
  assert.equal(parseCssColor(""), null);
});

test("X1-a dots: one pattern under everything, light and dark colours, padding covered, dots where the screen draws them", () => {
  for (const [colors, ink, alpha] of [[LIGHT, "#5f6b7c", 0.28], [DARK, "#a7b6c2", 0.22]]) {
    const b = board();
    const svg = boardToSvg(b, worldRects(b), { padding: 48, background: { ...colors, pattern: "dots" }, dark: colors === DARK });
    assert.equal(count(svg, /<pattern /g), 1, "one pattern for the dots");
    assert.equal(count(svg, /<circle /g), 4, "a coarse dot and three fine dots in the tile, not one element per dot");
    const surface = parseCssColor(colors.surface).hex;
    const [vx, vy, vw, vh] = viewBoxOf(svg);
    assert.ok(svg.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${surface}"/>`), "the tone covers the whole picture, padding included");
    assert.ok(svg.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#pxd-bg-dots)"/>`), "the grid covers the whole picture");
    assert.ok(svg.includes(`fill="${ink}" fill-opacity="${alpha}"`), "the coarse dot in the screen colour");
    // Tone, then grid, then the first section: the canvas is under everything.
    const tone = svg.indexOf(`fill="${surface}"/>`);
    const grid = svg.indexOf('fill="url(#pxd-bg-dots)"');
    assert.ok(tone > 0 && tone < grid && grid < svg.indexOf("Shelf"));
  }
  // Alignment: on screen at 100 % with any camera, the coarse dot nearest a card's corner sits at the same board
  // point as in the picture. Card A's top-left is (24, 48).
  const b = board();
  const svg = boardToSvg(b, worldRects(b), { background: { ...LIGHT, pattern: "dots" } });
  const pat = /<pattern id="pxd-bg-dots" patternUnits="userSpaceOnUse" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)"/.exec(svg);
  const [px, py, size] = [Number(pat[1]), Number(pat[2]), Number(pat[3])];
  const first = /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(svg);
  const coarse = { x: px + Number(first[1]), y: py + Number(first[2]) };
  for (const vp of [{ x: 0, y: 0, zoom: 1 }, { x: 37, y: -5, zoom: 1 }, { x: -301.5, y: 77, zoom: 1 }]) {
    const g = dotGrid(vp);
    assert.equal(g.size, size);
    const screenCoarse = { x: g.x + g.size / 2, y: g.y + g.size / 2 };
    const mod = (v) => ((v % size) + size) % size;
    assert.equal(mod(screenCoarse.x - vp.x), mod(coarse.x), `x at camera ${vp.x}`);
    assert.equal(mod(screenCoarse.y - vp.y), mod(coarse.y), `y at camera ${vp.y}`);
  }
  // Card A's corner (24, 48) is half a pitch from the nearest coarse dot, on a fine dot, as on screen.
  assert.equal(((24 - coarse.x) % size + size) % size, size / 2);
  assert.equal(((48 - coarse.y) % size + size) % size, size / 2);
});

test("X1-a lines, the two-level grid, cross and plain: one pattern per level, on the screen's pitch and offset", () => {
  const b = board();
  const rects = worldRects(b);
  const lines = boardToSvg(b, rects, { background: { ...LIGHT, pattern: "lines" } });
  const g = gridBackground({ x: 0, y: 0, zoom: 1 }, "lines");
  assert.equal(count(lines, /<pattern /g), 1);
  assert.ok(lines.includes(`<pattern id="pxd-bg-lines" patternUnits="userSpaceOnUse" x="0" y="0" width="${g.size}" height="${g.size}">`));
  assert.ok(lines.includes('fill="#5f6b7c" fill-opacity="0.28"'));
  const grid = boardToSvg(b, rects, { background: { ...LIGHT, pattern: "grid" } });
  assert.equal(count(grid, /<pattern /g), 2, "minor and major levels");
  assert.ok(grid.includes(`id="pxd-bg-major" patternUnits="userSpaceOnUse" x="0" y="0" width="${g.major}"`));
  assert.ok(grid.includes('fill="#8b98a5" fill-opacity="0.55"'), "major lines at the screen's 0.55");
  const cross = boardToSvg(b, rects, { background: { ...LIGHT, pattern: "cross" } });
  assert.ok(cross.includes(CROSS_MARK.d));
  // The mark is the one the board's CSS draws.
  const css = readFileSync(new URL("../src/css/props.css", import.meta.url), "utf8");
  assert.ok(css.includes(CROSS_MARK.d.replace(/ /g, " ")) || css.includes(`d='${CROSS_MARK.d}'`), "cross mark matches props.css");
  const plain = boardToSvg(b, rects, { background: { surface: "rgb(242, 242, 240)", pattern: "plain", dot: LIGHT.dot } });
  assert.equal(count(plain, /<pattern /g), 0, "plain (and Flat grey) has no grid");
  assert.ok(plain.includes('fill="#f2f2f0"/>'));
  // The grid adds a few hundred bytes, not kilobytes.
  const bare = boardToSvg(b, rects, { background: { ...LIGHT, pattern: "plain" } });
  for (const [name, svg] of [["dots", boardToSvg(b, rects, { background: { ...LIGHT, pattern: "dots" } })], ["lines", lines], ["grid", grid], ["cross", cross]]) {
    assert.ok(svg.length - bare.length < 700, `${name} adds ${svg.length - bare.length} bytes`);
  }
});

test("X1-a Transparent draws no canvas; no background keeps the old plain theme colour; a toned label sits on the tone", () => {
  const b = board();
  const rects = worldRects(b);
  const transparent = boardToSvg(b, rects, { background: "transparent" });
  const [vx, vy, vw, vh] = viewBoxOf(transparent);
  assert.ok(!transparent.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}"`), "nothing covers the picture");
  assert.equal(count(transparent, /<pattern /g), 0);
  const old = boardToSvg(b, rects);
  assert.ok(old.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#ffffff"/>`));
  const toned = boardToSvg(b, rects, { background: { surface: "color(srgb 0.94 0.98 0.95)", pattern: "dots", dot: LIGHT.dot } });
  const tone = parseCssColor("color(srgb 0.94 0.98 0.95)").hex;
  assert.match(toned, new RegExp(`<rect [^>]*rx="4" fill="${tone}" stroke=`), "the arrow label is filled with the board's tone, as on screen");
  // A surface the view could not read falls back to the plain theme colour.
  const unread = boardToSvg(b, rects, { background: { surface: "", pattern: "dots", dot: LIGHT.dot } });
  assert.ok(unread.includes(`fill="#ffffff"/>`));
  assert.equal(backdropSvg({ surface: "transparent" }, { x: 0, y: 0, w: 1, h: 1 }), null);
});

test("X1-a a slice carries the tone and grid over its own bounds", () => {
  const b = board();
  const slice = sliceBoard(b, ["cardA"]);
  const svg = boardToSvg(slice, worldRects(b), { padding: 20, background: { ...LIGHT, pattern: "dots" } });
  const [vx, vy, vw, vh] = viewBoxOf(svg);
  assert.deepEqual([vx, vy, vw, vh], [4, 28, 240, 140]);
  assert.ok(svg.includes(`<rect x="4" y="28" width="240" height="140" fill="url(#pxd-bg-dots)"/>`));
  assert.ok(!svg.includes("Inside card"));
});

test("X1-b arrows and their labels draw under cards and over sections, as on screen", () => {
  const b = board();
  const svg = boardToSvg(b, worldRects(b), { background: { ...LIGHT, pattern: "dots" } });
  const section = svg.indexOf(">Shelf<");
  const arrow = svg.search(/<path d="M[^"]*" fill="none" stroke="#6b7a8a"/);
  const label = svg.indexOf(">why<");
  const outside = svg.indexOf(">Outside card<");
  const inside = svg.indexOf(">Inside card<");
  assert.ok(section > 0 && arrow > 0 && label > 0 && outside > 0 && inside > 0);
  assert.ok(section < arrow, "the section is under the arrow");
  assert.ok(arrow < label, "the label is over its arrow");
  assert.ok(label < outside && label < inside, "both cards, the one in the section too, are over the arrow and its label");
});

test("X1-b a mind map node that holds a block ref shows the referenced text", () => {
  const b = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("mm", 0, "Plan", { x: 0, y: 0, mind: {} }, {
        ":block/children": [
          blk("k1", 0, "((refUid001))", null),
          blk("k2", 1, "see ((refUid002)) and [alias](((refUid001)))", null),
        ],
      }),
    ],
  });
  const strings = { refUid001: "Water the plants", refUid002: "**Buy** soil ((refUid003))", refUid003: "today" };
  const svg = boardToSvg(b, worldRects(b), { blockText: (uid) => strings[uid] ?? null });
  assert.ok(svg.includes("Water the plants"), "a node that is only a ref shows the referenced block");
  const words = svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.ok(words.includes("see Buy soil today and alias"), "refs inside text resolve two deep, markup goes, an alias keeps its label");
  assert.ok(!svg.includes("(("), "no raw ref left");
  assert.equal(resolveBlockRefs("((x1)) ((nope))", (u) => (u === "x1" ? "one" : null)), "one ((nope))");
});

// ------------------------------------------------------------------ the view: every picture path

function mountExport({ rootPlexus = {}, settings = {}, computed = {}, picture = false, extra = [], blocks = {} } = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const pulled = {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/props": { ":plexus": { ":v": 2, ...rootPlexus } },
    ":block/children": [
      { ":block/uid": "cardA", ":block/string": "Outside card", ":block/order": 0, ":block/props": { ":plexus": { ":x": 24, ":y": 48, ":w": 200, ":h": 100 } }, ":block/children": [] },
      { ":block/uid": "cardB", ":block/string": "Second card", ":block/order": 1, ":block/props": { ":plexus": { ":x": 400, ":y": 48, ":w": 200, ":h": 100 } }, ":block/children": [] },
      ...extra,
      ...(picture ? [{ ":block/uid": "pict0001", ":block/string": "![Made up](https://example.invalid/old.png)", ":block/order": 2, ":block/props": { ":plexus": { ":type": "picture", ":at": "2026-01-01T00:00:00.000Z" } }, ":block/children": [] }] : []),
    ],
  };
  const b = buildBoard(pulled);
  const handlers = new Map();
  const session = {
    uid: b.uid, board: b, rects: worldRects(b), links: [], coveredEdges: new Set(),
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
    keepPicture: async () => true,
  };
  // The browser's computed style: the root's painted colour follows its tone class (or an inline colour), the grid
  // token is a plain colour.
  stub.window.getComputedStyle = (el) => ({
    getPropertyValue(name) {
      if (name === "background-color") {
        if (el?.style?.backgroundColor) return el.style.backgroundColor;
        const cls = String(el?.className || "");
        if (cls.includes("pxd-look--flat")) return "rgb(242, 242, 240)";
        const tone = /pxd-bg-(\w+)/.exec(cls)?.[1];
        return computed[tone] || computed.surface || "rgb(255, 255, 255)";
      }
      if (name === "--pxd-grid-dot") return computed.dot || "rgba(95, 107, 124, 0.28)";
      if (name === "color") return computed.major || "rgb(139, 152, 165)";
      return "";
    },
  });
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {}, unmount() {},
    blockString: (uid) => blocks[uid] ?? null,
    uploadFile: async () => "https://example.invalid/picture.png",
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: (k) => settings[k] }, version: "1.0.0" });
  stub.flushFrames();
  const restore = () => {
    try { view.dispose(); } finally {
      globalThis.performance.now = realNow;
      resetSharedBgBudget();
      restoreDom();
    }
  };
  return { stub, view, root: view.root, restore };
}

// The PNG paths hand the SVG text to a Blob for the <img>; catch it there.
function catchRasterSvg() {
  const seen = [];
  const realUrl = URL.createObjectURL;
  const realImage = globalThis.Image;
  URL.createObjectURL = (blob) => { seen.push(blob); return "blob:x1"; };
  globalThis.Image = class { set src(v) { this._src = v; queueMicrotask(() => this.onerror?.()); } };
  const restore = () => { URL.createObjectURL = realUrl; globalThis.Image = realImage; };
  const texts = async () => Promise.all(seen.filter((b) => b?.type === "image/svg+xml").map((b) => b.text()));
  return { restore, texts };
}

test("X1-a every picture path: SVG, Save PNG and Copy PNG (a slice) carry the board's own tone and pattern", async () => {
  const f = mountExport({ computed: { teal: "rgb(229, 243, 242)" }, rootPlexus: { ":bgColor": "teal", ":bg": "lines" } });
  const raster = catchRasterSvg();
  try {
    const svg = await f.view.exportSvg({ download: false });
    assert.ok(svg.includes('fill="#e5f3f2"/>'), "the board's own tone");
    assert.ok(svg.includes('id="pxd-bg-lines"'), "the board's own pattern");
    await f.view.exportPng();
    const svgs = await raster.texts();
    assert.equal(svgs.length, 1);
    assert.ok(svgs[0].includes('fill="#e5f3f2"/>') && svgs[0].includes('id="pxd-bg-lines"'), "Save PNG draws the same canvas");
    // Copy PNG from a card's menu: the slice of that card, on the same canvas.
    const shell = f.root.querySelector("[data-uid=cardA]");
    f.stub.dispatch(shell, "contextmenu", { button: 2, clientX: 60, clientY: 80 });
    const row = f.root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === "copy-png");
    assert.ok(row, "the card menu offers Copy as PNG");
    row.click();
    const until = Date.now() + 3000;
    while ((await raster.texts()).length < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    const copied = (await raster.texts())[1];
    assert.ok(copied, "Copy PNG drew an SVG");
    assert.ok(copied.includes('fill="#e5f3f2"/>') && copied.includes('id="pxd-bg-lines"'), "the slice carries the tone and grid");
    assert.ok(copied.includes("Outside card") && !copied.includes("Second card"), "only the selected card");
  } finally { raster.restore(); f.restore(); }
});

test("X1-a the view follows the default tone, Flat grey and the Transparent setting", async () => {
  const toned = mountExport({ settings: { "board-tone": "blue", grid: "grid" }, computed: { blue: "rgb(232, 239, 253)" } });
  try {
    const svg = await toned.view.exportSvg({ download: false });
    assert.ok(svg.includes('fill="#e8effd"/>'), "the default tone");
    assert.ok(svg.includes('id="pxd-bg-lines"') && svg.includes('id="pxd-bg-major"'), "the default two-level grid");
  } finally { toned.restore(); }
  const flat = mountExport({ settings: { "look-canvas": "flat-grey" } });
  try {
    const svg = await flat.view.exportSvg({ download: false });
    assert.ok(svg.includes('fill="#f2f2f0"/>'), "Flat grey's grey");
    assert.equal(count(svg, /<pattern /g), 0, "and no grid");
  } finally { flat.restore(); }
  const clear = mountExport({ settings: { "export-background": "transparent" } });
  const raster = catchRasterSvg();
  try {
    const svg = await clear.view.exportSvg({ download: false });
    assert.equal(count(svg, /<pattern /g), 0);
    assert.ok(!svg.includes('fill="#ffffff"/>'), "no canvas rect");
    await clear.view.exportPng();
    const [png] = await raster.texts();
    assert.equal(count(png, /<pattern /g), 0);
    assert.ok(!png.includes('fill="#ffffff"/>'), "the PNG path honours Transparent too");
  } finally { raster.restore(); clear.restore(); }
});

test("X1-a the static picture keeps its plain light canvas", async () => {
  const f = mountExport({ computed: { teal: "rgb(229, 243, 242)" }, rootPlexus: { ":bgColor": "teal", ":bg": "lines" }, picture: true });
  const raster = catchRasterSvg();
  try {
    await f.view.refreshPicture();
    const svgs = await raster.texts();
    assert.equal(svgs.length, 1, "the static picture path drew one SVG");
    assert.equal(count(svgs[0], /<pattern /g), 0);
    assert.ok(svgs[0].includes('fill="#ffffff"/>'));
    assert.ok(!svgs[0].includes("#e5f3f2"));
  } finally { raster.restore(); f.restore(); }
});

// R8 X1-b: two decisions pinned (no behaviour change). Transparent stays truly transparent even on a board with its own
// tone and grid; the static picture stays plain and light even while the board shows dark, because it stands in for
// the board in Roam clients without Plexus Diagram and Roam syncs the file to every device.
test("R8 X1-b Transparent draws no tone and no grid even when the board has its own tone and pattern", async () => {
  const f = mountExport({ settings: { "export-background": "transparent" }, computed: { teal: "rgb(229, 243, 242)" }, rootPlexus: { ":bgColor": "teal", ":bg": "lines" } });
  const raster = catchRasterSvg();
  try {
    const svg = await f.view.exportSvg({ download: false });
    const [vx, vy, vw, vh] = viewBoxOf(svg);
    assert.ok(!svg.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}"`), "no canvas rect over the picture");
    assert.equal(count(svg, /<pattern /g), 0, "no grid");
    assert.ok(!svg.includes("#e5f3f2"), "not the board's own tone");
    assert.ok(svg.includes("Outside card"), "the cards are still drawn");
    await f.view.exportPng();
    const [png] = await raster.texts();
    assert.equal(count(png, /<pattern /g), 0);
    assert.ok(!png.includes("#e5f3f2") && !png.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}"`), "Save PNG is transparent too");
  } finally { raster.restore(); f.restore(); }
});

test("R8 X1-b the static picture stays plain and light while the board shows dark", async () => {
  const f = mountExport({ computed: { surface: "rgb(30, 42, 53)", teal: "rgb(31, 58, 58)" }, rootPlexus: { ":bgColor": "teal", ":bg": "lines" }, picture: true });
  const raster = catchRasterSvg();
  try {
    f.root.classList.add("pxd-root--dark");
    const shown = await f.view.exportSvg({ download: false });
    assert.ok(shown.includes("#26333f"), "the export as you see it is dark (dark card colour)");
    await f.view.refreshPicture();
    const svgs = await raster.texts();
    assert.equal(svgs.length, 1, "the static picture path drew one SVG");
    const pic = svgs[0];
    const [vx, vy, vw, vh] = viewBoxOf(pic);
    assert.ok(pic.includes(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#ffffff"/>`), "a plain white canvas");
    assert.equal(count(pic, /<pattern /g), 0, "no grid");
    assert.ok(!pic.includes("#1f3a3a") && !pic.includes("#1e2a35") && !pic.includes("#26333f"), "no dark tone, no dark theme colours");
  } finally { raster.restore(); f.restore(); }
});

// X2-3: sections export as the screen paints them (.pxd-section: no colour, no fill; dark palette fills are transparent).
function sectionBoard() {
  return buildBoard({
    ":block/uid": "board0002",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("sPlain", 0, "Plain shelf", { type: "section", x: 0, y: 0, w: 300, h: 200 }),
      blk("sGreen", 1, "Green shelf", { type: "section", x: 400, y: 0, w: 310, h: 200, color: "green" }),
      blk("sHex", 2, "Own colour shelf", { type: "section", x: 800, y: 0, w: 320, h: 200, color: "#123456" }),
      blk("sArea", 3, "Filled shelf", { type: "section", x: 1200, y: 0, w: 330, h: 200, areaFill: "teal" }),
    ],
  });
}
const sectionRectOf = (svg, w) => new RegExp(`<rect [^>]*width="${w}" height="200"[^>]*/>`).exec(svg)?.[0] || "";
const attrOf = (tag, name) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

test("X2-3 an uncoloured section exports with no fill and the strong border, light and dark, as on screen", () => {
  const b = sectionBoard();
  const cases = [
    // [dark, width, fill, stroke]
    [false, 300, "none", "#8b98a5"], [true, 300, "none", "#6b7f91"],
    [false, 310, "#f0fdf4", "#16a34a"], [true, 310, "none", "#4ade80"],
    [false, 320, "none", "#123456"], [true, 320, "none", "#123456"],
    [false, 330, "#f0fdfa", "#8b98a5"],
  ];
  for (const [dark, w, fill, stroke] of cases) {
    const svg = boardToSvg(b, worldRects(b), { dark });
    const rect = sectionRectOf(svg, w);
    assert.ok(rect, `section ${w} drawn`);
    assert.equal(attrOf(rect, "fill"), fill, `fill of ${w} (${dark ? "dark" : "light"})`);
    assert.equal(attrOf(rect, "fill-opacity"), null, `no fill-opacity on ${w}`);
    assert.equal(attrOf(rect, "stroke"), stroke, `stroke of ${w} (${dark ? "dark" : "light"})`);
  }
});

// X2-2: a card that is only a block ref exports the referenced block's first line, as its header shows on screen.
test("X2-2 a card whose title is only a block ref exports the text the card shows, not ((uid))", async () => {
  const b = buildBoard({
    ":block/uid": "board0003",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("refCard1", 0, "((refBed0001))", { x: 0, y: 0, w: 240, h: 100 }),
      blk("refCard2", 1, "((refGone01))", { x: 300, y: 0, w: 240, h: 100 }),
      blk("ownCard1", 2, "Plain title", { x: 600, y: 0, w: 240, h: 100 }),
    ],
  });
  const blocks = { refBed0001: "Raised bed by the fence\nsecond line" };
  const svg = boardToSvg(b, worldRects(b), { blockText: (u) => blocks[u] });
  assert.ok(svg.includes(">Raised bed by the fence</text>"), "the referenced block's first line");
  assert.ok(!svg.includes("((refBed0001))"), "no raw ref");
  assert.ok(!svg.includes("((refGone01))") && svg.includes(">Block reference</text>"), "an unknown ref reads as a block reference");
  assert.ok(svg.includes(">Plain title</text>"), "an own title is unchanged");
  // The view's export reads the host cache for it.
  const f = mountExport({
    extra: [{ ":block/uid": "refCard3", ":block/string": "((refSoil001))", ":block/order": 5, ":block/props": { ":plexus": { ":x": 24, ":y": 300, ":w": 200, ":h": 100 } }, ":block/children": [] }],
    blocks: { refSoil001: "Soil test kit" },
  });
  try {
    const out = await f.view.exportSvg({ download: false });
    assert.ok(out.includes(">Soil test kit</text>") && !out.includes("((refSoil001))"), "the view export shows the card's text");
  } finally { f.restore(); }
});
