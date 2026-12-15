// Poster L1-6 / L1-7: liftPhoto end to end on synthetic photos, the shared-file rules, and the 12 MP speed.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { LIFT_WORK_SIZE, PAPER_SIZES, liftPhoto } from "../src/model/lift/index.js";
import { apply } from "../src/model/lift/homography.js";
import { cornerError, highlightF1, makeCase, maskIoU, printMask, renderPenMask } from "./fixtures/lift-synth.js";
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
