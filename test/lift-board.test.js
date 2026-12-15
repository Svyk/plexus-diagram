// Poster P4: the board side of a lift. Where it is offered (menus, the reader, a dropped picture), the lift piece,
// the lifted ink on the board (tag, raw layer hidden, Show/Hide lifted ink) and in the printed original, and the
// "Print sheets" block kept out of the zoom target.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PIECES } from "../scripts/pieces.mjs";
import { buildBoard, worldRects } from "../src/model/board.js";
import { boardToSvg } from "../src/model/export.js";
import { normalizeInkItem, readLift } from "../src/model/ink.js";
import { zoomBoardTarget } from "../src/model/zoom-board.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { settingsDefaults } from "../src/settings.js";

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ids = (kind, ctx) => flattenMenu(buildMenu(kind, ctx)).map((row) => row.id);
const labels = (kind, ctx) => flattenMenu(buildMenu(kind, ctx)).map((row) => row.label);

test("Lift a photo… is in the board's Export menu and on a PDF card; a marked picture offers Lift onto board…", () => {
  assert.ok(ids("canvas", {}).includes("lift-photo"));
  assert.ok(ids("card", { isPdf: true }).includes("lift-pdf"));
  assert.ok(!ids("card", {}).includes("lift-pdf"));
  assert.ok(ids("card", { isImage: true, liftOffer: true }).includes("lift-image"));
  assert.ok(!ids("card", { isImage: true }).includes("lift-image"));
  assert.ok(!ids("canvas", {}).includes("lift-ink"), "no lifted ink, no Show/Hide row");
  assert.ok(labels("canvas", { hasLiftedInk: true }).includes("Show lifted ink"));
  assert.ok(labels("canvas", { hasLiftedInk: true, liftInkShown: true }).includes("Hide lifted ink"));
});

test("the reader's header has a lift button beside print; the board wires it, the menus and a lone dropped picture", () => {
  const pane = src("src/view/read-pane.js");
  assert.match(pane, /"pxd-read__lift pxd-chrome"/);
  assert.match(pane, /onLiftPhoto\?\.\(current\.blockUid/);
  const view = src("src/view/board-view.js");
  assert.match(view, /onLiftPhoto: \(pdfUid\) => \{ void liftPdfPhoto\(pdfUid\); \}/);
  assert.match(view, /case "lift-photo": void liftBoardPhoto\(\); break;/);
  assert.match(view, /case "lift-ink": showLiftInk\(!liftInkShown\(\)\); break;/);
  assert.match(view, /if \(files\.length === 1 && Array\.isArray\(made\) && made\.length === 1[^\n]*offerLift\(files\[0\], made\[0\]\)/);
  // Closing the board ends an open lift.
  assert.match(view, /closePrintDialog\(\);\n\s*closeLift\(\);/);
});

test("the lift travels as a lazy piece with the lift core and the print records; start code never spells pxd-atlas", () => {
  for (const path of ["src/view/lift-dialog.js", "src/model/lift-apply.js", "src/host/lift-photo.js", "src/model/lift/index.js", "src/model/print-sheet.js"]) {
    assert.ok(PIECES.lift.includes(path), path);
  }
  assert.ok(!PIECES.lift.includes("src/model/lift/shared.js"), "shared.js is used by core ink and highlights");
  const built = readFileSync(new URL("../deploy/extension.js", import.meta.url), "utf8");
  assert.ok(built.includes("lift:{"), "the piece table has the lift piece");
  assert.ok(!built.includes("Read handwriting") && !built.includes("Drag the four handles"), "the dialog's words are inside the piece");
  for (const path of ["src/view/lift-dialog.js", "src/host/lift-photo.js", "src/model/lift-apply.js"]) assert.ok(!src(path).includes("pxd-atlas"));
});

test("the setting Keep lifted photos is on by default", () => {
  assert.equal(settingsDefaults()["keep-lifted-photos"], true);
});

test("a lift tag survives on the board item; a raw layer is hidden until the board shows lifted ink", () => {
  const made = normalizeInkItem([{ points: [{ x: 10, y: 10, p: 0.5 }, { x: 60, y: 30, p: 0.5 }] }], { color: "" });
  const tree = {
    ":block/uid": "b1",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "i1", ":block/string": "Ink sketch", ":block/order": 0, ":block/props": { plexus: { type: "text", x: 0, y: 0, w: made.rect.w, h: made.rect.h, ink: made.ink, lift: { sheet: "rec1", layer: "raw", fp: [{ k: "n", b: [1, 2, 3, 4] }] } } } },
      { ":block/uid": "i2", ":block/string": "Ink sketch", ":block/order": 1, ":block/props": { plexus: { type: "text", x: 100, y: 0, w: made.rect.w, h: made.rect.h, ink: made.ink, lift: { sheet: "rec1", layer: "ink", fp: [{ k: "p", b: [1, 2, 3, 4] }] } } } },
    ],
  };
  const board = buildBoard(tree, {});
  assert.deepEqual(board.items.get("i1").lift, { sheet: "rec1", layer: "raw", fp: [{ k: "n", b: [1, 2, 3, 4] }] });
  assert.equal(readLift({ sheet: "" }), null);
  const css = src("src/css/lift-layers.css");
  assert.match(css, /\.pxd-root \.pxd-item\.pxd-item--lift-raw \{ display: none; \}/);
  assert.match(css, /\.pxd-root\.pxd-root--lift-ink \.pxd-item\.pxd-item--lift-raw \{ display: block;/);
  assert.match(src("src/view/cards.js"), /pxd-item--lift-\$\{item\.lift\.layer\}/);
  // The printed original draws ink items' strokes; the raw layer only when asked for.
  const rects = worldRects(board);
  const plain = boardToSvg(board, rects, { maxItems: Infinity });
  const raw = boardToSvg(board, rects, { maxItems: Infinity, rawInk: true });
  const count = (svg) => (svg.match(/<path d="M/g) || []).length;
  assert.ok(count(plain) >= 1);
  assert.ok(count(raw) > count(plain));
  assert.ok(!plain.includes(">Ink sketch<"), "an ink item prints its ink, not its label");
});

test("a block under Print sheets (a record or a kept photo) is no zoom target card", () => {
  const parents = { photo: "rec", rec: "box", box: "b1", b1: "page" };
  const strings = { photo: "![Lifted photo](x)", rec: "{{[[plexus-sheet]]}} [[December 14th, 2026]] Letter", box: "Print sheets" };
  const readers = { parentOf: (uid) => parents[uid] || "", isDiagram: (uid) => uid === "b1", blockString: (uid) => strings[uid] || "" };
  assert.equal(zoomBoardTarget("photo", readers), null);
  strings.box = "card text";
  assert.equal(zoomBoardTarget("photo", readers)?.cardUid, "box");
});
