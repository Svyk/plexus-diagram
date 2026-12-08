// L4-fix item 4: a card's context toolbar must stay near the selected card instead of jumping across an unrelated
// neighbour (check 8: page card top y607, toolbar jumped 386 px up to y221 above the image card).
import assert from "node:assert/strict";
import test from "node:test";

import { placeBarClear } from "../src/model/card-face.js";
import { createChrome } from "../src/view/chrome.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const PORT_X = 14;
const PORT_Y = 20;
const around = (c) => ({ left: c.x - PORT_X, top: c.y - PORT_Y, right: c.x + c.w + PORT_X, bottom: c.y + c.h + PORT_Y });
const box = (p) => ({ left: p.left, top: p.top, right: p.left + p.w, bottom: p.top + p.h });
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const rectBox = (r) => ({ left: r.x, top: r.y, right: r.x + r.w, bottom: r.y + r.h });

test("L4-4: placeBarClear does not teleport a card toolbar above a distant neighbour card (c8-pg-above repro)", () => {
  // Exact layout from R8 Media (c8-pg-above.png) in root-relative coordinates:
  // Page card near bottom-left, left tool dock on the left, sunflower image card above, table card to the right.
  const anchor = { x: 70, y: 517, w: 260, h: 260 };
  const imgCard = { x: 70, y: 170, w: 260, h: 240 };
  const tableCard = { x: 390, y: 445, w: 280, h: 200 };
  const leftDock = { left: 8, top: 190, right: 52, bottom: 580 };
  const topBar = { left: 0, top: 0, right: 1240, bottom: 48 };
  const bounds = { left: 8, top: 56, right: 1200, bottom: 802 };

  const placed = placeBarClear(
    { w: 610, h: 36 },
    {
      anchor,
      soft: [around(imgCard), around(tableCard)],
      hard: [leftDock, topBar],
      gap: 16,
      gapBelow: 28,
      margin: 8,
      bounds,
    },
  );

  const spot = box(placed);
  assert.equal(overlaps(spot, rectBox(anchor)), false, "toolbar must not cover the selected card");
  assert.equal(overlaps(spot, leftDock), false, "toolbar must not cover the left tool dock");
  assert.equal(overlaps(spot, topBar), false, "toolbar must not cover the top bar");
  const verticalGap = anchor.y - spot.bottom;
  assert.ok(
    verticalGap >= 0 && verticalGap <= 120,
    `toolbar must stay near the selected card (top=${placed.top}, bottom=${spot.bottom}, card.y=${anchor.y}, gap=${verticalGap})`,
  );
});

test("L4-4: chrome ctx stays near the selected card with left dock and nearby cards (light and dark)", () => {
  for (const dark of [false, true]) {
    const stub = createDomStub({ width: 1280, height: 860 });
    const restore = stub.install();
    const doc = stub.document;
    try {
      if (dark) doc.body.classList.add("bp3-dark");
      const root = doc.createElement("div");
      root.className = "pxd-root pxd-root--dock-left";
      root._rect = { left: 0, top: 0, right: 1240, bottom: 810, width: 1240, height: 810, x: 0, y: 0 };
      doc.body.append(root);
      const chrome = createChrome({ doc, root, on: {}, timers: { later: () => () => {}, frame: () => () => {} } });
      const toolbar = root.querySelector(".pxd-toolbar");
      toolbar._rect = { left: 0, top: 0, right: 1240, bottom: 48, width: 1240, height: 48, x: 0, y: 0 };
      const dockBar = root.querySelector(".pxd-dock__bar");
      dockBar._rect = { left: 8, top: 190, right: 52, bottom: 580, width: 44, height: 390, x: 8, y: 190 };
      const ctx = root.querySelector(".pxd-ctx");
      ctx._rect = { left: 0, top: 0, right: 610, bottom: 36, width: 610, height: 36, x: 0, y: 0 };

      const pageCard = { x: 70, y: 517, w: 260, h: 260 };
      const imgCard = { x: 70, y: 170, w: 260, h: 240 };
      const tableCard = { x: 390, y: 445, w: 280, h: 200 };
      chrome.ctx.show("card", { kind: "page", refs: 2 }, () => ({
        kind: "items",
        rect: pageCard,
        cards: [imgCard, tableCard],
      }));

      const topPx = Number.parseFloat(ctx.style.top);
      const leftPx = Number.parseFloat(ctx.style.left);
      assert.ok(leftPx >= dockBar._rect.right + 8, `dark=${dark}: left ${leftPx} must clear left dock`);
      const gapToCard = pageCard.y - (topPx + 36);
      assert.ok(
        gapToCard >= 0 && gapToCard <= 120,
        `dark=${dark}: ctx top=${topPx} jumped too far from card y=${pageCard.y} (gap=${gapToCard})`,
      );
      chrome.dispose();
    } finally {
      restore();
    }
  }
});

test("L4-4: when multiple extra spots are within reach, placeBarClear picks the nearest clear one", () => {
  const anchor = { x: 300, y: 300, w: 200, h: 80 };
  const farSoft = { left: 260, top: 180, right: 540, bottom: 260 };
  const nearSoft = { left: 260, top: 260, right: 540, bottom: 295 };
  const belowSoft = { left: 260, top: 385, right: 540, bottom: 450 };
  const bounds = { left: 8, top: 56, right: 1200, bottom: 800 };
  const placed = placeBarClear(
    { w: 320, h: 36 },
    { anchor, soft: [farSoft, nearSoft, belowSoft], hard: [], gap: 16, margin: 8, bounds },
  );
  // Stepping beside nearSoft or below belowSoft (dist 70) is much closer than jumping above farSoft (dist 164).
  const spot = box(placed);
  const dx = Math.max(0, anchor.x - spot.right, spot.left - (anchor.x + anchor.w));
  const dy = Math.max(0, anchor.y - spot.bottom, spot.top - (anchor.y + anchor.h));
  const dist = Math.hypot(dx, dy);
  assert.ok(dist <= 120, `expected nearest clear spot within 120 px, got dist=${dist.toFixed(1)} at ${JSON.stringify(placed)}`);
});
