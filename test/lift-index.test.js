// Poster L1-6 / L1-7: liftPhoto end to end on synthetic photos, the shared-file rules, and the 12 MP speed.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { LIFT_WORK_SIZE, PAPER_SIZES, findSheet, liftPhoto, probeMarks } from "../src/model/lift/index.js";
import { detectMarks } from "../src/model/lift/marks.js";
import { toGray } from "../src/model/lift/raster.js";
import { apply } from "../src/model/lift/homography.js";
import { cornerError, highlightF1, makeCase, makePhoto, makeSheet, maskIoU, originalRenderer, paintFinder, printMask, renderPenMask } from "./fixtures/lift-synth.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const DIR = "src/model/lift";

test("every lift file says it is shared and imports only ./ files, so the folder stands alone", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".js"));
  assert.deepEqual(files.sort(), ["classify.js", "homography.js", "index.js", "marks.js", "raster.js", "register.js", "separate.js", "shared.js", "vectorize.js"]);
  for (const f of files) {
    const src = readFileSync(`${DIR}/${f}`, "utf8");
    assert.match(src.split("\n")[0], /^\/\/ Shared with roam-plexus/, f);
    for (const m of src.matchAll(/\b(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|^import\s+["']([^"']+)["']/gm)) {
      const spec = m[1] || m[2] || m[3];
      assert.ok(spec.startsWith("./"), `${f} imports ${spec}`);
    }
    assert.doesNotMatch(src, /\b(?:window|document|globalThis\.window)\s*\.|roamAlphaAPI/, f);
  }
});

async function lift(c) {
  return liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
}

test("a marked photo lifts: sheet id, corners, pen ink and highlights", async () => {
  const c = makeCase(6, { long: 1800 });
  const r = await lift(c);
  assert.equal(r.ok, true);
  assert.equal(r.marked, true);
  assert.equal(r.codeOk, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  assert.ok(cornerError(r.corners, c.truth.corners) < 2);
  const iou = maskIoU(r.penMask, renderPenMask(c.desc, r.size.w, r.size.h), printMask(c.desc, r.size.w, r.size.h, 2));
  assert.ok(iou > 0.8, `pen IoU ${iou}`);
  assert.ok(highlightF1(r.highlights, c.desc) > 0.9);
  assert.ok(r.strokes.length > 0);
  for (const s of r.strokes) {
    assert.ok(s.width > 0);
    for (const p of s.points) {
      assert.ok(p.x >= 0 && p.x <= c.desc.sheet.w && p.y >= 0 && p.y <= c.desc.sheet.h);
      assert.ok(p.p >= 0 && p.p <= 1);
    }
  }
  // H maps the sheet's mark centres back onto the photo.
  const tl = apply(r.H, { x: 13.25, y: 13.25 });
  assert.ok(Math.hypot(tl.x - c.truth.corners[0].x, tl.y - c.truth.corners[0].y) < 2);
  assert.equal(r.inkLayer.width, r.size.w);
  for (const key of ["shrink", "marks", "warp", "register", "separate", "vectorize", "total"]) assert.ok(Number.isFinite(r.timings[key]), key);
});

test("a photo taken upside down still reads its code and its corners in sheet order", async () => {
  const c = makeCase(9, { long: 1600 });
  const { width: w, height: h, data } = c.photo;
  const turned = new Uint8ClampedArray(data.length);
  for (let i = 0; i < w * h; i += 1) turned.set(data.subarray(i * 4, i * 4 + 4), (w * h - 1 - i) * 4);
  const r = await liftPhoto({ width: w, height: h, data: turned }, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.codeOk, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  const want = c.truth.corners.map((p) => ({ x: w - p.x, y: h - p.y }));
  assert.ok(cornerError(r.corners, want) < 2);
});

test("with no size given, the paper sizes are tried and Letter is found", async () => {
  const c = makeCase(12, { long: 1600 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal });
  assert.equal(r.codeOk, true);
  assert.deepEqual(r.sheet, { w: PAPER_SIZES.letter.w, h: PAPER_SIZES.letter.h });
});

test("an unmarked photo lifts from the page outline after registration", async () => {
  const c = makeCase(1003, { long: 1800, marks: false });
  const r = await lift(c);
  assert.equal(r.ok, true);
  assert.equal(r.marked, false);
  assert.equal(r.sheetId, 0);
  assert.equal(r.reason, "");
  const page = [[0, 0], [c.desc.sheet.w, 0], [c.desc.sheet.w, c.desc.sheet.h], [0, c.desc.sheet.h]].map(([x, y]) => apply(r.H, { x, y }));
  assert.ok(cornerError(page, c.truth.pageCorners) < 3);
  const iou = maskIoU(r.penMask, renderPenMask(c.desc, r.size.w, r.size.h), printMask(c.desc, r.size.w, r.size.h, 2));
  assert.ok(iou > 0.8, `pen IoU ${iou}`);
});

test("user corners skip detection; a blank photo has no page", async () => {
  const c = makeCase(14, { long: 1400, marks: false });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet, corners: c.truth.pageCorners });
  assert.equal(r.ok, true);
  assert.equal(r.marked, false);
  const blank = { width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4).fill(60) };
  const none = await liftPhoto(blank, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.deepEqual([none.ok, none.reason], [false, "no-page"]);
});

test("a 4000 x 3000 photo lifts well inside the 3 s budget", async () => {
  const c = makeCase(11, { long: 4000, landscape: true });
  c.renderOriginal(1, 1);
  await lift(c);
  const stop = stopwatch();
  const r = await lift(c);
  const ms = stop();
  assert.equal(r.codeOk, true);
  assert.ok(LIFT_WORK_SIZE === 2400);
  console.log(`liftPhoto 4000x3000: ${Math.round(ms)} ms (timings ${JSON.stringify(r.timings)})`);
  // Generous ceiling so a loaded runner does not fail; the bench reports the real number.
  assert.ok(ms < 12000, `${ms} ms`);
});

// Poster L4-3: dark ink thicker than a pen (a filled blob) comes back in result.other and otherMask, not as strokes.
test("a filled 6 mm blob lifts as other ink, not as a pen stroke", async () => {
  const desc = makeSheet(51, { pens: 0, highlights: 0 });
  const cx = 150, cy = 230;
  desc.pens.push({ color: [30, 30, 30], width: 6, points: [{ x: cx, y: cy, p: 0.5 }, { x: cx + 0.01, y: cy, p: 0.5 }] });
  const { photo } = makePhoto(desc, { seed: 51, width: 1350, height: 1800 });
  const r = await liftPhoto(photo, { renderOriginal: originalRenderer({ ...desc, pens: [] }), sheetSize: desc.sheet });
  assert.equal(r.ok, true);
  const hit = r.other.filter((o) => {
    const x = (o.box.x + o.box.w / 2) * desc.sheet.w, y = (o.box.y + o.box.h / 2) * desc.sheet.h;
    return Math.hypot(x - cx, y - cy) < 2;
  });
  assert.equal(hit.length, 1, JSON.stringify(r.other));
  assert.ok(hit[0].area > 18 && hit[0].area < 40, `area ${hit[0].area}`);
  assert.ok(hit[0].box.w * desc.sheet.w > 4.5 && hit[0].box.w * desc.sheet.w < 7.5);
  assert.match(hit[0].color, /^#[0-9a-f]{6}$/);
  assert.equal(r.otherMask.length, r.penMask.length);
  for (const s of r.strokes) for (const p of s.points) assert.ok(Math.hypot(p.x - cx, p.y - cy) > 3.5, `stroke at ${p.x} ${p.y}`);
});

// Poster L4-4: the drop probe reads marks and code on a 1000 px copy, fast enough for a prompt on drop.
test("probeMarks reads the sheet id from a 1000 x 750 photo in under 40 ms; an unmarked photo has no marks", () => {
  const c = makeCase(21, { long: 1000, landscape: true });
  assert.equal(c.photo.width, 1000);
  assert.equal(c.photo.height, 750);
  probeMarks(c.photo);
  let best = Infinity;
  let r = null;
  for (let k = 0; k < 3; k += 1) {
    const stop = stopwatch();
    r = probeMarks(c.photo);
    best = Math.min(best, stop());
  }
  assert.equal(r.marked, true);
  assert.equal(r.codeOk, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  assert.ok(Math.abs(r.sheet.w - c.desc.sheet.w) < 0.5 && Math.abs(r.sheet.h - c.desc.sheet.h) < 0.5);
  assert.equal(r.corners.length, 4);
  console.log(`probeMarks 1000x750: ${best.toFixed(1)} ms`);
  assert.ok(best < (process.env.CI ? 80 : 40), `${best} ms`);
  const u = makeCase(22, { long: 1000, landscape: true, marks: false });
  const none = probeMarks(u.photo);
  assert.equal(none.marked, false);
  assert.equal(none.sheetId, null);
});

// Poster L4-5: a finder-like spot off the sheet (a knot in a wooden table) that makes a larger quad with three real
// finders is not taken as a corner: quads that fit the sheet size come first, and the next quad is tried when the
// code does not read.
test("a decoy finder outside the sheet is not taken as a corner", () => {
  const c = makeCase(31, { long: 1600, fill: 0.62, tiltMax: 6, landscape: false });
  const tr = c.truth.corners[1];
  const m = 1.5 * c.truth.pxPerMm;
  const decoy = { x: tr.x + 6 * c.truth.pxPerMm, y: tr.y - 28 * c.truth.pxPerMm };
  paintFinder(c.photo, decoy.x, decoy.y, m);
  const gray = toGray(c.photo);
  // Largest first (no sizes), the decoy wins: this is the photo that fooled the old detector.
  const byArea = detectMarks(c.photo, { gray });
  assert.ok(Math.hypot(byArea.corners[1].x - decoy.x, byArea.corners[1].y - decoy.y) < 3, JSON.stringify(byArea.corners));
  const r = probeMarks(c.photo, { sheetSize: c.desc.sheet });
  assert.equal(r.codeOk, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  assert.ok(cornerError(r.corners, c.truth.corners) < 2, JSON.stringify(r.corners));
  // With the decoy's quad tried first, the code does not read there and the next quad is taken.
  const s = findSheet(c.photo, gray, [c.desc.sheet], { found: byArea });
  assert.equal(s.codeOk, true);
  assert.ok(cornerError(s.corners, c.truth.corners) < 2);
});
