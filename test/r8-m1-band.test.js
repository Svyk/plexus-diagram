// R8 M1-d: the card bar's hover bridge (.pxd-ctx::before/::after) lies only between the bar and its own card, on the
// side that faces the card and across the span where the two overlap, so it never covers the card next to it.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createChrome } from "../src/view/chrome.js";

function rig({ barW = 640, barH = 36 } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const chrome = createChrome({ doc, root, settings: {}, timers: { later: () => () => {}, frame: () => () => {} } });
  const ctx = chrome.ctx.el;
  const rect = (x, y, w, h) => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y });
  Object.defineProperty(ctx, "_rect", { configurable: true, get: () => rect(0, 0, barW, barH) });
  const show = (anchor) => chrome.ctx.show("card", { kind: "note" }, () => anchor);
  const px = (name) => parseFloat(ctx.style[name]);
  const bridge = () => {
    const left = px("left");
    const x = px("--pxd-ctx-bridge-x");
    const w = px("--pxd-ctx-bridge-w");
    return { left: left + x, right: left + x + w, w, below: ctx.classList.contains("pxd-ctx--below") };
  };
  return { stub, restore, chrome, ctx, show, bridge, px, done: () => { chrome.dispose(); restore(); } };
}

test("M1-d: a bar above its card bridges only across the card, not the cards beside it", () => {
  const t = rig();
  try {
    // A 280 px card at 1x with a neighbour 20 px to its right, tops level; the bar (640 px) is wider than both.
    const card = { x: 400, y: 400, w: 280, h: 160 };
    t.show({ kind: "items", rect: card, cards: [{ x: 700, y: 400, w: 280, h: 160 }] });
    const b = t.bridge();
    assert.equal(b.below, false, "bar above the card");
    assert.ok(b.w > 0, "a bridge toward the card");
    assert.ok(b.left >= card.x - 0.5 && b.right <= card.x + card.w + 0.5, `bridge ${b.left}..${b.right} within the card ${card.x}..${card.x + card.w}`);
    const barLeft = t.px("left");
    assert.equal(Math.round(b.left), Math.max(barLeft, card.x), "starts where bar and card start to overlap");
    assert.equal(Math.round(b.right), Math.min(barLeft + 640, card.x + card.w), "ends where they stop overlapping");
  } finally { t.done(); }
});

test("M1-d: a bar below its card (near the top edge) bridges upward, still only across the card", () => {
  const t = rig();
  try {
    const card = { x: 300, y: 20, w: 126, h: 90 };
    t.show({ kind: "items", rect: card, cards: [] });
    const b = t.bridge();
    assert.equal(b.below, true, "flipped below");
    assert.ok(b.w > 0 && b.left >= card.x - 0.5 && b.right <= card.x + card.w + 0.5, "across the card only (zoomed out: a narrow card)");
  } finally { t.done(); }
});

test("M1-d: a bar moved off its card (no overlap) has no bridge; the arrow bar keeps its full bridge", () => {
  const t = rig({ barW: 200 });
  try {
    // The bar is clamped at the right edge of the 1400 px board while the card sits past it.
    t.show({ kind: "items", rect: { x: 1500, y: 400, w: 280, h: 160 }, cards: [] });
    assert.equal(t.bridge().w, 0, "no overlap: no bridge");
    t.chrome.ctx.show("edge", { kind: "edge" }, () => ({ kind: "edge", rect: { x: 600, y: 400, w: 10, h: 10 }, cards: [] }));
    const x = t.px("--pxd-ctx-bridge-x");
    const w = t.px("--pxd-ctx-bridge-w");
    assert.equal(x, -8);
    assert.equal(w, 200 + 16);
  } finally { t.done(); }
});

test("M1-d: the stylesheet draws a card bar's bridge on the side facing its card only, at the span set in placement", () => {
  const css = readFileSync(new URL("../src/css/ctx-toolbar.css", import.meta.url), "utf8");
  assert.match(css, /left:\s*var\(--pxd-ctx-bridge-x/, "bridge left from placement");
  assert.match(css, /width:\s*var\(--pxd-ctx-bridge-w/, "bridge width from placement");
  assert.doesNotMatch(css, /\.pxd-ctx::before,\s*\.pxd-root \.pxd-ctx::after\s*\{[^}]*right:\s*-8px/, "no fixed full-width band");
  // Above its card: no band above the bar. Below its card: no band below the bar.
  assert.match(css, /\.pxd-ctx:not\(\[data-kind="edge"\]\)::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.pxd-ctx\.pxd-ctx--below:not\(\[data-kind="edge"\]\)::before\s*\{[^}]*display:\s*block/);
  assert.match(css, /\.pxd-ctx\.pxd-ctx--below:not\(\[data-kind="edge"\]\)::after\s*\{[^}]*display:\s*none/);
});
