// Poster L4-6: the sheet code read by a search when the plain read fails (a phone photo at about 1 MP under
// perspective, or a strip drifted off the finders' line), and a guess among known ids when the check fails.
import assert from "node:assert/strict";
import test from "node:test";

import { probeMarks } from "../src/model/lift/index.js";
import { detectMarks, markCenters, readSheetCode, searchSheetCode } from "../src/model/lift/marks.js";
import { homographyFrom4 } from "../src/model/lift/homography.js";
import { toGray } from "../src/model/lift/raster.js";
import { makeCase } from "./fixtures/lift-synth.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

// The calibration photos' size: 864 x 1152, portrait, taken at an angle.
const calib = (seed, extra = {}) => makeCase(seed, { long: 1152, landscape: false, tiltMax: 28, ...extra });
const DRIFT = { dx: 0.8, dyL: -2, dyR: -1.2 };

test("a drifted strip at the calibration size: the plain read fails, the search reads the right id", () => {
  const c = calib(61, { codeShift: DRIFT });
  assert.equal(c.photo.width, 864);
  const gray = toGray(c.photo);
  const found = detectMarks(c.photo, { gray, sizes: [c.desc.sheet] });
  const H = homographyFrom4(markCenters(c.desc.sheet), found.corners);
  assert.equal(readSheetCode(c.photo, H, c.desc.sheet, { gray }).ok, false);
  const stop = stopwatch();
  const s = searchSheetCode(c.photo, H, c.desc.sheet, { gray });
  const ms = stop();
  assert.equal(s.ok, true);
  assert.equal(s.id, c.desc.sheet.id);
  assert.ok(s.votes >= 3);
  assert.ok(ms < 150, `${ms} ms`);
  const r = probeMarks(c.photo, { sheetSize: c.desc.sheet });
  assert.equal(r.codeOk, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  assert.equal(r.codeGuess, false);
});

test("angled photos at the calibration size all read their code", () => {
  for (const seed of [71, 72, 73, 74, 75, 76]) {
    const c = calib(seed, { tiltFixed: true, codeShift: seed % 2 ? DRIFT : null });
    const r = probeMarks(c.photo, { sheetSize: c.desc.sheet });
    assert.equal(r.codeOk, true, `seed ${seed}`);
    assert.equal(r.sheetId, c.desc.sheet.id, `seed ${seed}`);
  }
});

test("a damaged code never reads as another id; with known ids the nearest is a guess, codeOk stays false", () => {
  const base = calib(81, { codeShift: DRIFT });
  for (const flip of [0, 5, 11, 19, 23]) {
    const c = calib(81, { codeShift: DRIFT, codeFlip: flip });
    const r = probeMarks(c.photo, { sheetSize: c.desc.sheet });
    assert.equal(r.codeOk, false, `flip ${flip}`);
    assert.equal(r.codeGuess, false);
    assert.equal(r.sheetId, null);
    const id = base.desc.sheet.id;
    const g = probeMarks(c.photo, { sheetSize: c.desc.sheet, knownIds: [id ^ 0xf0f0f, id, (id + 77777) % 1000000] });
    assert.equal(g.codeOk, false, `flip ${flip}`);
    assert.equal(g.codeGuess, true, `flip ${flip}`);
    assert.equal(g.sheetId, id);
    // The guessed placement puts the corners in sheet order (as a read does).
    assert.ok(Math.hypot(g.corners[0].x - c.truth.corners[0].x, g.corners[0].y - c.truth.corners[0].y) < 3);
    // No known id near enough: no guess.
    const none = probeMarks(c.photo, { sheetSize: c.desc.sheet, knownIds: [id ^ 0xf0f0f] });
    assert.equal(none.codeGuess, false);
    assert.equal(none.sheetId, null);
  }
});

test("liftPhoto passes a guessed id to the renderer and returns codeGuess", async () => {
  const { liftPhoto } = await import("../src/model/lift/index.js");
  const c = calib(81, { codeShift: DRIFT, codeFlip: 7 });
  const seen = [];
  const r = await liftPhoto(c.photo, { sheetSize: c.desc.sheet, knownIds: [c.desc.sheet.id], renderOriginal: (w, h, info) => { seen.push(info); return c.renderOriginal(w, h); } });
  assert.equal(r.codeOk, false);
  assert.equal(r.codeGuess, true);
  assert.equal(r.sheetId, c.desc.sheet.id);
  assert.equal(seen[0].sheetId, c.desc.sheet.id);
  assert.equal(seen[0].codeGuess, true);
  assert.equal(seen[0].codeOk, false);
});
