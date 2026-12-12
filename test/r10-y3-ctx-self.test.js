// R10 Y3 item 4: near the top of the board, with another card right below the selected one, the card toolbar landed
// over the top of its own card (about 26 px, at the board's top limit). It must flip below or step aside first.
import assert from "node:assert/strict";
import test from "node:test";

import { placeBarClear } from "../src/model/card-face.js";
import { createChrome } from "../src/view/chrome.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const R = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t });
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const rectBox = (r) => ({ left: r.x, top: r.y, right: r.x + r.w, bottom: r.y + r.h });

function board({ W = 710, H = 740, dockLeft = true, barW = 614 } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = `pxd-root${dockLeft ? " pxd-root--dock-left" : ""}`;
  root._rect = R(0, 0, W, H);
  doc.body.append(root);
  const chrome = createChrome({ doc, root, on: {}, timers: { later: () => () => {}, frame: () => () => {} } });
  root.querySelector(".pxd-toolbar")._rect = R(0, 0, W, 48);
  root.querySelector(".pxd-dock__bar")._rect = dockLeft ? R(8, 190, 44, 390) : R(W / 2 - 200, H - 60, 400, 44);
  const rail = root.querySelector(".pxd-rail");
  if (rail) rail._rect = R(W - 48, 120, 40, 200);
  const ctx = root.querySelector(".pxd-ctx");
  ctx._rect = R(0, 0, barW, 36);
  const placed = () => {
    const left = Number.parseFloat(ctx.style.left);
    const top = Number.parseFloat(ctx.style.top);
    return { left, top, right: left + barW, bottom: top + 36 };
  };
  return { chrome, ctx, placed, restore, dispose: () => { chrome.dispose(); restore(); } };
}

test("Y3-4: a card near the top with a card right below: the toolbar does not cover its own card (the 26 px case)", () => {
  const t = board();
  try {
    const card = { x: 394, y: 66, w: 243, h: 61 };
    const below = { x: 465, y: 174, w: 102, h: 112 };
    t.chrome.ctx.show("card", { kind: "block", refs: 0 }, () => ({ kind: "items", rect: card, cards: [below] }));
    const p = t.placed();
    assert.equal(overlaps(p, rectBox(card)), false, `bar ${JSON.stringify(p)} covers its card by ${Math.round(p.bottom - card.y)} px`);
  } finally { t.dispose(); }
});

test("Y3-4: the same board with the dock at the bottom and a narrower bar: still clear of its own card", () => {
  for (const barW of [360, 480, 560]) {
    const t = board({ dockLeft: false, barW });
    try {
      const card = { x: 300, y: 60, w: 200, h: 70 };
      const below = { x: 280, y: 150, w: 260, h: 90 };
      t.chrome.ctx.show("card", { kind: "block", refs: 0 }, () => ({ kind: "items", rect: card, cards: [below] }));
      const p = t.placed();
      assert.equal(overlaps(p, rectBox(card)), false, `bar ${barW}: ${JSON.stringify(p)} covers its card`);
    } finally { t.dispose(); }
  }
});

test("Y3-4 placeBarClear: below the card meets a hard obstacle: the bar shifts to clear it instead of covering the card", () => {
  const anchor = { x: 394, y: 66, w: 243, h: 61 };
  const soft = [{ left: 451, top: 154, right: 581, bottom: 306 }];
  // The left dock starts just under the spot below the card; the right edge leaves no room to step sideways.
  const hard = [{ left: 8, top: 190, right: 52, bottom: 580 }, { left: 662, top: 120, right: 702, bottom: 320 }];
  const placed = placeBarClear({ w: 614, h: 36 }, { anchor, soft, hard, gap: 20, gapBelow: 24, margin: 8, reach: 120, bounds: { left: 8, top: 56, right: 654, bottom: 732 } });
  const box = { left: placed.left, top: placed.top, right: placed.left + placed.w, bottom: placed.top + placed.h };
  assert.equal(overlaps(box, rectBox(anchor)), false, `${placed.where} ${JSON.stringify(box)} covers the card`);
  for (const h of hard) assert.equal(overlaps(box, h), false, "and no hard obstacle");
});

test("Y3-4 placeBarClear: with no spot anywhere but over the card, it still parks (no crash, inside the bounds)", () => {
  const anchor = { x: 20, y: 60, w: 600, h: 600 };
  const placed = placeBarClear({ w: 500, h: 36 }, { anchor, soft: [], hard: [], gap: 16, margin: 8, bounds: { left: 8, top: 56, right: 632, bottom: 672 } });
  assert.ok(placed && Number.isFinite(placed.left) && Number.isFinite(placed.top));
  assert.ok(placed.top >= 56 && placed.left >= 8);
});

// R10 F1-4: the live check's geometry (3.59.0 int, 834 x 558 board, left dock, rail, minimap). The card sits just
// under the board's two-row toolbar with another card 9 px below it, and the bar is 747 px wide: no spot clears both
// the dock and the card underneath, and the bar was parked at the toolbar's edge over 3230 of its card's 4165 px².
test("F1-4: live geometry: the wide card bar does not cover its own card near the top", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root pxd-root--dock-left";
    root._rect = R(67, 58, 834, 558);
    doc.body.append(root);
    const chrome = createChrome({ doc, root, on: {}, timers: { later: () => () => {}, frame: () => () => {} } });
    root.querySelector(".pxd-toolbar")._rect = R(67, 58, 834, 73);
    root.querySelector(".pxd-dock__bar")._rect = R(77, 130, 43, 416);
    root.querySelector(".pxd-rail")._rect = R(855, 68, 37, 299);
    root.querySelector(".pxd-minimap")._rect = R(670, 489, 179, 119);
    const ctx = root.querySelector(".pxd-ctx");
    ctx._rect = R(0, 0, 747, 38);
    // Root coordinates: client [486,131,85,49] and [486,189,85,49] less the root's 67, 58.
    const card = { x: 419, y: 73, w: 85, h: 49 };
    const under = { x: 419, y: 131, w: 85, h: 49 };
    chrome.ctx.show("card", { kind: "block", refs: 0 }, () => ({ kind: "items", rect: card, cards: [under] }));
    const left = Number.parseFloat(ctx.style.left);
    const top = Number.parseFloat(ctx.style.top);
    const p = { left, top, right: left + 747, bottom: top + 38 };
    assert.equal(overlaps(p, rectBox(card)), false, `bar ${JSON.stringify(p)} covers its own card`);
    assert.ok(top >= 73 + 8 - 0.5, "never over the board toolbar");
    chrome.dispose();
  } finally { restore(); }
});
