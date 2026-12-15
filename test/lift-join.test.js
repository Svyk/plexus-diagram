// Poster L5-3: a pen line lifts whole, not in pieces. Touch points of a line traced twice are resolved in the skeleton
// (the stroke that runs through the shared stretch keeps it, the other one continues across), and joinStrokes joins
// pieces whose ends meet and run on into each other; crossings, T's and corners stay apart.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { joinStrokes } from "../src/model/lift/vectorize.js";
import { makePhoto, originalRenderer, renderSheet, rpSheet } from "./fixtures/lift-synth.js";

const line = (x0, y0, x1, y1, n = 10, color = "#203080", width = 0.5) => ({
  width,
  color,
  points: Array.from({ length: n + 1 }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / n, y: y0 + ((y1 - y0) * k) / n, p: 0.5 })),
});
const boxOf = (s) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
};
const boxText = (s) => Object.values(boxOf(s)).map((v) => v.toFixed(2)).join(" ");

test("joinStrokes joins pieces of one line across a small gap, whatever their order", () => {
  const out = joinStrokes([line(10, 10, 20, 10), line(20.8, 10, 30, 10)]);
  assert.equal(out.length, 1);
  assert.equal(boxText(out[0]), "10.00 10.00 30.00 10.00");
  // The middle piece first in the list: the chain still starts at its head.
  const three = joinStrokes([line(20.5, 10, 30, 10), line(10, 10, 20, 10), line(30.5, 10, 40, 10)]);
  assert.equal(three.length, 1);
  assert.equal(boxText(three[0]), "10.00 10.00 40.00 10.00");
  const xs = three[0].points.map((p) => p.x);
  assert.ok(xs.every((x, k) => k === 0 || Math.abs(x - xs[k - 1]) <= 1), "points run along the line");
  // A gentle bend (20 degrees) still joins.
  const bend = joinStrokes([line(10, 10, 20, 10), line(20.6, 10, 30, 10 + 9.4 * Math.tan(Math.PI / 9))]);
  assert.equal(bend.length, 1);
});

test("joinStrokes keeps crossings, T's, corners, far gaps and other colours apart", () => {
  // Corner: two pieces meeting end to end at 90 degrees.
  assert.equal(joinStrokes([line(10, 10, 20, 10), line(20.3, 10.3, 20.3, 20)]).length, 2);
  // T: a stem ending on the middle of a bar.
  assert.equal(joinStrokes([line(10, 10, 30, 10), line(20, 10.4, 20, 20)]).length, 2);
  // Crossing cut into four arms: the two lines join through it, and stay two.
  const x = joinStrokes([line(10, 20, 19.5, 20), line(20.5, 20, 30, 20), line(20, 10, 20, 19.5), line(20, 20.5, 20, 30)]);
  assert.equal(x.length, 2);
  assert.deepEqual(x.map(boxText).sort(), ["10.00 20.00 30.00 20.00", "20.00 10.00 20.00 30.00"]);
  // A gap of 2 mm is two strokes.
  assert.equal(joinStrokes([line(10, 10, 20, 10), line(22, 10, 30, 10)]).length, 2);
  // A red piece does not join a blue one.
  assert.equal(joinStrokes([line(10, 10, 20, 10), line(20.5, 10, 30, 10, 10, "#c02020")]).length, 2);
});

test("joinStrokes drops a speck on another stroke's ink and keeps a dot on its own", () => {
  const out = joinStrokes([line(10, 10, 30, 10, 10, "#203080", 0.8), line(15, 10.1, 15.3, 10.1, 1), line(15, 14, 15.2, 14, 1)]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map(boxText), ["10.00 10.00 30.00 10.00", "15.00 14.00 15.20 14.00"]);
});

const liftRp = (render) => {
  const desc = rpSheet(3);
  const { photo } = makePhoto(desc, { seed: 3, width: 2400, height: 1800, tiltMax: 7, tiltFixed: true, fill: 0.84 });
  return { desc, run: () => liftPhoto(photo, { renderOriginal: render ? render(desc) : originalRenderer(desc), sheetSize: desc.sheet, knownIds: [817890] }) };
};
const inBox = (s, x0, x1, y0, y1) => s.points.every((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1);

test("the Roam Plexus wavy lines (synthetic copy, each traced twice and touching) lift as at most two strokes each", async () => {
  const r = await liftRp().run();
  assert.equal(r.ok, true);
  const line1 = r.strokes.filter((s) => inBox(s, 35, 90, 42, 52.5));
  const line2 = r.strokes.filter((s) => inBox(s, 35, 90, 52.5, 62));
  assert.ok(line1.length >= 1 && line1.length <= 2, `line 1 in ${line1.length} strokes`);
  assert.ok(line2.length >= 1 && line2.length <= 2, `line 2 in ${line2.length} strokes`);
  for (const s of [...line1, ...line2]) {
    const b = boxOf(s);
    assert.ok(b.x1 - b.x0 > 25, `each stroke runs most of its line (${boxText(s)})`);
  }
  const note = r.marks.filter((m) => m.kind === "note");
  assert.equal(note.length, 1);
  assert.equal(note[0].strokes.length, line1.length + line2.length);
});

test("lifting the same photo twice, or after the highlights were applied to the original, gives the same pen strokes", async () => {
  const { run } = liftRp();
  const a = await run();
  const b = await run();
  assert.equal(JSON.stringify(b.strokes), JSON.stringify(a.strokes));
  // The original after the lift was applied: the highlight is printed in it now.
  const withHl = (desc) => {
    const cache = new Map();
    return (W, H) => {
      const key = `${W}x${H}`;
      if (!cache.has(key)) cache.set(key, renderSheet(desc, W, H, { highlights: true, pens: false, marks: false }));
      return cache.get(key);
    };
  };
  const c = await liftRp(withHl).run();
  assert.equal(c.ok, true);
  assert.equal(c.strokes.length, a.strokes.length);
  const left = c.strokes.map(boxOf);
  for (const s of a.strokes) {
    const ba = boxOf(s);
    const k = left.findIndex((bc) => Math.max(Math.abs(bc.x0 - ba.x0), Math.abs(bc.y0 - ba.y0), Math.abs(bc.x1 - ba.x1), Math.abs(bc.y1 - ba.y1)) <= 0.5);
    assert.ok(k >= 0, `stroke ${boxText(s)} comes back within 0.5 mm`);
    left.splice(k, 1);
  }
});
