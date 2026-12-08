// L4-fix D3: "Place as column" (and "Place as grid") from Add highlights must avoid existing cards on the board.
import assert from "node:assert/strict";
import test from "node:test";

import { placeHighlights } from "../src/model/highlight-pick.js";
import { openHighlightDialog } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("L4-D3: placeHighlights avoids existing cards in column and grid modes (exact live repro)", () => {
  // Exact live repro from R8 Pdf (pxR8bdP): PDF at x60 y60 300x200 -> origin x400 y60; plain card at x420 y60 240x90.
  const pdf = { x: 60, y: 60, w: 300, h: 200 };
  const plain = { x: 420, y: 60, w: 240, h: 90 };
  const origin = { x: pdf.x + pdf.w + 40, y: pdf.y };
  const rows = [
    { uid: "hl001", selected: true, placed: false },
  ];

  const col = placeHighlights(rows, { mode: "column", origin, avoid: [pdf, plain] });
  assert.equal(col.items.length, 1);
  assert.equal(overlaps(col.items[0], plain), false, `placed ${JSON.stringify(col.items[0])} must not overlap ${JSON.stringify(plain)}`);
  assert.ok(col.items[0].x >= plain.x + plain.w + 20, `expected x >= ${plain.x + plain.w + 20}, got ${col.items[0].x}`);
  assert.equal(col.items[0].y, origin.y);

  // Chained obstacles: a second card immediately right of plain also gets cleared.
  const second = { x: 700, y: 60, w: 200, h: 120 };
  const chained = placeHighlights(rows, { mode: "column", origin, avoid: [pdf, plain, second] });
  assert.equal(overlaps(chained.items[0], plain), false);
  assert.equal(overlaps(chained.items[0], second), false);
  assert.ok(chained.items[0].x >= second.x + second.w + 20);

  // Grid mode with multiple cards avoids existing cards too.
  const multi = [
    { uid: "hl001", selected: true, placed: false },
    { uid: "hl002", selected: true, placed: false },
    { uid: "hl003", selected: true, placed: false },
  ];
  const grid = placeHighlights(multi, { mode: "grid", origin, avoid: [pdf, plain] });
  assert.equal(grid.items.length, 3);
  for (const item of grid.items) {
    assert.equal(overlaps(item, plain), false, `grid item ${JSON.stringify(item)} must not overlap ${JSON.stringify(plain)}`);
  }

  // Without overlap, origin is unchanged.
  const far = { x: 420, y: 500, w: 240, h: 90 };
  const clear = placeHighlights(rows, { mode: "column", origin, avoid: [pdf, far] });
  assert.equal(clear.items[0].x, origin.x);
  assert.equal(clear.items[0].y, origin.y);
});

test("L4-D3: openHighlightDialog forwards avoid rects to placeHighlights on Place as column and Place as grid", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const plain = { x: 420, y: 60, w: 240, h: 90 };
    const rows = [{ uid: "hl001", color: "yellow", page: 1, snippet: "Deeper neural networks", enabled: true, group: "" }];
    let placed = null;
    const dialog = openHighlightDialog(stub.document, {
      rows,
      origin: { x: 400, y: 60 },
      avoid: () => [{ x: 60, y: 60, w: 300, h: 200 }, plain],
      onPlace: (items) => { placed = items; },
    });
    const box = dialog.querySelector("input.pxd-hl-check");
    box.checked = true;
    box.dispatchEvent({ type: "change", target: box });
    dialog.querySelector("button.pxd-hl-column").click();
    assert.ok(Array.isArray(placed) && placed.length === 1);
    assert.equal(overlaps(placed[0], plain), false, `dialog column placement ${JSON.stringify(placed[0])} must not cover ${JSON.stringify(plain)}`);
    assert.ok(placed[0].x >= plain.x + plain.w + 20);
  } finally {
    restore();
  }
});
