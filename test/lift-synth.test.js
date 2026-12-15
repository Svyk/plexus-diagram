// Poster L1-7: the synthetic photo generator and the scores the lift gates use.
import assert from "node:assert/strict";
import test from "node:test";

import { cornerError, highlightF1, jpegSim, makeCase, makeSheet, markScores, maskIoU, renderPenMask, strokesMask } from "./fixtures/lift-synth.js";

test("cases are deterministic per seed and differ between seeds", () => {
  const a = makeCase(4, { long: 600 });
  const b = makeCase(4, { long: 600 });
  const c = makeCase(5, { long: 600 });
  assert.deepEqual(a.truth.corners, b.truth.corners);
  assert.equal(Buffer.compare(Buffer.from(a.photo.data), Buffer.from(b.photo.data)), 0);
  assert.notDeepEqual(a.truth.corners, c.truth.corners);
  assert.ok(a.truth.tilt >= 0 && a.truth.tilt <= 25);
});

test("the camera keeps the whole sheet in frame and tilts up to 25 degrees", () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const { truth, photo } = makeCase(seed, { long: 500, jpeg: 0 });
    for (const p of truth.pageCorners) assert.ok(p.x > 0 && p.y > 0 && p.x < photo.width && p.y < photo.height);
  }
  assert.equal(makeCase(7, { long: 500, tiltMax: 25, tiltFixed: true }).truth.tilt, 25);
});

test("jpegSim keeps flat colour and softens a hard edge without moving it", () => {
  const w = 32, h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set(x < 13 ? [240, 240, 230, 255] : [30, 30, 40, 255], (y * w + x) * 4);
  const before = Uint8ClampedArray.from(data);
  jpegSim({ width: w, height: h, data }, 70);
  assert.ok(Math.abs(data[(8 * w + 2) * 4] - 240) <= 6);
  assert.ok(Math.abs(data[(8 * w + 28) * 4] - 30) <= 6);
  let changed = 0;
  for (let i = 0; i < data.length; i += 1) if (data[i] !== before[i]) changed += 1;
  assert.ok(changed > 0);
  assert.ok(data[(8 * w + 11) * 4] > data[(8 * w + 14) * 4]);
});

test("scores: corner error, mask IoU with a skip mask, highlight F1, stroke masks", () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(cornerError(sq, sq.map((p, i) => (i === 2 ? { x: 13, y: 14 } : p))), 5);
  assert.equal(maskIoU(Uint8Array.from([1, 1, 0, 0]), Uint8Array.from([1, 0, 1, 0])), 1 / 3);
  assert.equal(maskIoU(Uint8Array.from([1, 1, 0, 0]), Uint8Array.from([1, 0, 1, 0]), Uint8Array.from([0, 1, 1, 0])), 1);
  const desc = makeSheet(3, { highlights: 2 });
  const exact = desc.highlights.map((hl) => ({ color: hl.color, x: hl.x0 / desc.sheet.w, y: hl.y0 / desc.sheet.h, w: (hl.x1 - hl.x0) / desc.sheet.w, h: (hl.y1 - hl.y0) / desc.sheet.h }));
  assert.ok(highlightF1(exact, desc) > 0.99);
  const wrong = exact.map((r) => ({ ...r, color: r.color === "red" ? "blue" : "red" }));
  assert.equal(highlightF1(wrong, desc), 0);
  assert.equal(highlightF1([], desc), 0);
  const W = 400, H = Math.round(400 * desc.sheet.h / desc.sheet.w);
  const truth = renderPenMask(desc, W, H);
  const again = strokesMask(desc.pens.map((p) => ({ points: p.points, width: p.width })), desc.sheet, W, H);
  assert.ok(maskIoU(truth, again) > 0.99);
});

test("each sheet carries its true marks: kinds, the strokes and bands they own, arrow ends and note anchors", () => {
  const kinds = ["highlight", "underline", "sidebar", "note", "arrow", "drawing"];
  let arrows = 0;
  let linked = 0;
  let anchored = 0;
  for (let seed = 4001; seed <= 4006; seed += 1) {
    const desc = makeSheet(seed, { notes: 3 });
    const owned = new Set();
    desc.marks.forEach((m, i) => {
      assert.ok(kinds.includes(m.kind), m.kind);
      if (m.kind === "highlight") assert.deepEqual(m.pens, []);
      for (const p of m.pens) { assert.ok(!owned.has(p), `pen ${p} twice`); owned.add(p); }
      for (const k of [m.from, m.to, m.anchor]) if (k != null) assert.ok(k >= 0 && k < desc.marks.length && k !== i);
      if (m.kind === "arrow") { arrows += 1; if (m.from != null) linked += 1; }
      if (m.kind === "note" && m.anchor != null) { anchored += 1; assert.ok(["highlight", "underline", "sidebar"].includes(desc.marks[m.anchor].kind)); }
    });
    assert.equal(owned.size, desc.pens.length, "every pen stroke belongs to one true mark");
  }
  assert.ok(arrows >= 6 && linked >= 3 && anchored >= 8, `${arrows} ${linked} ${anchored}`);
});

test("written notes only add strokes: the other pens of a sheet are the same with or without them", () => {
  for (const seed of [4002, 4005]) {
    const plain = makeSheet(seed, {});
    const noted = makeSheet(seed, { notes: 3 });
    assert.deepEqual(noted.pens.slice(0, plain.pens.length), plain.pens);
    assert.ok(noted.pens.length > plain.pens.length);
    assert.equal(noted.marks.filter((m) => m.kind === "note").length - plain.marks.filter((m) => m.kind === "note").length >= 2, true);
  }
});

test("markScores matches lifted marks to the true ones by ink and counts kind, arrow end and anchor hits", () => {
  const desc = makeSheet(4001, { notes: 3 });
  // A perfect lift: each true mark as a lifted mark of its own kind, links as in the truth.
  const S = desc.sheet;
  const strokes = desc.pens.map((p) => ({ points: p.points, color: p.color, width: p.width }));
  const highlights = desc.marks.filter((m) => m.kind === "highlight").map((m) => ({ x: m.box.x0 / S.w, y: m.box.y0 / S.h, w: (m.box.x1 - m.box.x0) / S.w, h: (m.box.y1 - m.box.y0) / S.h }));
  let h = 0;
  const marks = desc.marks.map((m, i) => ({ id: `m${i + 1}`, kind: m.kind, strokes: m.pens, highlights: m.kind === "highlight" ? [h++] : [] }));
  desc.marks.forEach((m, i) => {
    marks[i].from = m.from == null ? null : `m${m.from + 1}`;
    marks[i].to = m.to == null ? null : `m${m.to + 1}`;
    marks[i].anchor = m.anchor == null ? null : `m${m.anchor + 1}`;
  });
  const good = markScores({ strokes, highlights, marks }, desc);
  assert.deepEqual([good.classAcc, good.arrowEnds, good.anchors, good.spurious], [1, 1, 1, 0]);
  marks.forEach((m) => { if (m.kind === "note") m.kind = "drawing"; });
  const bad = markScores({ strokes, highlights, marks }, desc);
  assert.ok(bad.classAcc < 1 && bad.anchors === 0);
  assert.ok(bad.confusion["note>drawing"] >= 2);
});
