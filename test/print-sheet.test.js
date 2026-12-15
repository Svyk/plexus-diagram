// Poster P3 item 1: the sheet model.
import assert from "node:assert/strict";
import test from "node:test";

import { detectMarks, markRects, renderMarks } from "../src/model/lift/marks.js";
import {
  MAX_SHEET_ID, PAPERS, SHEET_MACRO, contentBox, fitRect, newSheetId, paperLabel, paperSize, parseSheetRecord,
  planPdfSheet, planSheets, sheetRecord, tilesOf,
} from "../src/model/print-sheet.js";

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test("content never overlaps the marks, on any paper, turned or not, at any margin", () => {
  for (const { key } of PAPERS) {
    for (const orientation of ["portrait", "landscape"]) {
      for (const margin of [0, 4, 8]) {
        const sheet = paperSize(key, orientation);
        const box = contentBox(sheet, margin);
        assert.ok(box.w > 50 && box.h > 50, `${key} ${orientation} has room`);
        for (const mark of markRects(sheet)) assert.ok(!overlaps(box, mark), `${key} ${orientation} ${margin}`);
      }
    }
  }
  const plan = planPdfSheet({ pageW: 612, pageH: 792 });
  for (const mark of markRects(plan.size)) assert.ok(!overlaps(plan.image, mark));
});

test("the area fits centred at one scale and the paper rect maps paper points back to the world", () => {
  const area = { x: -100, y: 50, w: 800, h: 300 };
  const plan = planSheets({ area, paper: "letter", margin: "none" });
  assert.equal(plan.sheets.length, 1);
  const [sheet] = plan.sheets;
  const fit = fitRect(area, sheet.box);
  near(plan.scale, fit.scale, "scale");
  near(plan.scale, sheet.box.w / area.w, "width bound");
  // paper mm -> world through `rect`, the roam-plexus sheet convention
  const world = (mm, mmy) => ({ x: sheet.rect.x + (mm / sheet.w) * sheet.rect.w, y: sheet.rect.y + (mmy / sheet.h) * sheet.rect.h });
  const tl = world(fit.x, fit.y);
  const br = world(fit.x + fit.w, fit.y + fit.h);
  near(tl.x, area.x, "left");
  near(tl.y, area.y, "top");
  near(br.x, area.x + area.w, "right");
  near(br.y, area.y + area.h, "bottom");
});

test("tiles share one scale, their slices join up and cover the area; only Letter and A4 tile", () => {
  const area = { x: 0, y: 0, w: 3000, h: 2000 };
  const plan = planSheets({ area, paper: "a4", orientation: "landscape", tiles: { n: 3, m: 2 }, margin: "narrow" });
  assert.equal(plan.sheets.length, 6);
  const [a, b] = plan.sheets;
  near(b.view.x, a.view.x + a.view.w, "adjacent");
  near(plan.sheets[3].view.y, a.view.y + a.view.h, "next row");
  const last = plan.sheets[5];
  assert.ok(a.view.x <= area.x + 1e-6 && a.view.y <= area.y + 1e-6);
  assert.ok(last.view.x + last.view.w >= area.x + area.w - 1e-6 && last.view.y + last.view.h >= area.y + area.h - 1e-6);
  assert.deepEqual(tilesOf("tabloid", { n: 3, m: 3 }), { n: 1, m: 1 });
  assert.deepEqual(tilesOf("letter", { n: 9, m: 0 }), { n: 4, m: 1 });
});

test("a sheet id is 20 bits and drawn again on a collision", () => {
  const draws = [0.5, 0.5, 0.25];
  const first = newSheetId(new Set(), () => 0.5);
  const next = newSheetId(new Set([first]), () => draws.shift());
  assert.notEqual(next, first);
  assert.ok(newSheetId([], () => 0) === 1);
  assert.ok(newSheetId([], () => 0.9999999999) <= MAX_SHEET_ID);
  assert.throws(() => newSheetId([1], () => 0), /free sheet code/);
});

test("a record round-trips and a roam-plexus record reads too", () => {
  const made = new Date(2026, 11, 14, 9).getTime();
  const rec = sheetRecord({ id: 77, kind: "board", rect: { x: 1.234, y: 2, w: 3, h: 4 }, paper: "a3", w: 297, h: 420, made });
  assert.equal(rec.string, `${SHEET_MACRO} [[December 14th, 2026]] A3`);
  assert.deepEqual(rec.props.plexus.sheet, { id: 77, kind: "board", paper: "a3", w: 297, h: 420, made, rect: { x: 1.23, y: 2, w: 3, h: 4 } });
  const read = parseSheetRecord({ uid: "u1", ...rec });
  assert.equal(read.id, 77);
  assert.equal(read.uid, "u1");
  const theirs = parseSheetRecord({
    uid: "u2",
    string: `${SHEET_MACRO} [[December 14th, 2026]] Letter`,
    props: { ":plexus": { ":sheet": { ":id": 5, ":kind": "excalidraw", ":sceneRect": { ":x": 0, ":y": 0, ":w": 10, ":h": 10 }, ":w": 215.9, ":h": 279.4 } } },
  });
  assert.deepEqual(theirs.rect, { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(theirs.kind, "excalidraw");
  assert.equal(parseSheetRecord({ string: "note", props: rec.props }), null);
  const pdf = sheetRecord({ id: 9, kind: "pdf", page: { pdfUrl: "u", pageIndex: 2 }, box: { x: 1, y: 2, w: 3, h: 4 }, paper: "letter", w: 215.9, h: 279.4, made });
  assert.deepEqual(pdf.props.plexus.sheet.page, { pdfUrl: "u", pageIndex: 2, rect: [0, 0, 1, 1] });
  assert.equal(paperLabel({ paper: "letter", orientation: "landscape", tile: { col: 1, row: 0, n: 2, m: 1 } }), "Letter landscape tile 2,1 of 2×1");
});

test("the printed marks are found again on a drawn sheet", () => {
  const sheet = { ...paperSize("letter"), id: 12345 };
  const svg = renderMarks(sheet);
  assert.ok(svg.includes("pxd-lift-marks"));
  // Draw the finder squares of the content-free sheet at 4 px per mm and detect them.
  const k = 4;
  const width = Math.round(sheet.w * k);
  const height = Math.round(sheet.h * k);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const fill = (x, y, w, h, v) => {
    for (let j = Math.round(y * k); j < Math.round((y + h) * k); j += 1) {
      for (let i = Math.round(x * k); i < Math.round((x + w) * k); i += 1) data.fill(v, (j * width + i) * 4, (j * width + i) * 4 + 3);
    }
  };
  for (const r of markRects(sheet, 0).slice(0, 4)) {
    fill(r.x, r.y, r.w, r.h, 0);
    fill(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, 255);
    fill(r.x + 3, r.y + 3, r.w - 6, r.h - 6, 0);
  }
  const box = contentBox(sheet, 0);
  fill(box.x, box.y, box.w, box.h, 200);
  assert.ok(detectMarks({ width, height, data }));
});
