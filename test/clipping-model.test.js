import test from "node:test";
import assert from "node:assert/strict";
import {
  clipCardSize, clippingOfString, clipSelectionBox, highlightGeometry, highlightShapes, highlightsInClips,
  overlapping, paintKey, paintList, paragraphRect, renderPlan, renderStep, reshapeRect,
} from "../src/model/clipping.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const hl = (uid, page, box, color = "green") => ({
  uid,
  string: `text #h/${color}`,
  props: { ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": box[0], ":y1": box[1], ":x2": box[2], ":y2": box[3], ":width": 600, ":height": 800, ":pageNumber": page }, ":rects": [] } } },
  children: [],
});

test("a pin string is a clipping; other strings are not", () => {
  const got = clippingOfString("{{[[plexus-pin]]: d=abc pg=3 f=0.1,0.2,0.5,0.1}} Caption");
  assert.deepEqual(got, { pdfUid: "abc", page: 3, frac: [0.1, 0.2, 0.5, 0.1], caption: "Caption" });
  assert.equal(clippingOfString("plain text"), null);
  assert.equal(clippingOfString("{{[[plexus-region]]: k=img d=x f=0,0,1,1}}"), null);
});

test("highlight geometry comes from the stored scaled position", () => {
  const geo = highlightGeometry(hl("a", 2, [60, 80, 300, 120]).props);
  assert.equal(geo.page, 2);
  assert.deepEqual(Object.values(geo.rects[0]).map((v) => Math.round(v * 1000) / 1000), [0.1, 0.1, 0.4, 0.05]);
});

test("only highlights of the page that touch the rectangle are painted, clipped to it", () => {
  const tree = [{ uid: "date", string: "d", props: {}, children: [hl("in", 1, [60, 80, 300, 120]), hl("off", 1, [60, 600, 300, 640]), hl("other", 2, [60, 80, 300, 120])] }];
  const shapes = highlightShapes(tree);
  assert.equal(shapes.length, 3);
  assert.equal(shapes[0].color, "green");
  const frac = [0.2, 0.05, 0.4, 0.2];
  assert.deepEqual(overlapping(shapes, 1, frac).map((s) => s.uid), ["in"]);
  const list = paintList(shapes, 1, frac);
  assert.equal(list.length, 1);
  assert.equal(list[0].x, 0);
  assert.ok(list[0].w <= 1 && list[0].h > 0);
  assert.notEqual(paintKey(list), paintKey(list.map((b) => ({ ...b, color: "red" }))));
  assert.deepEqual([...highlightsInClips(shapes, [{ page: 1, frac }])], ["in"]);
  assert.deepEqual([...highlightsInClips(shapes, [])], []);
});

test("render steps and plan", () => {
  assert.equal(renderStep(300, 1), 512);
  assert.equal(renderStep(310, 1), 512);
  assert.equal(renderStep(5000, 2), 2048);
  const plan = renderPlan(600, 800, [0.5, 0.25, 0.25, 0.25], 300);
  assert.equal(plan.scale, 2);
  assert.equal(plan.w, 300);
  assert.equal(plan.h, 400);
  assert.equal(plan.left, 600);
  assert.equal(plan.top, 400);
  assert.equal(clipCardSize([0, 0, 0.5, 0.5], { w: 600, h: 800 }).h, 520);
});

test("reshape moves one edge and keeps a minimum", () => {
  const f = [0.2, 0.2, 0.4, 0.2];
  assert.deepEqual(reshapeRect(f, "right", 0.1), [0.2, 0.2, 0.5, 0.2]);
  assert.deepEqual(reshapeRect(f, "left", -0.1), [0.1, 0.2, 0.5, 0.2]);
  assert.deepEqual(reshapeRect(f, "bottom", -1), [0.2, 0.2, 0.4, 0.02]);
  assert.deepEqual(reshapeRect(f, "top", -1), [0.2, 0, 0.4, 0.4]);
});

test("the paragraph around a selection stops at a paragraph gap and the other column", () => {
  const line = (y, x = 0.1, w = 0.35) => ({ x, y, w, h: 0.015 });
  const spans = [line(0.10), line(0.18), line(0.20), line(0.22), line(0.30), line(0.20, 0.55)];
  const got = paragraphRect(spans, [{ x: 0.12, y: 0.201, w: 0.1, h: 0.012 }]);
  assert.ok(got[1] > 0.16 && got[1] <= 0.18, `top ${got[1]}`);
  assert.ok(got[1] + got[3] >= 0.235 && got[1] + got[3] < 0.3);
  assert.ok(got[0] + got[2] < 0.5);
});

test("a selection on a clipping maps back to page points", () => {
  assert.deepEqual(clipSelectionBox([{ x: 0, y: 0, w: 0.5, h: 0.5 }], [0.5, 0.5, 0.5, 0.5], { w: 600, h: 800 }), [300, 400, 450, 600]);
});

test("planning 30 clippings over 300 highlights is cheap", () => {
  const tree = Array.from({ length: 300 }, (_, i) => hl(`h${i}`, 1 + (i % 10), [60, 80 + (i % 30) * 20, 300, 96 + (i % 30) * 20]));
  const elapsed = stopwatch();
  const shapes = highlightShapes(tree);
  for (let i = 0; i < 30; i += 1) {
    clippingOfString(`{{[[plexus-pin]]: d=abc pg=${1 + (i % 10)} f=0.1,0.2,0.5,0.3}}`);
    paintList(shapes, 1 + (i % 10), [0.1, 0.2, 0.5, 0.3]);
  }
  const ms = elapsed();
  console.log(`clipping planning for 30 clippings: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 250, `${ms} ms`);
});
