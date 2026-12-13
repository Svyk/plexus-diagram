import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { chooseBesideRoom, leftDockClearance, legendTopForToolbar } from "../src/view/avoid.js";
import { createChrome } from "../src/view/chrome.js";
import { clampMenuBox, createMenu } from "../src/view/menu.js";
import { shapeSvg } from "../src/model/plexus-shape-svg.js";
import { renderShapeCard } from "../src/view/shape-card.js";
import { formatSectionHeading, syncDayListSections } from "../src/view/library-calendar.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };

function rect(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

test("R10 polish 1: leftDockClearance and chooseBesideRoom keep card toolbar off the left dock and neighbour cards", () => {
  const rootRect = rect(100, 50, 900, 600);
  const leftDock = rect(108, 120, 48, 360);
  const bottomDock = rect(260, 590, 380, 44);
  assert.equal(leftDockClearance(leftDock, rootRect, { margin: 8 }), 64);
  assert.equal(leftDockClearance(bottomDock, rootRect, { margin: 8 }), 8);

  const beside = chooseBesideRoom({
    anchor: { x: 80, y: 64, w: 200, h: 120 },
    leftLimit: 64,
    rightLimit: 840,
    gap: 24,
    margin: 8,
    minWidth: 140,
  });
  assert.equal(beside.side, "right");
  assert.ok(beside.room >= 500);
});

test("R10 polish 1: createChrome card toolbar avoids left tool rail (.pxd-dock) and compacts beside card instead of covering neighbour below", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);

  const root = stub.document.createElement("div");
  root.className = "pxd-root pxd-root--docked pxd-root--dock-left";
  root.getBoundingClientRect = () => rect(0, 0, 760, 520);
  stub.document.body.append(root);

  const chrome = createChrome({ doc: stub.document, root, version: "3.60.0", settings: {}, timers, on: {} });
  const tb = root.querySelector(".pxd-toolbar");
  const dock = root.querySelector(".pxd-dock");
  const dockBar = root.querySelector(".pxd-dock__bar");
  const rail = root.querySelector(".pxd-rail");
  tb.getBoundingClientRect = () => rect(8, 8, 680, 40);
  dock.getBoundingClientRect = () => rect(8, 96, 48, 320);
  dockBar.getBoundingClientRect = () => rect(8, 96, 48, 320);
  rail.getBoundingClientRect = () => rect(712, 8, 40, 300);

  // Card near top-left edge with another card directly below it.
  const card = { x: 72, y: 62, w: 200, h: 110 };
  const belowCard = { x: 72, y: 186, w: 220, h: 130 };

  // Give the ctx bar wide initial width (460px) that shrinks when tools overflow via fitCtxRow.
  const ctxEl = chrome.ctx.el;
  Object.defineProperty(ctxEl, "offsetWidth", {
    configurable: true,
    get() {
      const row = ctxEl.querySelector(".pxd-ctx__row");
      if (!row) return 320;
      const visible = [...row.children].filter((c) => c.style?.display !== "none");
      return Math.max(120, visible.length * 36 + 16);
    },
  });
  Object.defineProperty(ctxEl, "offsetHeight", { configurable: true, get: () => 36 });

  chrome.ctx.show("card", { color: null, collapsed: false, pinned: false }, () => ({
    kind: "card",
    rect: card,
    cards: [belowCard],
  }));
  // Seed child widths so fitCtxRow can compact when needed, then reposition.
  const row = ctxEl.querySelector(".pxd-ctx__row");
  for (const kid of row?.children || []) {
    Object.defineProperty(kid, "offsetWidth", { configurable: true, get: () => 32 });
  }
  chrome.ctx.reposition();

  const left = Number.parseFloat(ctxEl.style.left);
  const top = Number.parseFloat(ctxEl.style.top);
  const w = ctxEl.offsetWidth;
  const h = ctxEl.offsetHeight;

  // Must stay strictly clear of the left tool rail (right edge = 56).
  assert.ok(left >= 64, `toolbar left=${left} must clear left dock right=56 + margin`);
  // Must not cover its own card.
  const hitsOwn = left < card.x + card.w && card.x < left + w && top < card.y + card.h && card.y < top + h;
  assert.equal(hitsOwn, false, `toolbar (${left},${top},${w}x${h}) must not cover own card`);
  // Must not cover the neighbour card below it.
  const hitsBelow = left < belowCard.x + belowCard.w && belowCard.x < left + w && top < belowCard.y + belowCard.h && belowCard.y < top + h;
  assert.equal(hitsBelow, false, `toolbar (${left},${top},${w}x${h}) must not cover card below`);
});

test("R10 polish 2: legendTopForToolbar clears wrapped two-row board toolbars and CSS wires --pxd-legend-top", () => {
  assert.equal(legendTopForToolbar(0), 56);
  assert.equal(legendTopForToolbar(36), 56);
  assert.equal(legendTopForToolbar(84), 100);
  assert.ok(legendTopForToolbar(92) >= 108);

  const chromeCss = readFileSync(new URL("../src/css/chrome.css", import.meta.url), "utf8");
  assert.match(chromeCss, /\.pxd-root\s+\.pxd-legend\.pxd-chrome\s*\{[^}]*top:\s*var\(--pxd-legend-top,\s*56px\)/);
});

test("R10 polish 3: clampMenuBox and createMenu clamp inside board height without overflowing bottom edge", (t) => {
  // Fits in board (h=420, board=500): shifts upward, does not enable scrolling.
  const fits = clampMenuBox({ x: 500, y: 120, w: 210, h: 420, viewport: { left: 0, top: 0, right: 800, bottom: 500 } });
  assert.equal(fits.scroll, false);
  assert.equal(fits.maxHeight, null);
  assert.ok(fits.top + fits.height <= 496, `menu bottom ${fits.top + fits.height} must stay within 496`);

  // Genuinely taller than board (h=700, board=500): enables scroll and neat maxHeight.
  const tall = clampMenuBox({ x: 500, y: 60, w: 210, h: 700, viewport: { left: 0, top: 0, right: 800, bottom: 500 } });
  assert.equal(tall.scroll, true);
  assert.equal(tall.maxHeight, 492);
  assert.ok(tall.top >= 4 && tall.top + tall.height <= 496);

  // Full menu open near toolbar: must not hop past board bottom edge when toolbar is an obstacle.
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root.getBoundingClientRect = () => rect(0, 0, 800, 480);
  stub.document.body.append(root);
  const tb = stub.document.createElement("div");
  tb.className = "pxd-toolbar";
  tb.getBoundingClientRect = () => rect(8, 8, 720, 44);
  root.append(tb);

  const menu = createMenu({ doc: stub.document, root, timers: {} });
  const items = Array.from({ length: 16 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }));
  menu.open({ x: 520, y: 52, items });
  const top = Number.parseFloat(menu.el.style.top);
  const h = items.length * 28; // 448px, fits inside 480 - 8 = 472px!
  assert.ok(top + h <= 476, `menu bottom ${top + h} must not run past board bottom 480`);
  assert.equal(menu.el.classList.contains("pxd-menu--scroll"), false, "menu that fits in board should shift up instead of scrolling");
  menu.dispose();
});

test("R10 polish 4: unframed shape cards have transparent SVG and card background while keeping selection border", (t) => {
  const elems = [{ type: "rectangle", x: 0, y: 0, width: 80, height: 40, strokeColor: "#111111" }];
  const transparentSvg = shapeSvg(elems);
  assert.ok(transparentSvg);
  // Only the shape's own rect should exist; no cream background rect.
  assert.equal((transparentSvg.match(/<rect\b/g) || []).length, 1);
  assert.doesNotMatch(transparentSvg, /#fbfaf7/i);

  const withBg = shapeSvg(elems, { background: "#fbfaf7" });
  assert.equal((withBg.match(/<rect\b/g) || []).length, 2);

  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const host = stub.document.createElement("div");
  renderShapeCard(stub.document, host, { name: "Box" }, {
    tier: "detail",
    visible: true,
    look: "unframed",
    src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E",
  });
  assert.ok(host.classList.contains("pxd-shape-card--unframed"));
  assert.equal(host.dataset.look, "unframed");
  const img = host.querySelector("img.pxd-shape-card__img");
  assert.equal(img.style.background, "transparent");

  const css = readFileSync(new URL("../src/css/r9-shape-card.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-shape-card--unframed\s+\.pxd-shape-card__img\s*\{[^}]*background:\s*transparent/);
  assert.match(css, /\.pxd-item--unframed\.pxd-item--selected\s*\{[^}]*border-color:/);
});

test("R10 polish 5: library calendar section headings update visible/total counts under Not on this board", (t) => {
  assert.equal(formatSectionHeading("Created that day · 38", 38, 38, true), "Created that day · 38");
  assert.equal(formatSectionHeading("Created that day · 38", 35, 38, true), "Created that day · 35 of 38");
  assert.equal(formatSectionHeading("Created that day · 38", 35, 38, false), "Created that day · 38");
  assert.equal(formatSectionHeading("Daily page", 0, 1, true), "Daily page");

  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const list = stub.document.createElement("div");
  const sec = stub.document.createElement("div");
  sec.className = "pxd-lcal__sec pxd-lcal__sec--created";
  sec.textContent = "Created that day · 5";
  list.append(sec);
  const rows = [];
  for (let i = 0; i < 5; i += 1) {
    const r = stub.document.createElement("div");
    r.className = "pxd-panel__row--cell pxd-lcal__item";
    if (i < 2) r.style.display = "none";
    list.append(r);
    rows.push(r);
  }

  const res = syncDayListSections(list, { filtered: true });
  assert.equal(sec.textContent, "Created that day · 3 of 5");
  assert.equal(res.sections[0].visible, 3);
  assert.equal(res.sections[0].total, 5);

  // Turning off the filter restores the original unfiltered count.
  syncDayListSections(list, { filtered: false });
  assert.equal(sec.textContent, "Created that day · 5");
});
