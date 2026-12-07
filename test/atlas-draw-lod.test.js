import test from "node:test";
import assert from "node:assert/strict";

import { COLOR_FALLBACK, drawAtlas } from "../src/view/atlas-draw.js";
import { LOD_FEW_PX, LOD_TINT_PX, TILE_W, displayName, fitCamera, layoutAtlas } from "../src/model/atlas-layout.js";

const MINI = {
  count: 3, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [
    { x: 0.05, y: 0.05, w: 0.5, h: 0.6, type: "section", kind: "section", color: null, title: "Part" },
    { x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: "blue", title: "Card" },
    { x: 0.6, y: 0.5, w: 0.3, h: 0.3, type: "card", kind: "block", color: null, title: "Other" },
  ],
  edges: [],
};
const THEME = { font: "sans-serif", text: "#111111", muted: "#666666", card: "#ffffff", border: "#cccccc", surface: "#ffffff", colors: {} };

// A recording 2D context: fillText keeps the text, where it was drawn and its width in the current font.
function recorder() {
  const texts = [];
  const ctx = {
    font: "10px sans-serif", fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, textBaseline: "alphabetic",
    save() {}, restore() {}, setTransform() {}, clearRect() { texts.length = 0; }, fillRect() {}, strokeRect() {},
    beginPath() {}, rect() {}, roundRect() {}, fill() {}, stroke() {}, clip() {}, moveTo() {}, lineTo() {}, setLineDash() {},
    measureText(text) { return { width: String(text).length * ctx.px() * 0.55 }; },
    px() { return Number(/([\d.]+)px/.exec(ctx.font)?.[1]) || 10; },
    fillText(text, x, y) { const px = ctx.px(); texts.push({ text: String(text), x, y: y - px / 2, w: ctx.measureText(text).width, h: px }); },
  };
  return { ctx, texts };
}

// Nesting on both sides: daily region → year → month; pages region → page → board → board.
function entries() {
  const list = [];
  let n = 0;
  const add = (e) => list.push({ title: `Diagram ${n += 1}`, kind: "plexus", mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, root: null, ancestors: [], orderPath: [n], ...e });
  for (const [y, m] of [[2026, 12], [2026, 11], [2026, 9], [2025, 6], [2025, 3]]) {
    for (let d = 1; d <= 4; d += 1) {
      const day = `${y}-${String(m).padStart(2, "0")}-${String(d * 3).padStart(2, "0")}`;
      add({ uid: `d${y}${m}${d}`, day, pageUid: `${String(m).padStart(2, "0")}-${String(d * 3).padStart(2, "0")}-${y}`, pageTitle: day });
    }
  }
  // Small top-level pages: page containers at the root (rule 2), so nested boards stay in the root's layout.
  for (const ns of ["Garden", "Kitchen", "Workshop"]) {
    for (const leaf of ["North", "South", "East"]) {
      const pageUid = `p${ns}${leaf}`;
      const pageTitle = `${ns} ${leaf}`;
      const host = `b${ns}${leaf}`;
      add({ uid: host, pageUid, pageTitle, title: `Board ${ns} ${leaf}` });
      for (let k = 0; k < 3; k += 1) add({ uid: `${host}k${k}`, pageUid, pageTitle, parent: host, root: host, ancestors: [host], orderPath: [0, k] });
    }
  }
  return list;
}

function frame(zoom, { list = entries(), size = { w: 1400, h: 900 } } = {}) {
  const layout = layoutAtlas(list, { aspect: size.w / size.h });
  const byUid = new Map(list.map((e) => [e.uid, e]));
  const cam = zoom === "fit" ? fitCamera(layout.bounds, size, { top: 48, margin: 24, maxZoom: 1 }) : { tx: 10, ty: 10, zoom };
  const { ctx, texts } = recorder();
  const out = drawAtlas(ctx, {
    size, dpr: 1, cam, layout, entryOf: (uid) => byUid.get(uid) || null, nameOf: (uid) => displayName(byUid.get(uid) || {}),
    theme: THEME, colors: COLOR_FALLBACK, focusId: null, markId: null, hoverId: null, hoverPart: null, matches: null, now: () => 0,
  });
  return { layout, out, texts, cam, list };
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

for (const zoom of [0.2, 0.35]) {
  test(`D6a: at zoom ${zoom} no two container names overlap and no name covers a tile`, () => {
    const { layout, out, texts, cam } = frame(zoom);
    const tiles = layout.nodes.filter((n) => n.type === "tile").map((n) => ({ x: n.rect.x * cam.zoom + cam.tx, y: n.rect.y * cam.zoom + cam.ty, w: n.rect.w * cam.zoom, h: n.rect.h * cam.zoom }));
    // Container names use an 11 px floor; tile captions at these zooms are 9 px.
    assert.ok(13 * zoom < 11);
    const labels = texts.filter((t) => t.h >= 11);
    assert.ok(layout.nodes.some((n) => n.type === "container" && n.role === "board"), "nested boards are in the layout");
    assert.ok(labels.length > 0, "some names are drawn");
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) assert.ok(!overlaps(labels[i], labels[j]), `"${labels[i].text}" over "${labels[j].text}"`);
      for (const tile of tiles) assert.ok(!overlaps(labels[i], tile), `"${labels[i].text}" covers a tile`);
    }
    // Every container on screen whose name was left out is named by the tip.
    for (const id of out.omitted) assert.ok(out.clipped.get(id), id);
    const drawn = new Set(labels.map((l) => l.text));
    assert.ok(drawn.has("Daily") || drawn.has("Pages") || out.omitted.has("region:daily"), "regions are considered first");
  });
}

test("D6a: an outer name wins over the names inside it", () => {
  const { out } = frame(0.2);
  const regions = [...out.omitted].filter((id) => id.startsWith("region:"));
  const inner = [...out.omitted].filter((id) => !id.startsWith("region:"));
  assert.ok(inner.length >= regions.length, "inner names give way first");
});

test("D6b: at the few level the caption and the thumbnail do not overlap; the caption goes first when space is short", () => {
  for (const tilePx of [75, 90, 105]) {
    const { out } = frame(tilePx / TILE_W);
    assert.ok(out.captions.length > 0, `${tilePx} px: captions drawn`);
    assert.equal(out.thumbRects.length, out.tileRects.length);
    for (const cap of out.captions) for (const th of out.thumbRects) assert.ok(!overlaps(cap, th), `${tilePx} px: caption over a thumbnail`);
  }
  const { out } = frame(60 / TILE_W);
  assert.equal(out.captions.length, 0, "under 72 px: no caption, the whole thumbnail");
  assert.ok(out.thumbs > 0);
});

test("D6c: a 41 px tile draws shapes, not a tint", () => {
  assert.ok(LOD_TINT_PX <= 30 && LOD_TINT_PX >= 28, `LOD_TINT_PX ${LOD_TINT_PX}`);
  const { out } = frame(41 / TILE_W);
  assert.ok(out.thumbs > 0, "thumbnails drawn");
  assert.ok(41 < LOD_FEW_PX);
});

test("D6c: fit-all over ~150 diagrams draws shapes and a frame stays under 8 ms at p95", () => {
  const list = [];
  for (let i = 0; i < 150; i += 1) {
    const page = i % 40;
    list.push({ uid: `t${i}`, title: `Diagram ${i}`, kind: "plexus", mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, root: null, ancestors: [], orderPath: [i], pageUid: `pg${page}`, pageTitle: `Topic ${page}` });
  }
  const first = frame("fit", { list });
  const tileW = TILE_W * first.cam.zoom;
  assert.ok(tileW >= LOD_TINT_PX, `fit-all tile ${tileW.toFixed(1)} px is drawn with shapes`);
  assert.ok(first.out.thumbs > 0);
  const times = [];
  for (let run = 0; run < 40; run += 1) {
    const t0 = performance.now();
    frame("fit", { list });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95) - 1];
  assert.ok(p95 < 8, `p95 ${p95.toFixed(2)} ms`);
});
