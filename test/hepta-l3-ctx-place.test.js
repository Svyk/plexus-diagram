// Fix L3 O-L3-1: with a card right above and right below the selected one, the card toolbar was placed over the
// selected card itself (its top + 16 px), so the second click, meant to start editing, hit the toolbar.
import assert from "node:assert/strict";
import test from "node:test";

import { placeBarClear } from "../src/model/card-face.js";

const PORT = 16;
const around = (c) => ({ left: c.x - PORT, top: c.y - PORT, right: c.x + c.w + PORT, bottom: c.y + c.h + PORT });
const box = (p) => ({ left: p.left, top: p.top, right: p.left + p.w, bottom: p.top + p.h });
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const rectBox = (r) => ({ left: r.x, top: r.y, right: r.x + r.w, bottom: r.y + r.h });

test("Fix L3 O-L3-1: a card between two close neighbours: the toolbar is never over the card", () => {
  const anchor = { x: 300, y: 175, w: 360, h: 70 };
  const above = { x: 300, y: 60, w: 360, h: 90 };
  const below = { x: 300, y: 270, w: 360, h: 90 };
  const bounds = { left: 8, top: 56, right: 992, bottom: 712 };
  const placed = placeBarClear({ w: 420, h: 36 }, { anchor, soft: [around(above), around(below)], hard: [], gap: 16, margin: 8, bounds });
  assert.equal(overlaps(box(placed), rectBox(anchor)), false, `${placed.where} ${JSON.stringify(box(placed))} covers the card`);
});

test("Fix L3 O-L3-1: no room above (the card at the top limit) and a neighbour close below: the bar goes below the card", () => {
  const anchor = { x: 300, y: 60, w: 360, h: 70 };
  const below = { x: 300, y: 150, w: 360, h: 90 };
  const bounds = { left: 8, top: 56, right: 992, bottom: 712 };
  const placed = placeBarClear({ w: 900, h: 36 }, { anchor, soft: [around(below)], hard: [], gap: 16, margin: 8, bounds });
  assert.equal(overlaps(box(placed), rectBox(anchor)), false, `${placed.where} ${JSON.stringify(box(placed))} covers the card`);
  assert.ok(placed.top >= anchor.y + anchor.h, "below the card's bottom edge");
});
